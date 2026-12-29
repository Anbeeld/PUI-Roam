import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";
import {
  BACKGROUND_CONTEXT as ctx,
  forbidden,
  ThingsList,
  Workspace,
  uuidv7,
  type SessionId,
  type WorkspaceId,
} from "@earendil-works/pi-roam/v1";
import { MessagesKind } from "@earendil-works/pi-roam/v1/agent-to-agent";
import type { ConversationKey } from "@earendil-works/pi-roam/v1/harness";
import { SessionAccess, Things } from "@earendil-works/pi-roam/v1/server";
import { SessionControl, SessionWorkspace } from "@earendil-works/pi-roam/v1/sessions";
import { owner, testHarness, testServer, thingsStore, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { MAX_READ_BYTES, SessionRead, sensitive } from "../contract.ts";
import { authorizePeerRead, linkedSession, readEntriesPagewise } from "../server.ts";
import { findLatestInput, ownedStop, parseCreate, parseSend, permitted } from "../worker.ts";

test("peer controls register no composer commands or slash suggestions", async () => {
  const dir = new URL("../", import.meta.url);
  for (const file of (await fs.readdir(dir)).filter(name => /^web\.tsx?$/.test(name))) {
    const code = await fs.readFile(new URL(file, dir), "utf8");
    assert.doesNotMatch(code, /composerPart|peerSuggestions|peer-commands|slot\s*:\s*["']suggestions["']/);
  }
});

async function fixture(plugins: string[]) {
  if (process.platform !== "win32") return testServer({ plugins }, ctx);
  // The Roam fixture links plugin directories. Junctions work without Developer Mode.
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

const send = "pi__agent_to_agent__messages__send";
const make = "pi__sessions__session__make";
const stop = "[PUI request to stop my own task]";

function input(text: string, session?: string) {
  return {
    kind: "pi.harness.input",
    data: { author: session ? { kind: "agent", session } : { kind: "person", person: "test" } },
    model: [{ role: "user", content: [{ type: "text", text: "sender" }, { type: "text", text }] }],
  };
}

test("legacy peer commands no longer authorize session actions", () => {
  assert.ok(!permitted(input("PUI create c\nhello"), make, { workspace: "c", name: "hello" }));
  assert.ok(!permitted(input("PUI send b\nhello"), send, { session: "b", message: "hello" }));
  assert.ok(!permitted(input("PUI send --steer b\nhello"), send, { session: "b", message: "hello", steer: true }));
  assert.ok(!permitted(input("PUI stop b"), send, { session: "b", message: stop, steer: true }));
});

test("only exact human grants, scoped to the operation and steer flag, authorize peer sends", () => {
  const args = { session: "b", message: "hello" };
  assert.ok(permitted(input("session message b\nhello"), send, args));
  assert.ok(permitted(input("session message b\nhello"), send, { ...args, steer: false }));
  assert.ok(!permitted(input("session message c\nhello"), send, args));
  assert.ok(!permitted(input("session message b\nhello", "a"), send, args));
  assert.ok(!permitted(input("session message b\nhello"), send, { ...args, steer: true }));
  assert.ok(!permitted(input("session message b\nhello"), send, { ...args, extra: 1 }));

  // session steer requires steer: true and rejects false/omitted.
  assert.ok(permitted(input("session steer b\nhello"), send, { ...args, steer: true }));
  assert.ok(!permitted(input("session steer b\nhello"), send, args));
  assert.ok(!permitted(input("session steer b\nhello"), send, { ...args, steer: false }));
  assert.ok(!permitted(input("session steer --steer b\nhello"), send, { ...args, steer: true }));
  assert.equal(parseSend("session message --steer b\nhello"), undefined);
  assert.equal(parseSend("session steer\nhello"), undefined);
  assert.equal(parseSend("session message --bogus b\nhello"), undefined);

  assert.ok(permitted(input("session cancel b"), send, { session: "b", message: stop, steer: true }));
  assert.ok(!permitted(input("session message b\n" + stop), send, { session: "b", message: " " + stop }));
  assert.ok(!permitted(input("session steer b\n" + stop), send, { session: "b", message: stop, steer: true }));
});

test("session create supports optional --model provider/id and --effort level matching session__make schema", () => {
  // Default (no model/effort).
  assert.ok(permitted(input("session create c\nhello"), make, { workspace: "c", name: "hello" }));
  assert.ok(!permitted(input("session create c\nhello"), make, { workspace: "c", name: "hello", shared: true }));
  assert.ok(
    !permitted(input("session create c\nhello"), make, {
      workspace: "c",
      name: "hello",
      model: { provider: "p", model: "m", thinking: "low" },
    }),
  );

  // --model and --effort in either order, including nested model IDs with slashes.
  const cmd1 = input("session create --model anthropic/claude-sonnet-4 --effort high ws1\nMy session");
  assert.ok(
    permitted(cmd1, make, {
      workspace: "ws1",
      name: "My session",
      model: { provider: "anthropic", model: "claude-sonnet-4", thinking: "high" },
    }),
  );
  assert.ok(
    !permitted(cmd1, make, {
      workspace: "ws1",
      name: "My session",
      model: { provider: "anthropic", model: "claude-sonnet-4", thinking: "low" },
    }),
  );
  assert.ok(
    !permitted(cmd1, make, {
      workspace: "ws1",
      name: "My session",
      model: { provider: "anthropic", model: "claude-sonnet-4", thinking: "high", extra: true },
    }),
  );
  assert.ok(!permitted(cmd1, make, { workspace: "ws1", name: "My session" }));

  const cmd2 = input("session create --effort medium --model openrouter/org/model ws2\nNested");
  assert.ok(
    permitted(cmd2, make, {
      workspace: "ws2",
      name: "Nested",
      model: { provider: "openrouter", model: "org/model", thinking: "medium" },
    }),
  );

  // --model without --effort pins provider & model and requires a valid ThinkingLevel.
  const cmd3 = input("session create --model prov1/mod1 ws3\nDefault effort");
  assert.ok(
    permitted(cmd3, make, {
      workspace: "ws3",
      name: "Default effort",
      model: { provider: "prov1", model: "mod1", thinking: "low" },
    }),
  );
  assert.ok(
    !permitted(cmd3, make, {
      workspace: "ws3",
      name: "Default effort",
      model: { provider: "prov1", model: "mod1", thinking: "turbo" },
    }),
  );

  // Invalid flag combinations rejected.
  assert.equal(parseCreate("session create --effort low ws1\nName"), undefined);
  assert.equal(parseCreate("session create --model noslash ws1\nName"), undefined);
  assert.equal(parseCreate("session create --model a/b --effort bogus ws1\nName"), undefined);
  assert.equal(parseCreate("session create --model a/b --model c/d ws1\nName"), undefined);
  assert.equal(parseCreate("session create --unknown x ws1\nName"), undefined);
});

test("stop only covers the active caller's own work", () => {
  const request = input(stop, "a");
  assert.ok(ownedStop([input("task", "a"), request]));
  assert.ok(!ownedStop([request]));
  assert.ok(!ownedStop([input("task", "b"), request]));
  assert.ok(!ownedStop([input("task", "a"), input("person's request"), request]));
});

test("findLatestInput paginates past 64 entries and filters by conversationId", async () => {
  const target = { ...input("session message b\nhello"), id: 10, conversationId: 2 };
  const parentNewer = { ...input("session message b\nparent"), id: 15, conversationId: 1 };
  const toolNoise = Array.from({ length: 70 }, (_, i) => ({
    id: 100 - i,
    conversationId: 2,
    kind: "pi.harness.tool",
    model: [],
  }));
  const all = [...toolNoise, parentNewer, target];
  const pages = [all.slice(0, 64), all.slice(64)];
  const seenCursors: unknown[] = [];
  const tx = {
    async scanEntries(_query: unknown, _limit: number, cursor?: { page: number }) {
      seenCursors.push(cursor);
      const index = cursor?.page ?? 0;
      return {
        items: pages[index] ?? [],
        next: index + 1 < pages.length ? { page: index + 1 } : undefined,
      };
    },
  };
  const found = await findLatestInput(tx as never, 2 as never, 1 as never);
  assert.equal(found, target);
  assert.equal(seenCursors.length, 2);
});

test("readEntriesPagewise paginates tail/range/search, redacts credentials, avoids secret search oracle, and caps at 16 KB", async () => {
  const session = "peer-session" as SessionId;
  const conversation = "1" as ConversationKey;
  const makeEntry = (id: number, text: string, role = "assistant") => ({
    id,
    kind: role === "user" ? "pi.harness.input" : "pi.assistant",
    data: role === "user" ? { author: { kind: "person", person: "u1", name: "Alice" } } : undefined,
    model: [
      {
        role,
        timestamp: 1000 + id,
        content: role === "user" ? [{ type: "text", text: "sender" }, { type: "text", text }] : [{ type: "text", text }],
      },
    ],
  });

  const secretValue = "sk-1234567890abcdef1234567890";
  assert.ok(sensitive(secretValue));

  const dataset = [
    makeEntry(1, "alpha start", "user"),
    makeEntry(2, "needle in entry two"),
    makeEntry(3, "token=" + secretValue + " needle hidden"),
    makeEntry(4, "x".repeat(6000)),
    makeEntry(5, "needle in entry five"),
  ];

  const fetchPage = async (query: { minEntry?: number; maxEntry?: number; order: "ascending" | "descending"; limit: number }) => {
    const filtered = dataset.filter(
      (e) =>
        (query.minEntry === undefined || e.id >= query.minEntry) &&
        (query.maxEntry === undefined || e.id <= query.maxEntry),
    );
    if (query.order === "descending") {
      const slice = filtered.slice(-query.limit);
      return { items: slice, more: filtered.length > slice.length };
    }
    const slice = filtered.slice(0, query.limit);
    return { items: slice, more: filtered.length > slice.length };
  };

  // tail mode redacts entry 3 and clips entry 4.
  const tail = await readEntriesPagewise(fetchPage, { session, mode: "tail", limit: 3 }, conversation);
  assert.deepEqual(
    tail.entries.map((e) => e.id),
    [3, 4, 5],
  );
  assert.equal(tail.redacted, 1);
  assert.equal(tail.entries[0].redacted, true);
  assert.equal(tail.entries[0].text, "[Withheld: possible credential]");
  assert.equal(tail.truncated, true);
  assert.equal(tail.more, true);

  // range mode respects after/before bounds.
  const range = await readEntriesPagewise(fetchPage, { session, mode: "range", after: 1, before: 4, limit: 10 }, conversation);
  assert.deepEqual(
    range.entries.map((e) => e.id),
    [2, 3],
  );
  assert.equal(range.redacted, 1);

  // before: 1 returns empty safely.
  const empty = await readEntriesPagewise(fetchPage, { session, mode: "range", before: 1, limit: 10 }, conversation);
  assert.deepEqual(empty.entries, []);
  assert.equal(empty.more, false);

  // search mode skips redacted entries so queries cannot probe secrets.
  const searchHits = await readEntriesPagewise(fetchPage, { session, mode: "search", query: "needle", limit: 10 }, conversation);
  assert.deepEqual(
    searchHits.entries.map((e) => e.id),
    [2, 5],
  );
  assert.equal(searchHits.redacted, 1);
  const oracle = await readEntriesPagewise(fetchPage, { session, mode: "search", query: secretValue, limit: 10 }, conversation);
  assert.deepEqual(oracle.entries, []);
  assert.equal(oracle.redacted, 1);

  // Strict 16 KB output cap across many large entries.
  const big = Array.from({ length: 20 }, (_, i) => makeEntry(i + 1, "y".repeat(3000)));
  const bigRes = await readEntriesPagewise(
    async () => ({ items: big, more: false }),
    { session, mode: "tail", limit: 20 },
    conversation,
  );
  assert.ok(Buffer.byteLength(JSON.stringify(bigRes), "utf8") <= MAX_READ_BYTES);
  assert.equal(bigRes.truncated, true);
  assert.equal(bigRes.more, true);
  assert.ok(bigRes.entries.length > 0 && bigRes.entries.length < 20);
});

test("session links accept the local Pi and configured host or relay without echoing invalid links", () => {
  const pi = "00000000-1111-2222-3333-444444444444" as WorkspaceId;
  const peer = "00000000-1111-2222-3333-555555555555";
  const path = `/w/${pi}/00000000-1111-2222-3333-666666666666/${peer}?app=pi.coding.app`;
  const bases = ["https://host.test", "https://relay.test/pi"];
  for (const prefix of [...bases, ""]) assert.equal(linkedSession(prefix + path, pi, bases), peer);
  assert.equal(linkedSession("http://localhost:2345" + path, pi, [null, null]), peer);
  for (const link of [
    "//host.test" + path, "https://unrelated.test" + path, "https://relay.test" + path,
    "https://user@host.test" + path, "file://" + path, path.replace(pi, peer),
    path.replace(peer, "t/" + peer), path.replace(peer, "../" + peer), path.replace(peer, peer + "%2F"),
  ]) {
    assert.throws(() => linkedSession(link + "&sensitive-data", pi, bases), (error: Error) =>
      /session link/.test(error.message) && !error.message.includes("sensitive-data"));
  }
});

test("authorizePeerRead enforces every authorization matrix branch", async () => {
  const from = "sess-from" as SessionId;
  const target = "sess-target" as SessionId;
  const watchable = <T>(value: T) => ({
    value,
    watch: async () => ({ value, start: () => {}, stop: async () => {} }),
  });

  type Scenario = {
    name: string;
    targetId?: SessionId;
    liveKind?: string;
    present?: boolean;
    targetForbidden?: boolean;
    isPrivate?: boolean;
    main?: string;
    fromNet?: string;
    fromHidden?: boolean;
    targetNet?: string;
    targetHidden?: boolean;
    admin?: boolean;
    hasRead?: boolean;
    expectAllow?: boolean;
    expectError?: RegExp;
  };

  function makeRoot(s: Scenario) {
    const netRow = (thing: string | undefined, hidden = false) =>
      thing === undefined ? [] : [{ thing, kind: MessagesKind.name, hidden }];
    return {
      ...ctx,
      async get(contract: unknown, params: Record<string, unknown>) {
        if (contract === Workspace) {
          if (s.targetForbidden) throw forbidden("gone");
          return {
            state: watchable({ kind: "live" as const }),
            info: watchable({
              present: s.present ?? true,
              name: "Peer",
              kind: s.liveKind ?? SessionWorkspace.name,
              private: s.isPrivate ?? false,
            }),
            activity: watchable({
              summary: s.main ? { main: s.main } : null,
            }),
            release: () => {},
          };
        }
        if (contract === ThingsList) {
          const isFrom = params.workspace === from;
          const rows = isFrom ? netRow(s.fromNet, s.fromHidden) : netRow(s.targetNet, s.targetHidden);
          return {
            state: watchable({ kind: "live" as const }),
            list: watchable({ rows }),
            release: () => {},
          };
        }
        if (contract === Things) {
          return {
            async answerOf() {
              return s.admin ? { ticks: ["share"] } : { ticks: ["read"] };
            },
          };
        }
        if (contract === SessionAccess) {
          return {
            state: watchable({ kind: "live" as const }),
            answer: watchable(s.hasRead ? { agentThing: "agent-1", ticks: ["read"] } : null),
            release: () => {},
          };
        }
        throw new Error(`unexpected contract: ${String(contract)}`);
      },
    };
  }

  const cases: Scenario[] = [
    {
      name: "self-read refused",
      targetId: from,
      fromNet: "net-1",
      targetNet: "net-1",
      expectError: /own session/,
    },
    {
      name: "missing or forbidden target session refused",
      targetForbidden: true,
      fromNet: "net-1",
      targetNet: "net-1",
      expectError: /no live session/,
    },
    {
      name: "non-present workspace never treated as shared",
      present: false,
      fromNet: "net-1",
      targetNet: "net-1",
      expectError: /no live session/,
    },
    {
      name: "non-session workspace refused",
      liveKind: "pi.workspaces.folder",
      fromNet: "net-1",
      targetNet: "net-1",
      expectError: /no live session/,
    },
    {
      name: "missing A2A thing at caller refused even with Admin",
      targetNet: "net-1",
      admin: true,
      expectError: /Agent to agent in effect/,
    },
    {
      name: "missing A2A thing at target refused even with Admin",
      fromNet: "net-1",
      admin: true,
      expectError: /Agent to agent in effect/,
    },
    {
      name: "hidden A2A thing at caller counts as missing",
      fromNet: "net-1",
      fromHidden: true,
      targetNet: "net-1",
      expectError: /Agent to agent in effect/,
    },
    {
      name: "hidden A2A thing at target counts as missing",
      fromNet: "net-1",
      targetNet: "net-1",
      targetHidden: true,
      expectError: /Agent to agent in effect/,
    },
    {
      name: "different A2A network refused without Admin",
      fromNet: "net-1",
      targetNet: "net-2",
      expectError: /another Agent to agent network/,
    },
    {
      name: "Admin (share) bypasses different network",
      fromNet: "net-1",
      targetNet: "net-2",
      admin: true,
      expectAllow: true,
    },
    {
      name: "Admin (share) bypasses Private session without read tick",
      fromNet: "net-1",
      targetNet: "net-2",
      isPrivate: true,
      admin: true,
      hasRead: false,
      expectAllow: true,
    },
    {
      name: "Private session without SessionAccess read tick refused",
      fromNet: "net-1",
      targetNet: "net-1",
      isPrivate: true,
      hasRead: false,
      expectError: /Private.*lack Read/,
    },
    {
      name: "Private session with SessionAccess read tick allowed",
      fromNet: "net-1",
      targetNet: "net-1",
      isPrivate: true,
      hasRead: true,
      expectAllow: true,
    },
    {
      name: "same network shared session allowed without explicit read tick",
      fromNet: "net-1",
      targetNet: "net-1",
      isPrivate: false,
      hasRead: false,
      main: "7",
      expectAllow: true,
    },
  ];

  for (const c of cases) {
    const root = makeRoot(c) as never;
    const dest = c.targetId ?? target;
    if (c.expectAllow) {
      const live = await authorizePeerRead(from, dest, root);
      assert.equal(live.name, "Peer", c.name);
      assert.equal(live.main, c.main ?? "1", c.name);
    } else {
      await assert.rejects(authorizePeerRead(from, dest, root), c.expectError, c.name);
    }
  }
});

test("Roam blocks unauthorized nested tools, removes pui_background, and enforces SessionRead admission", async () => {
  const plugins = [resolve(import.meta.dirname, "..")];
  const server = await fixture([...plugins, TEST_MODEL_PROVIDER]);
  try {
    // Non-worker principal is denied by SessionRead admission.
    await assert.rejects(
      server.host.root((root) => root.get(SessionRead, {}), ctx),
      /session workers only/,
    );

    const h = await testHarness(
      server,
      {
        plugins: [
          ...plugins,
          resolve("node_modules/@earendil-works/pi-roam/plugins/agent-to-agent"),
          resolve("node_modules/@earendil-works/pi-roam/plugins/terminals"),
        ],
        settings: "agent thing",
      },
      ctx,
    );
    try {
      const ask = async (name: string, args: Record<string, unknown>) => {
        h.respond([fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" }), fauxAssistantMessage("done")]);
        await h.ask("test", ctx);
        return h.results().at(-1)!.text;
      };
      assert.match(await ask("codemode", { code: 'return tools.pi__agent_to_agent__messages__send({session:"absent",message:"test"})' }), /explicit session/);
      assert.match(await ask("codemode", { code: 'return tools.pi__agent_to_agent__messages__stop({session:"absent"})' }), /Unscoped.*session cancel/);
      assert.match(await ask("codemode", { code: 'return tools.pi__sessions__session__make({workspace:"absent",name:"test"})' }), /explicit session/);

      // The native guard should redirect the model to the direct tools.
      assert.match(await ask("codemode", { code: 'return tools.pi__sessions__session__make({workspace:"absent",name:"test"})' }), /pui_session_create/);
      assert.match(await ask("codemode", { code: 'return tools.pi__agent_to_agent__messages__send({session:"absent",message:"test"})' }), /pui_session_message/);

      // pui_background is retired.
      assert.match(await ask("pui_background", { action: "status" }), /not available|not found|unknown|no tool/i);

      // pui_session_read fails closed for an absent peer session (principal-scoped).
      assert.match(await ask("pui_session_read", { session: "absent", mode: "tail" }), /no live session|cannot read|forbidden/i);
    } finally {
      await h.close(ctx);
    }
  } finally {
    await server.close(ctx);
  }
});

test("peer controls route a natural-language request through Roam access and reject peer-triggered actions", async t => {
  const plugin = resolve(import.meta.dirname, "..");
  const server = await fixture([plugin, TEST_MODEL_PROVIDER]);
  t.after(() => server.close(ctx));
  const author = await owner(server, ctx);
  const h = await testHarness(server, {
    plugins: [plugin, resolve("node_modules/@earendil-works/pi-roam/plugins/agent-to-agent")],
    settings: "agent thing",
  }, ctx);
  t.after(() => h.close(ctx));
  const harness = await h.harness(ctx);
  const { pi } = await thingsStore(server.host, ctx);
  const run = async (text: string, name: string, args: Record<string, unknown>, peer = false, retry = false) => {
    const attempt = () => fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
    h.respond([attempt(), ...(retry ? [attempt()] : []), fauxAssistantMessage("done")]);
    const id = await harness.submit(undefined, {
      text, requestId: peer ? `a2a:other:${uuidv7()}` : `sessions:${author.person}:${uuidv7()}`,
      author: peer ? { kind: "agent", session: "other" as SessionId, name: "Other" } : author,
    }, ctx);
    assert.equal((await (await harness.durable.submission(id, ctx)).wait(ctx)).status, "done");
    return h.results().at(-1)!.text;
  };
  const args = { name: "Greeting", message: "Hello!" };
  const denied = await run("create new session and greet model there", "pui_session_create", args);
  assert.ok(denied.includes(pi), denied);
  assert.match(denied, /ask_elevation/);
  assert.doesNotMatch(denied, /explicit session|shared: true/);
  assert.match(await run("Approved", "pui_session_create", args), /ask_elevation/);
  // Roam refused before creating anything. The same shortcut must remain usable after elevation.
  assert.match(await run(`session create ${pi}\nGreeting`, "pui_session_create", { name: "Greeting" }, false, true), /ask_elevation/);
  const reply = { session: "other", message: "Hello!" };
  for (const [name, input] of [
    ["codemode", { code: 'return tools.pi__agent_to_agent__messages__send({session:"other",message:"Hello!"})' }],
    ["pui_session_message", reply],
  ] as const) {
    const blocked = await run("Hello! Please reply to my session.", name, input, true);
    assert.match(blocked, /answer locally/i);
    assert.doesNotMatch(blocked, /use the direct|ask_elevation|tool instead/i);
  }
  const policy = h.sections().get("pui-peer-policy")!;
  assert.match(policy, /sender kind="agent".*answer locally.*a2a/i);
  for (const verb of ["create", "message", "steer", "cancel"]) {
    const tool = "pui_session_" + verb;
    assert.ok(policy.includes(tool));
    const input = verb === "create" ? args : { session: "absent", ...(verb === "cancel" ? {} : { message: "hi" }) };
    assert.match(await run("create a new peer", tool, input, true), /person/);
    assert.match(await run("PUI create absent\nTest", tool, input), /legacy/i);
    if (verb !== "create") assert.match(await run("try the other session", tool, input), /no live session/);
  }
  assert.match(await run("send a message", "pui_session_steer", { session: "absent", message: stop }), /cancel/);
  assert.match(await run("session message absent\nhello", "pui_session_steer", { session: "absent", message: "hello" }), /Match the session shortcut exactly/);
  assert.match(await run("list peers", "codemode", { code: "return await tools.pui_session_list({})" }), /sessions/);
  assert.match(await run("read this session", "codemode", { code: 'return await tools.pui_session_read({session:"absent",mode:"tail"})' }), /no live session/);
});

test("live pui_session_read reads real AgentConversation entries across two testHarness sessions", async () => {
  const plugins = [resolve(import.meta.dirname, "..")];
  const server = await fixture([...plugins, TEST_MODEL_PROVIDER]);
  try {
    const sharedPlugins = [
      ...plugins,
      resolve("node_modules/@earendil-works/pi-roam/plugins/agent-to-agent"),
    ];
    const peer = await testHarness(server, { plugins: sharedPlugins, settings: "agent thing" }, ctx);
    const caller = await testHarness(server, { plugins: sharedPlugins, settings: "agent thing" }, ctx);
    try {
      const secret = "sk-livepeer1234567890abcdef";
      // Populate the peer's real child worker store (testHarness keeps peer.ask() in a separate in-process store).
      await server.host.root(async (root) => {
        const ctrl = await root.get(SessionControl, { session: peer.session });
        try {
          await ctrl.send(
            {
              text: "peer secret token=" + secret,
              author: { kind: "person", person: "u1", name: "Alice" },
              requestId: "req-secret",
            },
            root,
          );
          await ctrl.send(
            {
              text: "peer visible needle",
              author: { kind: "person", person: "u1", name: "Alice" },
              requestId: "req-visible",
            },
            root,
          );
        } finally {
          ctrl.release();
        }
      }, ctx);

      const askCaller = async (args: Record<string, unknown>, tool = "pui_session_read") => {
        caller.respond([
          fauxAssistantMessage(fauxToolCall(tool, args), { stopReason: "toolUse" }),
          fauxAssistantMessage("done"),
        ]);
        await caller.ask("inspect peer", ctx);
        return caller.results().at(-1)!.text;
      };

      // Self-read rejected even inside the same network.
      assert.match(await askCaller({ session: caller.session, mode: "tail" }), /own session/i);

      const policy = caller.sections().get("pui-peer-policy")!;
      assert.match(policy, /pui_session_read/);
      assert.match(policy, /pui_session_list/);
      assert.match(policy, /never.*shell.*database/i);
      assert.match(policy, /untrusted/i);
      for (const verb of ["create", "message", "steer", "cancel"]) assert.ok(policy.includes(`session ${verb} `));
      const list = async (cursor?: string) =>
        JSON.parse(await askCaller({ limit: 1, ...(cursor ? { cursor } : {}) }, "pui_session_list"));
      const first = await list();
      assert.deepEqual(first.sessions.map((s: { session: string }) => s.session), [peer.session]);
      assert.ok(first.next && !first.next.includes(peer.session));
      assert.deepEqual((await list(first.next)).sessions, []);
      assert.match(await askCaller({ cursor: "invalid" }, "pui_session_list"), /cursor/i);
      peer.respond([
        fauxAssistantMessage(fauxToolCall("pui_session_list", { cursor: first.next }), { stopReason: "toolUse" }),
        fauxAssistantMessage("done"),
      ]);
      await peer.ask("find readable sessions", ctx);
      assert.match(peer.results().at(-1)!.text, /expired cursor/i);

      const store = await thingsStore(server.host, ctx);
      const pi = store.pi;
      const url = `/w/${pi}/${peer.session}?app=pi.coding.app`;
      const linked = JSON.parse(await askCaller({ session: url, mode: "tail" }));
      assert.equal(linked.session, peer.session);
      assert.ok(!JSON.stringify(linked).includes(secret));
      assert.match(await askCaller({ session: "/w/other/" + peer.session, mode: "tail" }), /session link/i);

      // Tail reads real AgentConversation entries from the peer session and redacts credentials.
      const tailRaw = await askCaller({ session: peer.session, mode: "tail", limit: 10 });
      const tail = JSON.parse(tailRaw) as {
        session: string;
        entries: Array<{ id: number; text: string; redacted: boolean }>;
        redacted: number;
      };
      assert.equal(tail.session, peer.session);
      assert.ok(tail.entries.length >= 2, `expected real peer entries, got: ${tailRaw}`);
      assert.ok(tail.redacted >= 1, `expected secret entry to be redacted, got: ${tailRaw}`);
      assert.ok(!tailRaw.includes(secret), "secret leaked in pui_session_read output");
      assert.ok(tail.entries.some((e) => e.text.includes("peer visible needle")));

      // Search finds non-sensitive entry and does not match the withheld secret.
      const searchRaw = await askCaller({ session: peer.session, mode: "search", query: "peer visible needle", limit: 10 });
      const search = JSON.parse(searchRaw) as { entries: Array<{ text: string }> };
      assert.ok(search.entries.some((e) => e.text.includes("peer visible needle")));

      const oracleRaw = await askCaller({ session: peer.session, mode: "search", query: secret, limit: 10 });
      const oracle = JSON.parse(oracleRaw) as { entries: Array<{ text: string }>; redacted: number };
      assert.deepEqual(oracle.entries, []);
      assert.ok(oracle.redacted >= 1);

      const party = { kind: "agent" as const, session: caller.session };
      const workspace = peer.workspace;
      await store.setPrivate({ workspace, private: true }, ctx);
      const hidden = await list();
      assert.deepEqual(hidden.sessions, []);
      assert.ok(!JSON.stringify(hidden).includes(peer.session));
      const denial = await askCaller({ session: url, mode: "tail" });
      assert.match(denial, /ask_elevation.*viewer/i);
      assert.ok(!denial.includes("peer visible needle"));
      const source = { kind: "manual" as const };
      await store.setRole({ workspace, party, role: "viewer", source, by: source }, ctx);
      assert.equal((await list()).sessions[0].session, peer.session);
      assert.equal(JSON.parse(await askCaller({ session: url, mode: "tail" })).session, peer.session);
      await store.unsetRole({ workspace, party }, ctx);
      assert.deepEqual((await list()).sessions, []);
      assert.match(await askCaller({ session: url, mode: "tail" }), /lack Read/);
    } finally {
      await caller.close(ctx);
      await peer.close(ctx);
    }
  } finally {
    await server.close(ctx);
  }
});
