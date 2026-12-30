import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { approvalTargets } from "../scripts/approval-routing.js";
import { grantTargets } from "../scripts/role-grants.js";
import { roleRequestTargets } from "../scripts/role-requests.js";
import { projectPolicyTargets } from "../scripts/project-policy.js";
import { appRoleManagementTargets } from "../scripts/app-role-management.js";
import { appRoleTargets } from "../scripts/app-roles.js";
import { applyRules } from "../scripts/branding.js";
import { elevationFallbackTargets } from "../scripts/elevation-fallback.js";

const sources = new Map();
const targets = [...approvalTargets, ...grantTargets, ...roleRequestTargets, ...projectPolicyTargets,
  ...appRoleManagementTargets, ...appRoleTargets, ...elevationFallbackTargets];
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
const { BACKGROUND_CONTEXT: ctx, Request, RequestInbox, SessionRequestWrites, Workspace,
  defineFacet, obj, plugin } = await import("@earendil-works/pi-roam/v1");
const { Things, serveRequestTypes } = await import("@earendil-works/pi-roam/v1/server");
const { TEST_MODEL_PROVIDER, TEST_PLACES, Place, testServer, owner, person } = await import("@earendil-works/pi-roam/v1/testing");
const { AskElevation, PuiElevations } = await import("@earendil-works/pi-roam/v1/worker");
const { PuiPersonRoles } = await import("@earendil-works/pi-roam/v1/web/kit");
hook.deregister();

const coding = "pi.coding.app";
const board = "test.board";
const explicit = plugin("pui.fallback").request("ordinary", {
  version: 1, input: obj({}), answer: obj({}), workerRaise: true, answeredBy: { atLeast: "admin" },
});
const facet = defineFacet((_host, self) => serveRequestTypes(self, [explicit]));

async function fixture(t, kind = "pi.coding.project") {
  let server = await testServer({ plugins: [TEST_MODEL_PROVIDER, TEST_PLACES], facets: [{ name: "pui.fallback", facet }] }, ctx);
  t.after(() => server.close(ctx));
  const as = (principal, fn) => server.host.root(fn, ctx, { principal });
  const pi = await server.host.root(async c => (await c.get(Things, {})).pi({}, c), ctx);
  const machine = await owner(server, ctx);
  const from = await person(server, { name: "Initiator" }, ctx);
  const other = await person(server, { name: "Other" }, ctx);
  const global = await person(server, { name: "Global", role: "admin", in: [pi] }, ctx);
  const at = (workspace, fn) => as(machine, async c => fn(await c.get(Workspace, { workspace }), c));
  const set = (who, app, role) => as(machine, async c => (await c.get(PuiPersonRoles, { person: who.person }))
    .setAppRole({ app, role }, c));
  const bind = app => as(machine, async c => (await c.get(PuiPersonRoles, { person: from.person }))
    .setAppKind({ kind: Place.name, app }, c));
  await at(pi, (w,c) => w.setProjectDefaults({ shared: true }, c));
  const { workspace } = await at(pi, (w,c) => w.makeWorkspace({
    kind, name: "Target", input: kind === Place.name ? {} : { folder: "/tmp" },
  }, c));
  const { workspace: session } = await at(workspace, (w,c) => w.makeWorkspace({
    kind: "pi.sessions.session", name: "Session", input: { model: null, location: null },
  }, c));
  const raise = (type, args = {}) => as({ kind: "worker", session }, async c =>
    (await c.get(SessionRequestWrites, { session })).raise({
      type: type.name, input: {}, workspace, why: "test", puiInitiator: from.person,
      origin: { conversation: "1", toolCall: "ask" }, invocation: "123456", ...args,
    }, c));
  const inbox = who => as(who, async c => (await (await c.get(RequestInbox, {}))
    .actionablePage({ limit: 100 }, c)).rows.map(row => row.request));
  const see = (who, request) => as(who, async c => (await c.get(Request, { request })).read({}, c));
  return { machine, global, from, other, set, bind, as, at, pi, workspace, session, raise, inbox, see,
    restart: async () => { server = await server.restart(ctx); } };
}

test("a stranded private Admin ask reaches only current target Admins and keeps its identity", async t => {
  const { as, machine, global, from, other, at, workspace, raise, set, inbox, see, restart } = await fixture(t);
  await at(workspace, (w,c) => w.setPrivate({ private: true }, c));
  await set(from, coding, "admin");
  await set(other, board, "admin");
  const ask = await raise(AskElevation);
  const { request } = ask;
  assert.deepEqual(await inbox(from), [request]);
  await assert.rejects(see(machine, request), { code: "forbidden" });
  const answer = { workspace, until: Date.now() + 60_000 };
  await as(from, async c => {
    const held = await c.get(Request, { request });
    const respond = held.answer;
    assert.equal(typeof respond, "function");
    await set(from, coding, "editor");
    await assert.rejects(respond({ answer }, c), { code: "forbidden" });
  });
  await t.waitFor(async () => assert.deepEqual(await inbox(machine), [request]));
  assert.deepEqual(await inbox(global), [request]);
  assert.deepEqual(await inbox(from), []);
  await assert.rejects(see(other, request), { code: "forbidden" });
  assert.deepEqual(await raise(AskElevation, { invocation: "234567" }), ask);
  await restart();
  assert.deepEqual(await inbox(machine), [request]);
  const result = await as(global, async c => (await c.get(Request, { request })).answer({ answer }, c));
  assert.equal(result.kind, "resolved");
  assert.deepEqual(await inbox(machine), []);
});

test("a custom app remap reroutes Editor only after its initiator loses eligibility", async t => {
  const { as, machine, from, other, raise, set, bind, inbox, see } = await fixture(t, Place.name);
  await bind(board);
  await set(from, board, "editor");
  const { request } = await raise(PuiElevations.editor);
  await set(other, coding, "editor");
  await assert.rejects(see(machine, request), { code: "forbidden" });
  assert.deepEqual(await inbox(from), [request]);
  await bind(coding);
  await t.waitFor(async () => assert.deepEqual(await inbox(other), [request]));
  assert.deepEqual(await inbox(machine), [request]);
  assert.deepEqual(await inbox(from), []);
  const result = await as(other, async c => (await c.get(Request, { request }))
    .answer({ answer: { until: Date.now() + 60_000 } }, c));
  assert.equal(result.kind, "resolved");
});

test("a role change leaves closed asks, explicit plugin recipients and viable audiences intact", async t => {
  const { as, machine, from, other, session, raise, set, inbox, see } = await fixture(t);
  await set(from, coding, "admin");
  const closed = await raise(PuiElevations.viewer);
  await as(from, async c => (await c.get(Request, { request: closed.request })).decline({}, c));
  const direct = await raise(explicit, { workspace: session, to: [from.person] });
  const all = await raise(AskElevation, { puiInitiator: other.person });
  const single = await raise(PuiElevations.participant);
  await set(other, coding, "admin");
  await set(from, coding, null);
  await t.waitFor(async () => assert.deepEqual(await inbox(other), [single.request]));
  assert.deepEqual(await inbox(machine), [single.request, all.request]);
  for (const request of [closed.request, direct.request]) {
    await assert.rejects(see(machine, request), { code: "forbidden" });
  }
});

test("losing Global Admin reroutes a Global ask to the Owner, never to an app Admin", async t => {
  const { at, pi, machine, global, from, raise, set, inbox, see } = await fixture(t);
  await set(from, coding, "admin");
  const { request } = await raise(AskElevation, { workspace: pi, puiInitiator: global.person });
  assert.deepEqual(await inbox(global), [request]);
  assert.deepEqual(await inbox(machine), []);
  await at(pi, (w,c) => w.unsetRole({ party: { kind: "person", person: global.person } }, c));
  await t.waitFor(async () => assert.deepEqual(await inbox(machine), [request]));
  assert.deepEqual(await inbox(global), []);
  await assert.rejects(see(from, request), { code: "forbidden" });
});
