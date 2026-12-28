import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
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
  const url = pathToFileURL(realpathSync(path)).href;
  const original = sources.get(url) ?? readFileSync(existsSync(path + ".pui-original") ? path + ".pui-original" : path, "utf8");
  sources.set(url, applyRules(original, rel, rules));
}
const hook = registerHooks({
  load: (url, context, next) => sources.has(url)
    ? { shortCircuit: true, format: "module", source: sources.get(url) }
    : next(url, context),
});
const {
  BACKGROUND_CONTEXT: ctx, Request, SessionRequestWrites, SessionElevations, AgentsPicker, ShareList, Workspace, withTicks,
} = await import("@earendil-works/pi-roam/v1");
const { Things } = await import("@earendil-works/pi-roam/v1/server");
const { TEST_MODEL_PROVIDER, testHarness, testServer, owner, person } = await import("@earendil-works/pi-roam/v1/testing");
const { AskElevation, PuiElevations } = await import("@earendil-works/pi-roam/v1/worker");
hook.deregister();

const types = { ...PuiElevations, admin: AskElevation };
const roles = ["viewer", "participant", "editor", "admin"];

async function fixture(t) {
  let server = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, ctx);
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
  const restart = async () => {
    for (const h of harnesses.splice(0)) await h.close(ctx);
    server = await server.restart(ctx);
  };
  const ticks = (workspace = pi) => as({ kind: "worker", session: source }, async c =>
    [...((await c.get(Workspace, { workspace }))?.granted ?? [])]);
  return { server, session, source, pi, people, machine, as, raise, respond, restart, ticks };
}

test("lower grants protect the source and allow issuer and agent revocation", async t => {
  const { source, pi, people, machine, as, raise, respond, ticks } = await fixture(t);
  const worker = { kind: "worker", session: source };
  const revoke = (who, request) => as(who, async c =>
    (await c.get(Workspace, { workspace: pi })).takeBackRequest({ request }, c));
  for (const role of roles.slice(0, 3)) {
    const { request } = await raise(role);
    await respond(people[role], request, { until: Date.now() + 60000 });
    const actual = await ticks();
    assert.ok(actual.includes("present"));
    assert.ok(!actual.includes("share"));
    assert.equal(actual.includes("rename"), role === "editor");
    assert.equal(actual.includes("request"), false); // Request is people-only.
    await assert.rejects(as(machine, async c =>
      (await c.get(Workspace, { workspace: source })).setPrivate({ private: false }, c)));
    await revoke(machine, request);
    assert.deepEqual(await ticks(), actual);
    if (role === "editor") await as(worker, async c =>
      (await c.get(SessionElevations, { workspace: source })).takeBack({ workspace: pi }, c));
    else await revoke(people[role], request);
    assert.ok(!(await ticks()).includes("present"));
  }
});

test("grant changes refresh access, survive restart, then expire", async t => {
  const { people, as, pi, raise, respond, restart, ticks } = await fixture(t);
  const first = await raise("viewer");
  await respond(people.viewer, first.request, { until: Date.now() + 60000 });
  assert.ok(!(await ticks()).includes("rename"));
  await restart();
  assert.ok((await ticks()).includes("present"));
  const second = await raise("editor");
  await respond(people.editor, second.request, { until: Date.now() + 600 });
  assert.ok((await ticks()).includes("rename"));
  await as(people.viewer, async c =>
    (await c.get(Workspace, { workspace: pi })).takeBackRequest({ request: first.request }, c));
  assert.ok((await ticks()).includes("rename"));
  const limit = Date.now() + 5000;
  while ((await ticks()).includes("present") && Date.now() < limit)
    await new Promise(resolve => setTimeout(resolve, 60));
  assert.ok(!(await ticks()).includes("present"));
});

test("Editor does not cross Private, override None or change a standing role", async t => {
  const { source, session, people, machine, pi, as, raise, respond, ticks } = await fixture(t);
  const target = await session();
  const party = { kind: "agent", session: source };
  const change = (workspace, fn) => as(machine, async c => fn(await c.get(Workspace, { workspace }), c));
  await change(target, (place, c) => place.setPrivate({ private: true }, c));
  await change(pi, (place, c) => place.setRole({ party, role: "viewer" }, c));
  const { request } = await raise("editor");
  await respond(people.editor, request, { until: Date.now() + 60000 });
  assert.ok((await ticks()).includes("rename"));
  await assert.rejects(ticks(target), { code: "forbidden" });
  await change(target, (place, c) => place.setPrivate({ private: false }, c));
  assert.ok((await ticks(target)).includes("rename"));
  await change(target, (place, c) => place.setRole({ party, role: "none" }, c));
  await assert.rejects(ticks(target), { code: "forbidden" });
  await change(pi, (place, c) => place.takeBack({ party }, c));
  assert.ok((await ticks()).includes("present"));
  assert.ok(!(await ticks()).includes("rename"));
});

test("peer Viewer cannot change settings, reach siblings or become Admin", async t => {
  const { session, source, machine, as, raise, respond, ticks } = await fixture(t);
  const workspace = await session();
  const other = await session();
  const { request } = await raise("viewer", { workspace });
  await assert.rejects(respond(machine, request, { until: Date.now() + 8 * 86400000 }));
  await respond(machine, request, { until: Date.now() + 60000 });
  const seen = await ticks(workspace);
  assert.ok(seen.includes("present"));
  assert.ok(!seen.includes("share") && !seen.includes("rename"));
  await assert.rejects(ticks(other), { code: "forbidden" });
  await as({ kind: "worker", session: source }, async c =>
    (await c.get(SessionElevations, { workspace: source })).takeBack({ workspace }, c));
  await assert.rejects(ticks(workspace), { code: "forbidden" });
});

async function rows(c, type, args) {
  const { list } = await c.get(type, args);
  const watched = await list.watch(c);
  watched.start(async () => {});
  try { return list.value.rows; } finally { await watched.stop(); }
}

test("a temporary Viewer does not replace a standing Editor in Share", async t => {
  const { source, machine, as, raise, respond, pi, people } = await fixture(t);
  const party = { kind: "agent", session: source };
  await as(machine, async c =>
    (await c.get(Workspace, { workspace: pi })).setRole({ party, role: "editor" }, c));
  const { request } = await raise("viewer");
  await respond(people.viewer, request, { until: Date.now() + 60000 });
  const row = await as(machine, async c =>
    (await rows(c, ShareList, { workspace: pi, thing: "" })).find(r => r.party.session === source));
  assert.equal(row.role, "editor");
  assert.equal(row.elevation.decides, false);
  assert.equal(row.set, "editor");
  assert.equal(row.by.person, machine.person);
});

test("a None row suppresses the temporary Viewer in the agent picker", async t => {
  const { server, session, source, machine, as, raise, respond } = await fixture(t);
  const workspace = await session();
  const local = await person(server, { name: "Local", in: [workspace], role: "admin" }, ctx);
  const offered = () => as(local, async c =>
    (await rows(c, AgentsPicker, { workspace, parent: "", screen: "test" })).some(r => r.party.session === source));
  assert.equal(await offered(), false);
  const { request } = await raise("viewer", { workspace });
  await respond(machine, request, { until: Date.now() + 60000 });
  assert.equal(await offered(), true);
  await as(machine, async c =>
    (await c.get(Workspace, { workspace })).setRole({ party: { kind: "agent", session: source }, role: "none" }, c));
  assert.equal(await offered(), false);
});
