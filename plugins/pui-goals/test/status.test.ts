import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { type ConversationId, type EntryRecord, fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { replay } from "../status.ts";
import { GoalStatus } from "../contract.ts";

const root = resolve(import.meta.dirname, "..");
async function fixture() {
  const plugins = [root, TEST_MODEL_PROVIDER];
  if (process.platform !== "win32") return testServer({ plugins }, ctx);
  const link = fs.symlink;
  try {
    fs.symlink = (target, path, type) => link(target, path, type === "dir" ? "junction" : type);
    syncBuiltinESMExports();
    return await testServer({ plugins }, ctx);
  } finally {
    fs.symlink = link;
    syncBuiltinESMExports();
  }
}

test("composer follows goal review, blocked edits, restart, continuation and resolution", async t => {
  const server = await fixture();
  t.after(() => server.close(ctx));
  const h = await testHarness(server, {plugins: [root]}, ctx);
  t.after(() => h.close(ctx));
  const conversation = conversationKey((await (await h.harness(ctx)).durable.root(ctx)).id);
  const params = {session: h.session, conversation};
  const say = () => fauxAssistantMessage([fauxText("ok")]);
  const propose = ({messages}, review?: object) => {
    const goal_id = /goal_id (\d+)/.exec(messages.at(-1).content)![1];
    return fauxAssistantMessage([fauxToolCall("goal_complete", {goal_id, summary: "Done", ...review && {review}})], {stopReason: "toolUse"});
  };
  const blocked = {verdict: "blocked", reason: "Waiting", findings: [
    {requirement: "check", evidence: "missing", nextStep: "wait"},
  ]};
  let elapsed: number;
  await h.host.root(async reader => {
    const {current} = await reader.get(GoalStatus, params);
    assert.equal(current.value, null);
    h.respond([
      async request => {
        await t.waitFor(() => assert.equal(current.value?.status, "working"));
        return propose(request);
      },
      async request => {
        await t.waitFor(() => assert.equal(current.value?.status, "review"));
        return propose(request, blocked);
      }, say(),
    ]);
    await h.ask("/goal Check output", ctx);
    await t.waitFor(() => assert.equal(current.value?.status, "blocked"));
    elapsed = current.value!.elapsedMs;
    assert.ok(elapsed > 0);
    assert.equal(current.value!.runningSince, null);
    h.respond([say()]);
    await h.ask("/goal edit --no-review Check again", ctx);
    await t.waitFor(() => assert.equal(current.value?.objective, "Check again"));
    assert.equal(current.value!.status, "paused");
    assert.equal(current.value!.elapsedMs, elapsed);
  }, ctx);
  await h.restart(ctx);
  await h.host.root(async reader => {
    const {current} = await reader.get(GoalStatus, params);
    await t.waitFor(() => assert.equal(current.value?.elapsedMs, elapsed));
    h.respond([async request => {
      await t.waitFor(() => assert.equal(current.value?.status, "working"));
      assert.ok(current.value!.runningSince);
      assert.equal(current.value!.elapsedMs, elapsed);
      return propose(request);
    }, say()]);
    await h.ask("/goal resume", ctx);
    await t.waitFor(() => assert.equal(current.value, null));
    h.respond([say(), say(), say()]);
    await h.ask("/goal Next", ctx);
    await t.waitFor(() => assert.equal(current.value?.status, "paused"));
    h.respond([say()]);
    await h.ask("/goal stop", ctx);
    await t.waitFor(() => assert.equal(current.value, null));
  }, ctx);
  assert.deepEqual(h.errors, []);
});

test("only the current conversation contributes active time, including across edits and pauses", async () => {
  const input = (id: number, text: string, conversationId = 1) => ({
    id, conversationId, kind: "pi.harness.input", data: {author: {kind: "person", person: "owner"}},
    model: [{role: "user", content: [fauxText("sender"), fauxText(text)], timestamp: id * 1000}],
  } as EntryRecord);
  const read = (...items: EntryRecord[]) => replay({entries: async () => ({items})},
    1 as ConversationId, ctx, undefined, Infinity, async () => undefined);
  const first = [input(1, "/goal Parent", 2), input(2, "/goal Child"), input(3, "/goal edit Updated"), input(5, "/goal pause")];
  const paused = await read(...first);
  assert.deepEqual(paused.view, {objective: "Updated", status: "paused", elapsedMs: 3000, runningSince: null, budgetExhausted: false});
  const resumed = await read(...first, input(10, "/goal resume"), input(12, "/goal pause"));
  assert.equal(resumed.view?.elapsedMs, 5000);
  const answer = fauxAssistantMessage([fauxText("ok")], {timestamp: 8000});
  const next = await read(...first, input(6, "/goal stop"), input(7, "/goal --tokens 1 New"), {
    id: 8, conversationId: 1, model: [{...answer, usage: {...answer.usage, totalTokens: 1}}],
  } as EntryRecord);
  assert.deepEqual(next.view, {objective: "New", status: "paused", elapsedMs: 1000, runningSince: null, budgetExhausted: true});
});
