import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { approvalTargets } from "../scripts/approval-routing.js";
import { grantTargets } from "../scripts/role-grants.js";
import { applyRules } from "../scripts/branding.js";
import { roleRequestTargets } from "../scripts/role-requests.js";
import { projectPolicyTargets } from "../scripts/project-policy.js";

// Load the same overlays on a clean or already-branded installation.
const sources = new Map();
for (const { rel, rules } of [...approvalTargets, ...grantTargets, ...roleRequestTargets, ...projectPolicyTargets]) {
  if (!rel.includes("src") || !rel.endsWith(".js")) continue;
  const path = resolve(import.meta.dirname, "../node_modules/@earendil-works/pi-roam", rel);
  const url = pathToFileURL(path).href;
  const original = sources.get(url) ?? readFileSync(existsSync(path + ".pui-original") ? path + ".pui-original" : path, "utf8");
  sources.set(url, applyRules(original, rel, rules));
}
const hook = registerHooks({
  load: (url, context, next) => sources.has(url)
    ? { shortCircuit: true, format: "module", source: sources.get(url) }
    : next(url, context),
});
const {
  BACKGROUND_CONTEXT: ctx, Request, RequestInbox, SessionRequestWrites, Workspace, withTicks,
} = await import("@earendil-works/pi-roam/v1");
const { Things } = await import("@earendil-works/pi-roam/v1/server");
const { TEST_MODEL_PROVIDER, testHarness, testServer, owner, person } = await import("@earendil-works/pi-roam/v1/testing");
const { AskElevation, PuiElevations } = await import("@earendil-works/pi-roam/v1/worker");
const { PuiElevations: web } = await import("@earendil-works/pi-roam/v1/web/kit");
hook.deregister();

const types = { ...PuiElevations, admin: AskElevation };
const roles = ["viewer", "participant", "editor", "admin"];

async function fixture(t) {
  const server = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, ctx);
  t.after(() => server.close(ctx));
  const harnesses = [];
  t.after(() => Promise.all(harnesses.map(h => h.close(ctx))));
  const session = async () => {
    const h = await testHarness(server, { plugins: [], settings: "agent thing" }, ctx);
    harnesses.push(h);
    return h.session;
  };
  const source = await session();
  const machine = await owner(server, ctx);
  const pi = await server.host.root(async c => (await c.get(Things, {})).pi({}, c), ctx);
  const people = {};
  for (const role of roles) people[role] = await person(server, { name: role, in: [pi], role }, ctx);
  const as = (principal, fn) => server.host.root(fn, ctx, { principal });
  const inbox = who => as(who, async c => (await c.get(RequestInbox, {})).actionablePage({ limit: 100 }, c));
  const raise = (role, args = {}) => as({ kind: "worker", session: source }, async c =>
    (await c.get(SessionRequestWrites, { session: source })).raise({
      type: types[role].name, input: {}, workspace: pi, why: "test",
      origin: { conversation: "1", toolCall: "ask" }, invocation: "123456", ...args,
    }, c));
  const respond = (who, request, answer) => as(who, async c => {
    const obj = withTicks(await c.get(Request, { request }), "respond");
    assert.ok(obj);
    return answer ? obj.answer({ answer }, c) : obj.decline({}, c);
  });
  return { session, source, pi, people, machine, as, inbox, raise, respond };
}

test("worker and approval form agree on the three fixed lower declarations", () => {
  assert.equal(AskElevation.name, "pi.things.elevation");
  assert.deepEqual(Object.keys(PuiElevations), roles.slice(0, 3));
  for (const [role, type] of Object.entries(PuiElevations)) {
    assert.equal(type.name, "pi.things.elevation-" + role);
    assert.equal(type.atLeast, role);
    assert.equal(web[role].fingerprint, type.fingerprint);
    assert.throws(() => type.answerAt({ role: "admin", until: 10 }));
  }
});

test("eligible initiator alone, otherwise every person at the requested rung or above", async t => {
  const { people, machine, raise, inbox, respond } = await fixture(t);
  for (const [i, role] of roles.entries()) {
    const { request } = await raise(role, { puiInitiator: people[role].person });
    for (const who of [...Object.values(people), machine]) {
      assert.deepEqual((await inbox(who)).rows.map(r => r.request), who === people[role] ? [request] : []);
    }
    await respond(people[role], request);
    assert.deepEqual(await raise(role), { request, status: "declined" });
    const ask = await raise(role, { invocation: "222", puiInitiator: i ? people.viewer.person : undefined });
    assert.notEqual(ask.request, request);
    assert.deepEqual(await raise(role, { invocation: "333" }), ask);
    for (const [j, who] of [...Object.values(people), machine].entries()) {
      assert.deepEqual((await inbox(who)).rows.map(r => r.request), j >= i ? [ask.request] : []);
    }
    await respond(machine, ask.request);
  }
});

test("pending requests are role-scoped, the server supplies the reader count and rechecks access", async t => {
  const { pi, people, machine, as, raise, inbox } = await fixture(t);
  const ids = new Set();
  for (const role of roles) ids.add((await raise(role, { input: { readers: 0, role: "admin" } })).request);
  assert.equal(ids.size, 4);
  const rows = (await inbox(people.editor)).rows;
  assert.equal(rows.length, 3);
  assert.ok(rows.every(r => r.input.readers >= 1 && r.input.role === undefined));
  await as(machine, async c => withTicks(await c.get(Workspace, { workspace: pi }), "share").unsetRole({
    party: { kind: "person", person: people.editor.person },
  }, c));
  assert.deepEqual((await inbox(people.editor)).rows, []);
  for (const { request } of rows) {
    await as(people.editor, async c => assert.equal(withTicks(await c.get(Request, { request }), "respond"), undefined));
  }
});

test("only Viewer may target a peer session, never an arbitrary recipient", async t => {
  const { session, machine, raise, inbox } = await fixture(t);
  const workspace = await session();
  for (const role of roles.slice(1)) await assert.rejects(raise(role, { workspace }));
  await assert.rejects(raise("viewer", { workspace: "missing" }));
  await assert.rejects(raise("viewer", { workspace, to: [machine.person] }));
  await assert.rejects(raise("viewer", { workspace, why: "" }));
  const { request } = await raise("viewer", { workspace });
  assert.deepEqual((await inbox(machine)).rows.map(r => r.request), [request]);
});
