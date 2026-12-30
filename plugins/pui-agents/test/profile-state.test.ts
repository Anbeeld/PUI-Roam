import test from "node:test";
import assert from "node:assert/strict";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import type { Harness, ConversationId } from "@earendil-works/pi-roam/v1/worker";
import { parseProfileMarkdown, resolveProfile } from "../profiles.ts";
import { boundKey, targetKey } from "../profile-state.ts";

test("legacy bindings prefer the longest custom prefix and persist across profile changes", async () => {
  const key = conversationKey(5 as ConversationId);
  const docs = new Map<number, {profile: string | null}>();
  const durable = {
    snapshot: async (_: unknown, id: number) => docs.get(id),
    commit: async (fn: (tx: unknown) => unknown) => fn({
      doc: async (_: unknown, id: number) => {
        if (!docs.has(id)) docs.set(id, {profile:null});
        return docs.get(id);
      }
    }),
  } as unknown as Harness;
  const profiles = new Map(["Explorer-Web", "Explorer-Web-News"].map(name => [name, parseProfileMarkdown(name, "Inspect", "instance")]));
  const name = "Explorer-web-news:latest";
  assert.equal(await boundKey(durable, key, name, profiles, ctx), "explorer-web-news");
  assert.deepEqual(docs.get(5), {profile:"explorer-web-news"});
  profiles.clear();
  const retained = await boundKey(durable, key, name, profiles, ctx);
  assert.equal(retained, "explorer-web-news");
  assert.throws(() => resolveProfile(retained, profiles), /unavailable/);
  assert.equal(await boundKey(durable, conversationKey(6 as ConversationId), "Worker_test", profiles, ctx), "worker");
  assert.equal(await boundKey(durable, conversationKey(7 as ConversationId), "Unknown", profiles, ctx), null);
  assert.equal(docs.has(7), false);
});

test("targeting by name follows Pi's active-first and first-archived semantics", () => {
  const first = conversationKey(10 as ConversationId);
  const second = conversationKey(11 as ConversationId);
  const archived = {name:"shared", archived:true as const};
  assert.equal(targetKey(new Map([[first, archived],[second, archived]]), "shared"), first);
  assert.equal(targetKey(new Map([[first, archived],[second, {name:"shared"}]]), "shared"), second);
  assert.throws(() => targetKey(new Map([[first, archived]]), "SHARED"), /unknown subagent/i);
});
