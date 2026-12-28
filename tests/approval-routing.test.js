import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { approvalTargets } from "../scripts/approval-routing.js";
import { applyRules } from "../scripts/branding.js";

// Exercise the pinned server and worker before or after setup, without writing
// into the installation. The CLI bundle splices are checked in branding.test.js.
const sources = new Map();
for (const { rel, rules } of approvalTargets) {
  if (!rel.includes("src")) continue;
  const path = resolve(import.meta.dirname, "../node_modules/@earendil-works/pi-roam", rel);
  const original = readFileSync(existsSync(path + ".pui-original") ? path + ".pui-original" : path, "utf8");
  sources.set(pathToFileURL(path).href, applyRules(original, rel, rules));
}
const hook = registerHooks({
  load: (url, context, next) => sources.has(url)
    ? { shortCircuit: true, format: "module", source: sources.get(url) }
    : next(url, context),
});
const {
  BACKGROUND_CONTEXT: ctx, Request, RequestInbox, SessionRequestWrites, Workspace,
  defineFacet, obj, plugin, quorum, uuidv7, withTicks,
} = await import("@earendil-works/pi-roam/v1");
const { Things, serveRequestTypes } = await import("@earendil-works/pi-roam/v1/server");
const { TEST_MODEL_PROVIDER, testHarness, testServer, owner, person } = await import("@earendil-works/pi-roam/v1/testing");
const { fauxAssistantMessage, fauxToolCall } = await import("@earendil-works/pi-roam/v1/worker");
hook.deregister();

// Two plugin requests with the same permissions and different decision rules.
const probe = plugin("pui.routing");
const form = { version: 1, input: obj({}), answer: obj({}), workerRaise: true, answeredBy: { atLeast: "admin" } };
const single = probe.request("single", form);
const pair = probe.request("pair", { ...form, resolve: quorum(2) });
const facet = defineFacet((_host, self) => serveRequestTypes(self, [single, pair]));

async function fixture(t) {
  const server = await testServer({ plugins: [TEST_MODEL_PROVIDER], facets: [{ name: "pui.routing", facet }] }, ctx);
  let h;
  t.after(async () => {
    try { await h?.close(ctx); } finally { await server.close(ctx); }
  });
  h = await testHarness(server, { plugins: [], settings: "agent thing" }, ctx);
  const machine = await owner(server, ctx);
  const pi = await server.host.root(async c => (await c.get(Things, {})).pi({}, c), ctx);
  const admin = await person(server, { name: "Admin", in: [pi], role: "admin" }, ctx);
  const editor = await person(server, { name: "Editor", in: [pi], role: "editor" }, ctx);
  const as = (principal, fn) => server.host.root(fn, ctx, { principal });
  const inbox = who => as(who, async c => {
    const page = await (await c.get(RequestInbox, {})).actionablePage({ limit: 100 }, c);
    return page.rows.map(row => row.request);
  });
  const raise = (args = {}) => as({ kind: "worker", session: h.session }, async c =>
    (await c.get(SessionRequestWrites, { session: h.session })).raise({
      type: "pi.things.elevation", input: {}, workspace: pi, why: "test",
      origin: { conversation: "1", toolCall: "ask" }, invocation: "123456", ...args,
    }, c));
  return { server, pi, machine, admin, editor, as, inbox, raise, h };
}

async function ask({ h, pi }, author, fields = {}) {
  const code = `console.log(await tools.pi__things__workspace__ask_elevation({workspace: "${pi}", why: "test"}))`;
  h.respond([
    fauxAssistantMessage(fauxToolCall("codemode", { code }), { stopReason: "toolUse" }),
    fauxAssistantMessage("done"),
  ]);
  const harness = await h.harness(ctx);
  const id = await harness.submit(undefined, {
    text: "Please do this", requestId: `sessions:${author.person}:${uuidv7()}`, author, ...fields,
  }, ctx);
  assert.equal((await (await harness.durable.submission(id, ctx)).wait(ctx)).status, "done");
  const [result] = h.results();
  assert.match(result.text, /"status":"open"/);
  return result.text.match(/"request":"([^"]+)"/)[1];
}

test("Global elevation from a nested tool goes only to its initiating Owner, also after another Admin joins", async t => {
  const f = await fixture(t);
  const { machine, admin, inbox, raise, as, pi } = f;
  const request = await ask(f, machine);
  assert.deepEqual(await inbox(machine), [request]);
  assert.deepEqual(await inbox(admin), []);
  assert.deepEqual(await raise({ puiInitiator: admin.person }), { request, status: "open" });
  assert.deepEqual(await inbox(machine), [request]);
  assert.deepEqual(await inbox(admin), []);
  const outcome = await as(machine, async c => withTicks(await c.get(Request, { request }), "respond").answer({
    answer: { workspace: pi, until: Date.now() + 60_000 },
  }, c));
  assert.equal(outcome.kind, "resolved");
});

test("a native send from an Admin selects them alone, and losing Admin removes their response rights", async t => {
  const f = await fixture(t);
  const { machine, admin, pi, inbox, as } = f;
  const request = await ask(f, admin, {
    requestId: `inputs:person:${admin.person}:vcs:${uuidv7()}`, entry: { kind: "pui.routing.send", data: {} },
  });
  assert.deepEqual(await inbox(admin), [request]);
  assert.deepEqual(await inbox(machine), []);
  await as(machine, async c => withTicks(await c.get(Workspace, { workspace: pi }), "share").unsetRole({
    party: { kind: "person", person: admin.person },
  }, c));
  assert.deepEqual(await inbox(admin), []);
  await as(admin, async c => assert.equal(withTicks(await c.get(Request, { request }), "respond"), undefined));
});

test("an ineligible initiator leaves the Owner and all Global Admins eligible until the first decision", async t => {
  const f = await fixture(t);
  const { server, pi, machine, admin, editor, as, inbox, raise } = f;
  const other = await person(server, { name: "Other", in: [pi], role: "admin" }, ctx);
  const request = await ask(f, editor);
  assert.deepEqual(await inbox(editor), []);
  for (const who of [machine, admin, other]) assert.deepEqual(await inbox(who), [request]);
  assert.deepEqual(await raise(), { request, status: "open" });
  const outcome = await as(machine, async c => withTicks(await c.get(Request, { request }), "respond").decline({}, c));
  assert.equal(outcome.kind, "declined");
  for (const who of [machine, admin, other]) assert.deepEqual(await inbox(who), []);
  assert.deepEqual(await raise(), { request, status: "declined" });
});

test("a mismatched author and submission ID give no routing preference", async t => {
  const f = await fixture(t);
  const { machine, admin, inbox } = f;
  const request = await ask(f, machine, { requestId: `sessions:${admin.person}:${uuidv7()}` });
  assert.deepEqual(await inbox(machine), [request]);
  assert.deepEqual(await inbox(admin), [request]);
});

test("scope follows the requested workspace, with no hint falling back to all eligible Admins", async t => {
  const { server, machine, admin, inbox, raise, h } = await fixture(t);
  const local = await person(server, { name: "Local", in: [h.workspace], role: "admin" }, ctx);
  const { request: global } = await raise();
  const { request: scoped } = await raise({ workspace: h.workspace, puiInitiator: local.person });
  assert.deepEqual(await inbox(machine), [global]);
  assert.deepEqual(await inbox(admin), [global]);
  assert.deepEqual(await inbox(local), [scoped]);
});

test("plugin Admin requests use the same rule while explicit, quorum and ordinary requests keep their audiences", async t => {
  const { machine, admin, editor, inbox, raise, h } = await fixture(t);
  const base = { workspace: h.workspace, type: single.name, puiInitiator: admin.person };
  const { request: routed } = await raise(base);
  const { request: explicit } = await raise({ ...base, invocation: "123457", to: [machine.person] });
  const { request: vote } = await raise({ ...base, invocation: "123458", type: pair.name });
  const { request: question } = await raise({
    ...base, invocation: "123459", type: "pi.things.question", input: { question: "test?" },
  });
  assert.deepEqual(await inbox(machine), [question, vote, explicit]);
  assert.deepEqual(await inbox(admin), [question, vote, routed]);
  assert.deepEqual(await inbox(editor), [question]);
});
