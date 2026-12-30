import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { approvalMainRules, approvalTargets } from "../scripts/approval-routing.js";
import { grantTargets } from "../scripts/role-grants.js";
import { roleRequestTargets } from "../scripts/role-requests.js";
import { projectPolicyTargets } from "../scripts/project-policy.js";
import { applyRules } from "../scripts/branding.js";
import { appRoleManagementTargets } from "../scripts/app-role-management.js";
import { appRoleTargets } from "../scripts/app-roles.js";
import { providerAppTargets } from "../scripts/provider-apps.js";
import { appBoundaryTargets } from "../scripts/app-boundary.js";
import { providerMoveTargets } from "../scripts/provider-move.js";

const sources = new Map();
const overlays = [{ rel: join("dist", "main.js"), rules: approvalMainRules }, ...approvalTargets, ...grantTargets, ...roleRequestTargets, ...projectPolicyTargets,
  ...appRoleManagementTargets, ...appRoleTargets, ...providerAppTargets, ...appBoundaryTargets, ...providerMoveTargets];
for (const { rel, rules } of overlays) {
  if (!rel.endsWith(".js")) continue;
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
const { BACKGROUND_CONTEXT: ctx, Workspace, MovePreview, callerKeyOf } = await import("@earendil-works/pi-roam/v1");
const { Things } = await import("@earendil-works/pi-roam/v1/server");
const { TEST_MODEL_PROVIDER, TEST_PLACES, Place, testServer, owner, testModelProvider } = await import("@earendil-works/pi-roam/v1/testing");
const { PersonRoles, PuiProviderApps } = await import("../node_modules/@earendil-works/pi-roam/dist/src/things/lists.js");
const { ThingsStore } = await import("../node_modules/@earendil-works/pi-roam/dist/src/things/contract.server.js");
hook.deregister();

const coding = "pi.coding.app", board = "acme.board";
async function fixture(t) {
  const server = await testServer({ plugins: [TEST_MODEL_PROVIDER, TEST_PLACES] }, ctx);
  t.after(() => server.close(ctx));
  const pi = await server.host.root(async c => (await c.get(Things, {})).pi({}, c), ctx);
  const by = await owner(server, ctx);
  const asOwner = fn => server.host.root(fn, ctx, { principal: by });
  const at = (workspace, fn) => asOwner(async c => fn(await c.get(Workspace, { workspace }), c));
  const make = (workspace, kind, input) => at(workspace, async (w,c) =>
    (await w.makeWorkspace({ kind, name: "Test", input }, c)).workspace);
  await at(pi, (w,c) => w.setProjectDefaults({ shared: true }, c));
  const project = await make(pi, "pi.coding.project", { folder: "/tmp" });
  const custom = await make(pi, Place.name, {});
  const session = await make(project, "pi.sessions.session", { model: null, location: null });
  const bind = app => asOwner(async c => (await c.get(PersonRoles, { person: by.person }))
    .setAppKind({ kind: Place.name, app }, c));
  const provider = (workspace, name) => testModelProvider(server, { workspace, name, by }, ctx);
  const lock = (thing, apps) => asOwner(async c => (await c.get(PuiProviderApps, { thing })).setApps({ apps }, c));
  const preview = (parent, to) => asOwner(async c => (await c.get(MovePreview, { parent, workspace: session, to })).report.value);
  const move = (parent, to) => at(parent, (w,c) => w.moveWorkspace({ workspace: session, to }, c));
  const use = thing => server.host.root(async c => {
    const answer = await (await c.get(ThingsStore, {})).answerOf({
      workspace: session, thing, callerKey: callerKeyOf({ kind: "agent", session }),
    }, c);
    return answer?.ticks.includes("use") ?? false;
  }, ctx);
  return { pi, project, custom, session, bind, provider, lock, preview, move, use };
}

test("move preview warns of a retained provider lost solely through an app lock", async t => {
  const { pi, project, custom, bind, provider, lock, preview, move, use } = await fixture(t);
  const shared = await provider(pi, "Shared");
  const local = await provider(project, "Local");
  const accounts = async () => (await preview(project, custom)).things.map(row => row.thing);
  await bind(board);
  assert.ok((await accounts()).includes(local));
  for (const apps of [null, [], [board], [coding, board]]) {
    await lock(shared, apps);
    assert.equal((await accounts()).includes(shared), false);
  }
  await lock(shared, [coding]);
  assert.equal(await use(shared), true);
  assert.equal((await accounts()).filter(id => id === shared).length, 1);
  await bind(coding);
  assert.equal((await accounts()).includes(shared), false);
  await bind(null);
  assert.equal((await accounts()).includes(shared), true);
  await bind(board);
  await move(project, custom);
  assert.equal(await use(shared), false);
  const toGlobal = async () => (await preview(custom, pi)).things.some(row => row.thing === shared);
  assert.equal(await toGlobal(), false);
  await lock(shared, [board]);
  assert.equal(await toGlobal(), true);
  await lock(shared, [coding, board]);
  assert.equal(await toGlobal(), false);
});

test("a session-local locked provider contributes only to the unnamed loss count", async t => {
  const { project, custom, session, bind, provider, lock, preview, move, use } = await fixture(t);
  await bind(board);
  const account = await provider(session, "Private account");
  const before = await preview(project, custom);
  await lock(account, [coding]);
  assert.equal(await use(account), true);
  const after = await preview(project, custom);
  assert.equal(after.unseenThings, before.unseenThings + 1);
  assert.deepEqual(after.things, before.things);
  await move(project, custom);
  assert.equal(await use(account), false);
});

test("production move report uses the destination app for an inherited provider", () => {
  const path = resolve(import.meta.dirname, "../node_modules/@earendil-works/pi-roam/dist/main.js");
  const source = sources.get(pathToFileURL(realpathSync(path)).href);
  const part = (start, stop) => {
    const from = source.indexOf(start), to = source.indexOf(stop, from);
    assert.ok(from !== -1 && to > from);
    return source.slice(from, to);
  };
  const Rules = Function("NO_PARENT", "return " +
    part("AccessRules=class{", ";function computeAccess(").slice("AccessRules=".length))("");
  const losses = Function("return " + part("function moveLosses(", "function reportedLosses("))();
  const lines = {
    pi: { parent: "" },
    session: { kind: "pi.sessions.session", parent: "pi" },
    other: { kind: "custom", parent: "pi" },
  };
  const empty = { index: () => new Map([["pi", []], ["pui-app/" + coding, []]]) };
  const reads = {
    workspaces: { get: ({ workspace }) => lines[workspace] },
    appKinds: { get: () => ({ app: board }) },
    providerLocks: { get: () => ({ apps: [coding] }) },
    roles: empty, lower: empty, elevations: empty,
  };
  const rules = new Rules({ reads });
  rules.newAgentsTicks = () => ["use"];
  rules.accessOf = () => ({ things: new Map([["account", { at: "pi" }]]) });
  const reader = { c: reads, rules, kinds: () => ({ overrides: () => false }) };
  assert.deepEqual(losses(reader, { workspace: "session", to: "other" }).things, ["account"]);
});
