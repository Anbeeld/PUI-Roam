import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { approvalTargets, approvalMainRules } from "../scripts/approval-routing.js";
import { grantTargets } from "../scripts/role-grants.js";
import { roleRequestTargets } from "../scripts/role-requests.js";
import { projectPolicyTargets } from "../scripts/project-policy.js";
import { applyRules } from "../scripts/branding.js";
import { appRoleManagementTargets } from "../scripts/app-role-management.js";
import { appRoleTargets } from "../scripts/app-roles.js";
import { providerAppTargets } from "../scripts/provider-apps.js";

const sources = new Map();
const targets = [...approvalTargets, ...grantTargets, ...roleRequestTargets, ...projectPolicyTargets, ...appRoleManagementTargets, ...appRoleTargets, ...providerAppTargets];
for (const { rel, rules } of targets) {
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
const { BACKGROUND_CONTEXT: ctx, Workspace, callerKeyOf } = await import("@earendil-works/pi-roam/v1");
const { Things } = await import("@earendil-works/pi-roam/v1/server");
const { SessionModels } = await import("@earendil-works/pi-roam/v1/providers");
const { TEST_MODEL_PROVIDER, TEST_PLACES, Place, testServer, owner, person, testModelProvider } = await import("@earendil-works/pi-roam/v1/testing");
const { PersonRoles, PuiProviderApps } = await import("../node_modules/@earendil-works/pi-roam/dist/src/things/lists.js");
const { ThingsStore } = await import("../node_modules/@earendil-works/pi-roam/dist/src/things/contract.server.js");
hook.deregister();

const coding = "pi.coding.app";
const board = "acme.board";

async function fixture(t) {
  let server = await testServer({ plugins: [TEST_MODEL_PROVIDER, TEST_PLACES] }, ctx);
  t.after(() => server.close(ctx));
  const as = (principal, fn) => server.host.root(fn, ctx, { principal });
  const root = fn => server.host.root(fn, ctx);
  const pi = await root(async c => (await c.get(Things, {})).pi({}, c));
  const by = await owner(server, ctx);
  const admin = await person(server, { name: "Admin", role: "admin", in: [pi] }, ctx);
  await as(by, async c => (await c.get(Workspace, { workspace: pi })).setProjectDefaults({ shared: true }, c));
  const make = (workspace, kind) => as(by, async c => {
    const w = await c.get(Workspace, { workspace });
    const input = kind === "pi.coding.project" ? { folder: "/tmp" }
      : kind === "pi.sessions.session" ? { model: null, location: null } : {};
    return (await w.makeWorkspace({ kind, name: "Test", input }, c)).workspace;
  });
  const bind = app => as(by, async c => (await c.get(PersonRoles, { person: admin.person }))
    .setAppKind({ kind: Place.name, app }, c));
  const provider = (workspace, name) => testModelProvider(server, { workspace, name, by }, ctx);
  const manage = (thing, fn, who = by) => as(who, async c => fn(await c.get(PuiProviderApps, { thing }), c));
  const lock = (thing, apps) => manage(thing, (r,c) => r.setApps({ apps }, c));
  const answer = (session, thing, workspace = session) => root(async c => (await c.get(ThingsStore, {}))
    .answerOf({ workspace, thing, callerKey: callerKeyOf({ kind: "agent", session }) }, c));
  return { pi, by, admin, root, as, make, bind, provider, manage, lock, answer,
    restart: async () => { server = await server.restart(ctx); } };
}

test("only owners can restrict a provider, keeping null, an empty list and stale app IDs distinct", async t => {
  const { pi, admin, provider, manage, lock, restart } = await fixture(t);
  const first = await provider(pi, "First");
  const second = await provider(pi, "Second");
  await assert.rejects(manage(first, () => {}, admin), { code: "forbidden" });
  await assert.rejects(lock(pi, [coding]), { code: "invalid" });
  for (const app of ["bad/app", "pi.home.app", "pi.chrome.plugins", "pi.onboarding.app"])
    await assert.rejects(lock(first, [app]), { code: "invalid" });
  await manage(first, async r => {
    assert.equal(r.apps.value, null);
    await lock(first, []);
    assert.deepEqual(r.apps.value, []);
    await lock(first, [board, coding]);
    assert.deepEqual(r.apps.value, [board, coding]);
  });
  await restart();
  await manage(first, r => assert.deepEqual(r.apps.value, [board, coding]));
  await manage(second, r => assert.equal(r.apps.value, null));
  await lock(first, null);
  await manage(first, r => assert.equal(r.apps.value, null));
});

test("provider locks gate new, held and directly requested models, and follow live rebindings", async t => {
  const { pi, make, provider, root, lock, bind, answer } = await fixture(t);
  const first = await provider(pi, "First");
  const second = await provider(pi, "Second");
  const project = await make(pi, "pi.coding.project");
  const custom = await make(pi, Place.name);
  const session = await make(project, "pi.sessions.session");
  const other = await make(custom, "pi.sessions.session");
  const local = await provider(project, "Local");
  const listed = async (modelSet, expected) => t.waitFor(() => {
    assert.ok(modelSet.complete.value);
    assert.deepEqual(new Set(modelSet.providers.value), new Set(expected));
    assert.deepEqual(new Set(modelSet.listed.value.rows.map(row => row.provider)), new Set(expected));
  });
  await root(async c => {
    const models = (workspace, agents = "own") => c.get(SessionModels, { workspace, agents });
    const start = await models(pi, "new");
    const fresh = await models(custom, "new");
    const own = await models(session);
    const held = await models(other);
    const watches = await Promise.all([start, fresh, own, held].map(r => r.listed.watch(c)));
    for (const watch of watches) watch.start(async () => {});
    try {
      await listed(own, [first, second, local]);
      await listed(held, [first, second]);
      assert.ok((await answer(other, first)).ticks.includes("use"));
      await lock(first, [coding]);
      await lock(local, [board]);
      await listed(held, [second]);
      await listed(fresh, [second]);
      await listed(start, [first, second]);
      await listed(own, [first, second]);
      assert.equal(await answer(other, first), null);
      assert.ok((await answer(session, first)).ticks.includes("use"));
      await assert.rejects(held.definition({ provider: first, model: "faux-1" }, c), /offers no model/);
      await lock(first, [board]);
      await listed(start, [second]);
      await listed(own, [second]);
      await listed(held, [second]); // A root with no app is never allowed by an app list.
      await bind(board);
      await listed(held, [first, second]); // Project-local "Local" stays out.
      await listed(fresh, [first, second]);
      await bind("acme.other");
      await listed(held, [second]);
      await lock(first, []);
      await bind(board);
      await listed(held, [second]);
      await lock(first, null);
      await listed(held, [first, second]);
      await listed(own, [first, second]);
    } finally { await Promise.all(watches.map(w => w.stop())); }
  });
});

test("an agent using another workspace retains its session's app boundary across moves", async t => {
  const { pi, by, as, root, make, bind, provider, lock, answer } = await fixture(t);
  const account = await provider(pi, "Shared");
  const project = await make(pi, "pi.coding.project");
  const custom = await make(pi, Place.name);
  const session = await make(custom, "pi.sessions.session");
  const at = (workspace, fn) => as(by, async c => fn(await c.get(Workspace, { workspace }), c));
  await bind(board);
  await at(project, (w,c) => w.setRole({ party: { kind: "agent", session }, role: "admin" }, c));
  assert.ok((await answer(session, account, project)).ticks.includes("use"));
  await lock(account, [coding]);
  assert.equal(await answer(session, account, project), null);
  await root(async c => {
    const own = await c.get(SessionModels, { workspace: session, agents: "own" });
    await t.waitFor(() => assert.equal(own.complete.value, true));
    assert.deepEqual(own.providers.value, []);
    await at(custom, (w,c) => w.moveWorkspace({ workspace: session, to: project }, c));
    await t.waitFor(() => assert.deepEqual(own.providers.value, [account]));
    assert.ok((await answer(session, account, project)).ticks.includes("use"));
    await at(project, (w,c) => w.moveWorkspace({ workspace: session, to: custom }, c));
    await t.waitFor(() => assert.deepEqual(own.providers.value, []));
    assert.equal(await answer(session, account, project), null);
  });
});

test("the production bundle checks existing and new agent app boundaries", () => {
  const rel = join("dist", "main.js");
  const path = resolve(import.meta.dirname, "../node_modules/@earendil-works/pi-roam", rel);
  let source = readFileSync(existsSync(path + ".pui-original") ? path + ".pui-original" : path, "utf8");
  source = applyRules(source, rel, approvalMainRules);
  for (const target of targets)
    if (target.rel === rel) source = applyRules(source, rel, target.rules);
  const start = source.indexOf("AccessRules=class{");
  const end = source.indexOf(";function computeAccess(", start);
  assert.ok(start >= 0 && end > start);
  const Rules = Function("NO_PARENT", "partyOf", "return " + source.slice(start + "AccessRules=".length, end))(
    "", session => ({ kind: "agent", session }));
  const lines = { pi: { parent: "" }, session: { parent: "pi", kind: "pi.sessions.session" } };
  const reads = {
    workspaces: { get: ({ workspace }) => lines[workspace] },
    providerLocks: { get: () => ({ apps: [board] }) },
    things: { get: () => ({ thing: "model" }) },
  };
  const rules = new Rules({ reads });
  rules.available = () => ({ kind: "test" });
  rules.blocked = () => undefined;
  assert.deepEqual(rules.newAgentsTicks("pi", "model"), []);
  assert.equal(rules.thingAnswer("session", "model", {}, new Map(),
    { audience: "agents", parties: { own: "session" } }), undefined);
});
