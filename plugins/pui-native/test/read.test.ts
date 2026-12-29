import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import { BACKGROUND_CONTEXT as ctx, type SessionId, withTicks, Workspace } from "@earendil-works/pi-roam/v1";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { testHarness, testServer, thingsStore, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { MAX_READ_BYTES, SessionRead } from "../contract.ts";
import { readEntriesPagewise } from "../server.ts";

const session = "target" as SessionId;
const conversation = "1" as ConversationKey;

function entries(count: number, text: (id: number) => string) {
  const rows = Array.from({ length: count }, (_, i) => ({
    id: i + 1, kind: "pi.assistant", model: [{ role: "assistant", content: text(i + 1) }],
  }));
  return async ({ minEntry = 1, maxEntry = count, order, limit }: Parameters<Parameters<typeof readEntriesPagewise>[0]>[0]) => {
    const slice = rows.slice(minEntry - 1, maxEntry);
    return { items: order === "descending" ? slice.slice(-limit) : slice.slice(0, limit), more: slice.length > limit };
  };
}

test("search continues after empty scan windows without probing withheld entries", async () => {
  const fetch = entries(501, (id) => id === 1 ? "Needle" : id === 7 ? "password=needle" : "other");
  const args = { session, query: "needle" };
  const page = await readEntriesPagewise(fetch, args, conversation);
  assert.equal(page.mode, "search");
  assert.equal(page.redacted, 1);
  assert.deepEqual(page.entries, []);
  assert.ok(page.more && page.truncated);
  assert.equal(page.nextBefore, 2);
  const rest = await readEntriesPagewise(fetch, { ...args, before: page.nextBefore }, conversation);
  assert.deepEqual(rest.entries.map(e => e.id), [1]);
  assert.equal(rest.more, false);
  assert.equal(rest.nextBefore, undefined);
});

test("tail, range and byte-bounded search use exclusive boundaries", async () => {
  const fetch = entries(20, () => "repeat" + "x".repeat(3900));
  const tail = await readEntriesPagewise(fetch, { session, limit: 1 }, conversation);
  assert.equal(tail.mode, "tail");
  assert.equal(tail.nextBefore, 20);
  const prior = await readEntriesPagewise(fetch, { session, before: tail.nextBefore, limit: 1 }, conversation);
  assert.equal(prior.entries[0].id, 19);
  const range = await readEntriesPagewise(fetch, { session, after: 2, limit: 1 }, conversation);
  assert.equal(range.mode, "range");
  assert.equal(range.entries[0].id, 3);
  const seen: number[] = [];
  let before: number | undefined;
  do {
    const page = await readEntriesPagewise(fetch, { session, query: "repeat", before }, conversation);
    assert.ok(Buffer.byteLength(JSON.stringify(page)) <= MAX_READ_BYTES);
    seen.unshift(...page.entries.map(e => e.id));
    before = page.nextBefore;
  } while (before !== undefined);
  assert.deepEqual(seen, Array.from({ length: 20 }, (_, i) => i + 1));
});

test("escaped content fits the wire limit and does not strand older entries", async () => {
  const fetch = entries(2, id => id === 2 ? "needle" + "\u0001".repeat(3990) : "needle");
  for (const mode of ["tail", "search"] as const) {
    const args = { session, mode, ...(mode === "search" ? { query: "needle" } : {}) };
    const first = await readEntriesPagewise(fetch, args, conversation);
    assert.ok(Buffer.byteLength(JSON.stringify(first)) <= MAX_READ_BYTES);
    assert.equal(first.nextBefore, 2);
    assert.equal(first.truncated, true);
    assert.deepEqual(first.entries.map(e => e.id), [2]);
    assert.match(first.entries[0].text, /^needle/);
    const last = await readEntriesPagewise(fetch, { ...args, before: first.nextBefore }, conversation);
    assert.deepEqual(last.entries.map(e => e.id), [1]);
    assert.equal(last.more, false);
  }
});

async function fixture() {
  const plugins = [resolve(import.meta.dirname, ".."), TEST_MODEL_PROVIDER];
  if (process.platform !== "win32") return testServer({ plugins }, ctx);
  // Directory junctions also work on Windows without Developer Mode.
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

test("readable session name filter, URL resolution and source-only parent defaults", async () => {
  const server = await fixture();
  const sessions = [];
  try {
    const peer = await testHarness(server, { plugins: [], settings: "agent thing" }, ctx);
    sessions.push(peer);
    const caller = await testHarness(server, { plugins: [], settings: "agent thing" }, ctx);
    sessions.push(caller);
    const store = await thingsStore(server.host, ctx);
    await server.host.root(async root => {
      const rename = withTicks(await root.get(Workspace, { workspace: peer.workspace }), "rename");
      assert.ok(rename);
      await rename.setName({ name: "я".repeat(100) + " проект" }, root);
    }, ctx);
    const asCaller = { principal: { kind: "worker" as const, session: caller.session } };
    await server.host.root(async root => {
      const rpc = await root.get(SessionRead, {});
      const first = await rpc.list({ limit: 1 }, root);
      assert.equal(first.sessions[0].session, peer.session);
      const query = "ПРОЕКТ";
      assert.equal(first.sessions[0].name, "я".repeat(100));
      const filtered = await rpc.list({ query, limit: 1 }, root);
      assert.deepEqual(filtered.sessions, first.sessions);
      assert.ok(filtered.next);
      await assert.rejects(rpc.list({ cursor: filtered.next, query: "other" }, root), /cursor/);
      assert.deepEqual((await rpc.list({ cursor: filtered.next }, root)).sessions, []);
      assert.deepEqual((await rpc.list({ query: "no such peer" }, root)).sessions, []);
      await assert.rejects(rpc.createScope({ workspace: peer.workspace } as never, root), /unknown field/);
      await store.setPrivate({ workspace: peer.workspace, private: true }, ctx);
      assert.deepEqual((await rpc.list({ query }, root)).sessions, []);
      const path = `/w/${store.pi}/${peer.session}?app=pi.coding.app`;
      assert.deepEqual(await rpc.resolve({ session: path as SessionId }, root), { session: peer.session });
      await assert.rejects(rpc.resolve({ session: "/w/foreign/peer" as SessionId }, root), /session link/);
      assert.deepEqual(await rpc.createScope({}, root), { workspace: store.pi, shared: true });
    }, ctx, asCaller);
  } finally {
    for (const h of sessions) await h.close(ctx);
    await server.close(ctx);
  }
});
