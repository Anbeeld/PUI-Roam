import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { applyRules } from "../scripts/branding.js";
import { appRoleManagementTargets } from "../scripts/app-role-management.js";

const sources = new Map();
for (const { rel, rules } of appRoleManagementTargets) {
  const path = resolve(import.meta.dirname, "../node_modules/@earendil-works/pi-roam", rel);
  const pristine = existsSync(path + ".pui-original") ? path + ".pui-original" : path;
  const source = applyRules(readFileSync(pristine, "utf8"), rel, rules);
  if (rel.includes("src")) sources.set(pathToFileURL(realpathSync(path)).href, source);
}
const hook = registerHooks({
  load: (url, context, next) => sources.has(url)
    ? { shortCircuit: true, format: "module", source: sources.get(url) }
    : next(url, context),
});
const { BACKGROUND_CONTEXT: ctx, Me, AllPeople, Workspace } = await import("@earendil-works/pi-roam/v1");
const { Things } = await import("@earendil-works/pi-roam/v1/server");
const { TEST_PLACES, Place, testServer, owner, person } = await import("@earendil-works/pi-roam/v1/testing");
const { PersonRoles } = await import("../node_modules/@earendil-works/pi-roam/dist/src/things/lists.js");
const { enrollmentSource } = await import("../node_modules/@earendil-works/pi-roam/dist/src/things/people.js");
const { ThingsStore } = await import("../node_modules/@earendil-works/pi-roam/dist/src/things/contract.server.js");
hook.deregister();

const coding = "pi.coding.app";
const custom = "acme.board";
const kind = Place.name;

async function fixture(t) {
  let server = await testServer({ plugins: [TEST_PLACES] }, ctx);
  t.after(() => server.close(ctx));
  const pi = await server.host.root(async c => (await c.get(Things, {})).pi({}, c), ctx);
  const machine = await owner(server, ctx);
  const user = await person(server, { name: "Editor", in: [pi] }, ctx);
  const admin = await person(server, { name: "Admin", role: "admin", in: [pi] }, ctx);
  const as = (principal, fn) => server.host.root(fn, ctx, { principal });
  const manage = (fn, target = user, who = machine) => as(who, async c =>
    fn(await c.get(PersonRoles, { person: target.person }), c));
  return { pi, user, admin, machine, as, manage, restart: async () => { server = await server.restart(ctx); } };
}

test("only owners may manage app roles and kind bindings, with fixed recovery and Coding rules", async t => {
  const { pi, user, admin, machine, manage, as } = await fixture(t);
  for (const who of [user, admin]) {
    await assert.rejects(manage(() => {}, user, who), { code: "forbidden" });
  }
  const grant = (app, target = user) => manage((r,c) => r.setAppRole({ app, role: "admin" }, c), target);
  const bind = (kind, app) => manage((r,c) => r.setAppKind({ kind, app }, c));
  await assert.rejects(grant(coding, machine), { code: "invalid" });
  await assert.rejects(grant(coding, { person: "missing" }), { code: "invalid" });
  for (const app of ["pi.home.app", "pi.chrome.plugins", "pi.onboarding.app", "bad/app"]) {
    await assert.rejects(grant(app), { code: "invalid" });
    await assert.rejects(bind(kind, app), { code: "invalid" });
  }
  for (const fixed of ["pi.things.pi", "pi.coding.project", "pi.sessions.session", "unknown.kind"])
    await assert.rejects(bind(fixed, custom), { code: "invalid" });
  await assert.rejects(manage((r,c) => r.setAppRole({ app: coding, role: "root" }, c)), { code: "invalid" });
  await grant(coding);
  // A Global Admin cannot unset a reserved role by presenting its ID as a thing.
  await assert.rejects(as(admin, async c => (await c.get(Workspace, { workspace: pi })).unsetRole({
    thing: "pui-app/" + coding, party: { kind: "person", person: user.person },
  }, c)), { code: "forbidden" });
  await manage(r => {
    assert.deepEqual(r.appKinds.value, []);
    assert.deepEqual(r.appRoles.value, [{ app: coding, role: "admin" }]);
  });
});

test("per-person roles and custom kinds update live, persist across restart and clear independently", async t => {
  const { manage, as, user, admin, machine, pi, restart } = await fixture(t);
  const set = (role, target) => manage((r,c) => r.setAppRole({ app: custom, role }, c), target);
  const bind = app => manage((r,c) => r.setAppKind({ kind, app }, c));
  await as(user, async c => {
    const me = await c.get(Me, {});
    assert.deepEqual(me.blockedApps.value, []);
    await manage(async r => {
      for (const role of ["viewer", "participant", "editor", "admin", "none"]) {
        await set(role);
        assert.deepEqual(r.appRoles.value, [{ app: custom, role }]);
        assert.deepEqual(me.blockedApps.value, role === "none" ? [custom] : []);
      }
      const change = role => as(machine, async c => (await c.get(Workspace, { workspace: pi })).setRole({
        party: { kind: "person", person: user.person }, role,
      }, c));
      await change("admin");
      assert.deepEqual(me.blockedApps.value, []);
      await change("editor");
      assert.deepEqual(me.blockedApps.value, [custom]);
      await bind(coding);
      assert.deepEqual(r.appKinds.value, [{ kind, app: coding }]);
      await bind(custom);
      assert.deepEqual(r.appKinds.value, [{ kind, app: custom }]);
    });
  });
  await set("none", admin);
  const blocked = who => as(who, async c => (await c.get(Me, {})).blockedApps.value);
  assert.deepEqual(await blocked(admin), []);
  await restart();
  assert.deepEqual(await blocked(user), [custom]);
  await manage(r => {
    assert.deepEqual(r.appRoles.value, [{ app: custom, role: "none" }]);
    assert.deepEqual(r.appKinds.value, [{ kind, app: custom }]);
  });
  await set(null);
  assert.deepEqual(await blocked(user), []);
  await bind(null);
  await manage(r => {
    assert.deepEqual(r.appRoles.value, []);
    assert.deepEqual(r.appKinds.value, []);
  });
  await manage(r => assert.deepEqual(r.appRoles.value, [{ app: custom, role: "none" }]), admin);
});

test("All people can revoke a roster user's only app grant and retain a denial", async t => {
  const { as, manage, machine } = await fixture(t);
  const person = await as({ kind: "server" }, async c => (await c.get(ThingsStore, {})).createPerson({
    name: "Roster", madeBy: enrollmentSource("acme.roster"),
  }, c));
  await as(machine, async c => {
    const people = await c.get(AllPeople, {});
    const watched = await people.list.watch(c);
    watched.start(async () => {});
    const row = () => people.list.value.rows.find(r => r.person === person);
    try {
      assert.equal(row().roster.hasDirectGrants, false);
      await manage(async (r,call) => {
        await r.setAppRole({ app: custom, role: "none" }, call);
        assert.equal(row().roster.hasDirectGrants, false);
        await r.setAppRole({ app: coding, role: "editor" }, call);
        assert.equal(row().roster.hasDirectGrants, true);
        await people.revokeDirectAccess({ person }, c);
        assert.equal(row().roster.hasDirectGrants, false);
        assert.deepEqual(r.appRoles.value, [{ app: custom, role: "none" }]);
      }, { person });
    } finally {
      await watched.stop();
    }
  });
});
