import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { approvalTargets } from "../scripts/approval-routing.js";
import { grantTargets } from "../scripts/role-grants.js";
import { roleRequestTargets } from "../scripts/role-requests.js";
import { projectPolicyTargets } from "../scripts/project-policy.js";
import { applyRules } from "../scripts/branding.js";
import { appRoleManagementTargets } from "../scripts/app-role-management.js";
import { appRoleTargets } from "../scripts/app-roles.js";

const sources = new Map();
for (const { rel, rules } of [...approvalTargets, ...grantTargets, ...roleRequestTargets, ...projectPolicyTargets, ...appRoleManagementTargets, ...appRoleTargets]) {
  if (!rel.includes("src") || !rel.endsWith(".js")) continue;
  const path = resolve(import.meta.dirname, "../node_modules/@earendil-works/pi-roam", rel);
  const url = pathToFileURL(realpathSync(path)).href;
  const pristine = existsSync(path + ".pui-original") ? path + ".pui-original" : path;
  sources.set(url, applyRules(sources.get(url) ?? readFileSync(pristine, "utf8"), rel, rules));
}
const hook = registerHooks({
  load: (url, context, next) => sources.has(url)
    ? { shortCircuit: true, format: "module", source: sources.get(url) }
    : next(url, context),
});
const { BACKGROUND_CONTEXT: ctx, Workspace, RolePlaces, ShareList, ArchivedList, MovePreview, PI_WORKSPACE } = await import("@earendil-works/pi-roam/v1");
const { Things, RolePersons } = await import("@earendil-works/pi-roam/v1/server");
const { TEST_MODEL_PROVIDER, TEST_PLACES, Place, testServer, owner, person } = await import("@earendil-works/pi-roam/v1/testing");
const { PersonRoles } = await import("../node_modules/@earendil-works/pi-roam/dist/src/things/lists.js");
const { AccessRules } = await import("../node_modules/@earendil-works/pi-roam/dist/src/things/access-rules.js");
const { roleAt } = await import("../node_modules/@earendil-works/pi-roam/dist/src/things/role-at.js");
hook.deregister();

const coding = "pi.coding.app";
const appKey = "pui-app/" + coding;

// The executable bundle inlines locals that exist in the modular test server.
// Run both bundled classes so an unbound identifier fails on the actual path.
test("bundled presence paths follow both ordinary and app grants", () => {
  const rel = join("dist", "main.js");
  const path = resolve(import.meta.dirname, "../node_modules/@earendil-works/pi-roam", rel);
  let source = readFileSync(existsSync(path + ".pui-original") ? path + ".pui-original" : path, "utf8");
  for (const target of [...grantTargets, ...appRoleManagementTargets, ...appRoleTargets])
    if (target.rel === rel) source = applyRules(source, rel, target.rules);
  const bundled = (name, next, imports) => {
    const start = source.indexOf(name + "=class{");
    const end = source.indexOf(";function " + next + "(", start);
    assert.ok(start >= 0 && end > start, name);
    const body = source.slice(start + name.length + 1, end);
    return Function(...Object.keys(imports), "return " + body)(...Object.values(imports));
  };
  const Rules = bundled("AccessRules", "computeAccess", { NO_PARENT: "" });
  const Paths = bundled("PresencePaths", "askerKey", {
    NO_PARENT: "", NONE14: new Set(), askerKey: a => a.person, partyKeysOf: who => [who.person],
  });
  const pi = { workspace: "pi", parent: "" };
  const project = { workspace: "project", parent: "pi", kind: "pi.coding.project" };
  const empty = { index: () => ({ get: () => [] }) };
  const reads = {
    workspaces: {
      get: ({ workspace }) => [pi, project].find(line => line.workspace === workspace),
      index: () => ({ get: (parent, kind) => [pi, project].filter(line => line.parent === parent && line.kind === kind) }),
    },
    roles: { index: () => ({ get: at => [{ at, role: "editor" }] }) },
    appKinds: empty, elevations: empty, lower: empty, places: { get: () => undefined },
  };
  const access = new Rules({ reads });
  access.who = asker => asker;
  access.presentAt = () => true;
  const paths = new Paths(access, reads, { paths: () => () => {} }, { telemetry: {} });
  for (const person of ["pi", appKey]) {
    const held = paths.hold({ kind: "person", person });
    assert.equal(held.has("pi"), true);
    assert.equal(held.has("project"), person === appKey);
    held.release();
  }
});

test("a virtual role step leaves physical depths, nearer groups and Private intact", () => {
  const lines = {
    pi: { parent: "" },
    project: { parent: "pi", kind: "pi.coding.project" },
    session: { parent: "project", kind: "pi.sessions.session" },
    standalone: { parent: "pi", kind: "pi.sessions.session" },
  };
  const rules = new AccessRules({ reads: { workspaces: { get: ({ workspace }) => lines[workspace] } } });
  const roles = { pi: { me: "editor" }, [appKey]: { me: "viewer" }, project: { group: "participant" } };
  const effective = workspace => roleAt({ own: "me", groups: ["group"] }, rules.walkOf(workspace), {
    row(at, party) {
      const role = roles[at]?.[party];
      return role && { role, extras: [] };
    },
    elevated: () => false,
  }).role;
  assert.deepEqual([...rules.depths("session").keys()], ["session", "project", "pi"]);
  assert.equal(effective("standalone"), "viewer");
  assert.equal(effective("session"), "participant");
  roles[appKey].me = "none";
  assert.equal(effective("session"), "none");
  roles.project.me = "editor";
  assert.equal(effective("session"), "editor");
  lines.session.private = true;
  assert.equal(effective("session"), "none");
  roles[appKey].me = "admin";
  assert.equal(effective("session"), "admin");
  assert.equal(effective("pi"), "editor");
});

async function fixture(t) {
  let server = await testServer({ plugins: [TEST_MODEL_PROVIDER, TEST_PLACES] }, ctx);
  t.after(() => server.close(ctx));
  const pi = await server.host.root(async c => (await c.get(Things, {})).pi({}, c), ctx);
  const machine = await owner(server, ctx);
  const editor = await person(server, { name: "Editor", in: [pi] }, ctx);
  const guest = await person(server, { name: "Guest" }, ctx);
  const as = (principal, fn) => server.host.root(fn, ctx, { principal });
  const manage = (who, fn) => as(machine, async c => fn(await c.get(PersonRoles, { person: who.person }), c));
  const role = (who, role, app = coding) => manage(who, (r,c) => r.setAppRole({ app, role }, c));
  const bind = app => manage(editor, (r,c) => r.setAppKind({ kind: Place.name, app }, c));
  const at = (who, workspace, fn) => as(who, async c => fn(await c.get(Workspace, { workspace }), c));
  await at(machine, pi, (r,c) => r.setProjectDefaults({ shared: true }, c));
  const make = (workspace, kind = "pi.coding.project") => at(machine, workspace, async (r,c) => {
    const input = kind === "pi.coding.project" ? { folder: "/tmp" }
      : kind === "pi.sessions.session" ? { model: null, location: null } : {};
    return (await r.makeWorkspace({ kind, name: "Test", input }, c)).workspace;
  });
  const ticks = (who, workspace) => at(who, workspace, r => [...r.granted]);
  const direct = (workspace, who, role) => at(machine, workspace, (r,c) =>
    r.setRole({ party: { kind: "person", person: who.person }, role }, c));
  return { pi, editor, guest, machine, as, at, role, bind, make, ticks, direct,
    restart: async () => { server = await server.restart(ctx); } };
}

test("Coding Admin reaches projects, nested and standalone sessions without changing Global", async t => {
  const { pi, editor, machine, at, role, make, ticks, restart } = await fixture(t);
  const project = await make(pi);
  const nested = await make(project, "pi.sessions.session");
  const standalone = await make(pi, "pi.sessions.session");
  const other = await make(pi, Place.name);
  const before = await ticks(editor, pi);
  assert.ok(before.includes("rename") && !before.includes("share"));
  await role(editor, "admin");
  for (const workspace of [project, nested, standalone])
    assert.ok((await ticks(editor, workspace)).includes("share"));
  assert.deepEqual(await ticks(editor, pi), before);
  assert.ok(!(await ticks(editor, other)).includes("share"));
  const privacy = value => at(editor, project, (r,c) => r.setPrivate({ private: value }, c));
  await privacy(true);
  await restart();
  assert.ok((await ticks(editor, nested)).includes("share"));
  await privacy(false);
  await at(machine, project, (r,c) => r.setOpensWith({ opensWith: { kind: "app", app: "test.board" } }, c));
  assert.ok((await ticks(editor, project)).includes("share"));
  await at(editor, project, async (r,c) => {
    const change = r.setPrivate;
    assert.equal(typeof change, "function");
    await role(editor, null);
    assert.ok(!(await ticks(editor, nested)).includes("share"));
    await assert.rejects(change({ private: true }, c), { code: "forbidden" });
  });
});

test("app roles respect native Private, None, direct grants and Admin precedence", async t => {
  const { pi, editor, machine, at, role, make, ticks, direct } = await fixture(t);
  const project = await make(pi);
  const child = await make(project);
  await role(editor, "viewer");
  assert.ok(!(await ticks(editor, project)).includes("rename"));
  await at(machine, project, (r,c) => r.setPrivate({ private: true }, c));
  await assert.rejects(ticks(editor, project), { code: "forbidden" });
  await role(editor, "admin");
  await direct(child, editor, "none");
  assert.ok((await ticks(editor, child)).includes("share"));
  await at(machine, project, (r,c) => r.setPrivate({ private: false }, c));
  await role(editor, "none");
  await assert.rejects(ticks(editor, project), { code: "forbidden" });
  await direct(project, editor, "editor");
  assert.ok((await ticks(editor, project)).includes("rename"));
  await assert.rejects(ticks(editor, child), { code: "forbidden" });
  await direct(pi, editor, "admin");
  assert.ok((await ticks(editor, child)).includes("share"));
});

async function watch(c, type, args, fn) {
  const { list } = await c.get(type, args);
  const watched = await list.watch(c);
  watched.start(async () => {});
  try { await fn(() => list.value.rows); } finally { await watched.stop(); }
}

test("app-only guests discover mapped roots and Share tracks grant, remap and revoke live", async t => {
  const { pi, guest, machine, as, make, role, bind, ticks } = await fixture(t);
  const other = await make(pi, Place.name);
  const nested = await make(other);
  const project = await make(pi);
  const custom = "test.board";
  const eligible = () => as({ kind: "server" }, async c =>
    (await c.get(RolePersons, { workspace: PI_WORKSPACE })).persons.value.includes(guest.person));
  assert.equal(await eligible(), false);
  await role(guest, "viewer", custom);
  assert.equal(await eligible(), true);
  await bind(custom);
  assert.ok((await ticks(guest, other)).includes("present"));
  const params = { under: pi, kind: "", containers: false, makes: "", activity: false };
  await as(guest, c => watch(c, RolePlaces, params, async places => {
    const effective = id => places().find(row => row.workspace === id)?.role;
    assert.equal(effective(pi), undefined);
    assert.equal(effective(other), "viewer");
    assert.equal(effective(nested), "viewer");
    assert.equal(effective(project), undefined);
    await as(machine, c => watch(c, ShareList, { workspace: project, thing: "" }, async share => {
      const row = () => share().find(r => r.party.person === guest.person);
      assert.equal(row(), undefined);
      await role(guest, "editor");
      assert.equal(effective(project), "editor");
      assert.equal(row().from, appKey);
      assert.equal(row().rowHere, false);
      assert.equal(effective(await make(pi)), "editor");
      await bind(coding);
      assert.equal(effective(nested), "editor");
      await bind(null);
      assert.equal(effective(nested), undefined);
      await assert.rejects(ticks(guest, nested), { code: "forbidden" });
      await bind(custom);
      assert.equal(effective(nested), "viewer");
      await role(guest, null);
      assert.equal(effective(project), undefined);
      assert.equal(row(), undefined);
      await assert.rejects(ticks(guest, project), { code: "forbidden" });
    }));
  }));
  await role(guest, "none", custom);
  assert.equal(await eligible(), false);
});

test("move and restore previews judge the destination app before a root changes hands", async t => {
  const { pi, guest, machine, as, at, make, role, ticks, direct } = await fixture(t);
  const other = await make(pi, Place.name);
  const project = await make(pi);
  await make(pi); // Keep a second visible project while the first is archived.
  await role(guest, "viewer");
  const move = (parent, to) => at(machine, parent, (r,c) => r.moveWorkspace({ workspace: project, to }, c));
  const losses = (parent, to) => as(machine, async c => {
    const { report } = await c.get(MovePreview, { parent, workspace: project, to });
    return report.value.unseenParties + report.value.parties.length;
  });
  assert.equal(await losses(pi, other), 1);
  await move(pi, other);
  await assert.rejects(ticks(guest, project), { code: "forbidden" });
  await direct(other, guest, "viewer");
  assert.equal(await losses(other, pi), 0);
  await move(other, pi);
  const archive = archived => at(machine, pi, (r,c) => r.archiveWorkspace({ workspace: project, archived }, c));
  await archive(true);
  await as(guest, c => watch(c, ArchivedList, { workspace: pi, screen: "test" }, async rows => {
    assert.ok(rows().some(row => row.workspace === project));
  }));
  await archive(false);
  assert.ok((await ticks(guest, project)).includes("present"));
});
