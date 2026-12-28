import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
async function fixture(plugins: string[]) {
  if (process.platform !== "win32") return testServer({ plugins }, context);
  // The Roam fixture links plugin directories. Junctions work without Developer Mode.
  const link = fs.symlink;
  try {
    fs.symlink = (target, path, type) => link(target, path, type === "dir" ? "junction" : type);
    syncBuiltinESMExports();
    return await testServer({ plugins }, context);
  } finally {
    fs.symlink = link;
    syncBuiltinESMExports();
  }
}
import assert from "node:assert/strict";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall, UsageDoc } from "@earendil-works/pi-roam/v1/worker";
import { recover,historyNote } from "../recall.ts"
import { effectiveInput,extractMarkedTitle } from "../title.ts"
import { tmpdir } from "node:os";
import { join } from "node:path";
import { candidates, loadTitleConfig, selectors } from "../worker.ts"

test("title ranking and marker cleanup",()=>{
  const model=id=>({provider:"test",id,name:id})
  assert.deepEqual(candidates(["test/b","test/b","test/c"],[model("b")],model("a")).map(m=>m.id),["b","a"])
  assert.equal(effectiveInput("Check\n```\nlog\n```"),"Check")
  assert.equal(extractMarkedTitle("discard <pui-session-title>Fix issue.</pui-session-title>"),"Fix issue")
  assert.equal(extractMarkedTitle("missing"),undefined)
})

test("unavailable qualified title models skip lookalike accounts and fall back to the active model",()=>{
  const active = {provider:"local",id:"model-b",name:"Active"}
  const available = [
    {provider:"personal-work",id:"model-a",name:"Personal"},
    {provider:"edge",id:"other/model-b",name:"Edge"}
  ]
  assert.deepEqual(candidates(["work/model-a","other/model-b"],available,active),[active])
  assert.deepEqual(candidates(["edge/other/model-b"],available,active),[available[1],active])
})

test("omitted human text, branch scope and carry-over",async()=>{
  const budget={marker:0,bytes:0,attempts:0}
  const marker={id:3,head:2}
  const input=(id,text)=>({id,kind:"pi.harness.input",data:{author:{kind:"person"}},model:[{role:"user",content:[fauxText("sender"),fauxText(text)]}]})
  const entries=[input(1,"hey 🌎")]
  const tx={doc:()=>budget,latestHeadMarker:()=>marker,scanEntries:({conversationId,maxEntryId})=>{
    assert.equal(conversationId,1)
    return {items:entries.filter(e=>!maxEntryId||e.id<=maxEntryId)}
  }}
  assert.match(await historyNote(tx,1),/hey 🌎/)
  assert.match(await recover(tx,1,{mode:"search",query:"HEY"}),/hey 🌎/)
  marker.id++
  for (let i=0;i<2;i++) assert.match(await recover(tx,1,{mode:"user_messages"}),/hey 🌎/)
  assert.match(await recover(tx,1,{mode:"user_messages"}),/exhausted/)
  entries.unshift(input(5,"🌎".repeat(4000)))
  assert.equal(await historyNote(tx,1),undefined)
  marker.id=7; marker.head=6
  assert.match(await historyNote(tx,1),/Long message/)
  for(let i=0;i<3;i++){
    const result=await recover(tx,1,{mode:"user_messages"})
    assert.ok(Buffer.byteLength(result)<=6000)
    assert.doesNotMatch(result,/�/)
  }
  assert.ok(budget.bytes<=12000)
})

async function namingHarness(t) {
  const dir = await fs.mkdtemp(join(tmpdir(), "pui-title-"))
  const previous = process.env.PUI_ROAM_CONFIG_DIR
  process.env.PUI_ROAM_CONFIG_DIR = dir
  t.after(async () => {
    if (previous === undefined) delete process.env.PUI_ROAM_CONFIG_DIR
    else process.env.PUI_ROAM_CONFIG_DIR = previous
    await fs.rmdir(dir)
  })
  const plugins = [fileURLToPath(new URL("../", import.meta.url))]
  const server = await fixture([...plugins, TEST_MODEL_PROVIDER])
  let h
  t.after(async () => { try { await h?.close(context) } finally { await server.close(context) } })
  h = await testHarness(server, {plugins}, context)
  const open = await h.harness(context)
  return {h, open}
}

test("automatic naming uses its own provider session and finishes before the first response starts", async t => {
  const {h, open} = await namingHarness(t)
  const routing = []
  const requests = []
  const names = []
  h.respond([
    (request, options) => {
      requests.push(String(request.messages[0]?.content).includes("<pui-session-title>"))
      routing.push(options?.sessionId)
      return fauxAssistantMessage("<pui-session-title>Routing Test Session</pui-session-title>")
    },
    (request, options) => {
      requests.push(String(request.messages[0]?.content).includes("<pui-session-title>"))
      routing.push(options?.sessionId)
      names.push(open.objects.here.info.value.name)
      return fauxAssistantMessage("done")
    },
  ])
  // The fixture starts with a fixed name. Match it to the first input as Roam would.
  const result = await h.ask("Agent", context)
  assert.equal(result.status, "done")
  assert.deepEqual(requests, [true, false])
  assert.deepEqual(names, ["Routing Test Session"])
  assert.equal(open.objects.here.info.value.name, "Routing Test Session")
  assert.equal(routing.length, 2)
  assert.ok(routing[0] && routing[1])
  assert.notEqual(routing[0], routing[1])
})

test("a failed title attempt lets the first response proceed and is never repeated", async t => {
  const {h, open} = await namingHarness(t)
  const calls = []
  h.respond(["invalid title", "first", "second"].map(answer => request => {
    calls.push(String(request.messages[0]?.content).includes("<pui-session-title>"))
    return fauxAssistantMessage(answer)
  }))
  assert.equal((await h.ask("Agent", context)).status, "done")
  assert.equal((await h.ask("More", context)).status, "done")
  assert.deepEqual(calls, [true, false, false])
  assert.equal(open.objects.here.info.value.name, "Agent")
})

test("a timed-out title cannot delay the response or rename later, but its usage counts", async t => {
  const {h, open} = await namingHarness(t)
  const deadline = new AbortController()
  const timeout = AbortSignal.timeout
  t.mock.method(AbortSignal, "timeout", ms => ms === 10_000 ? deadline.signal : timeout(ms))
  const release = Promise.withResolvers<void>()
  h.respond([
    async () => {
      deadline.abort()
      await release.promise
      return fauxAssistantMessage("<pui-session-title>Late Title</pui-session-title>")
    },
    fauxAssistantMessage("done"),
  ])
  const root = await open.durable.root(context)
  const output = async () => {
    const usage = await open.durable.snapshot(UsageDoc, root.id, context)
    return Object.values(usage.models).reduce((sum, model) => sum + model.output, 0)
  }
  assert.equal((await h.ask("Agent", context)).status, "done")
  const before = await output()
  release.resolve()
  await t.waitFor(async () => assert.ok(await output() > before), {timeout: 2000})
  assert.equal(open.objects.here.info.value.name, "Agent")
})

test("real Roam registers Ask and recall",async t=>{
  const plugins=["../","../../jalco-ask/"].map(p=>fileURLToPath(new URL(p,import.meta.url)))
  const server=await fixture([...plugins,TEST_MODEL_PROVIDER])
  let h
  t.after(async()=>{try{await h?.close(context)}finally{await server.close(context)}})
  h=await testHarness(server,{plugins},context)
  h.respond([
    fauxAssistantMessage(fauxToolCall("session_recall",{mode:"user_messages"}),{stopReason:"toolUse"}),
    fauxAssistantMessage(fauxToolCall("codemode",{code:'return api("jalco__ask__tools")'}),{stopReason:"toolUse"}),
    fauxAssistantMessage([fauxText("done")])
  ])
  assert.equal((await h.ask("hello",context)).status,"done")
  assert.match(h.results()[0].text,/No compacted history/)
  assert.match(h.results()[1].text,/questions/)
})
import {firstMessageName} from "../title.ts"
test("image-only input preserves the title attempt",()=>{
  const input=part=>({kind:"pi.harness.input",data:{author:{kind:"person"}},model:[{role:"user",content:[fauxText("sender"),part]}]})
  const image=input({type:"image"})
  assert.equal(firstMessageName([image]),"")
  assert.equal(firstMessageName([image,input(fauxText("fix issue"))]),"fix issue")
})
test("ignore nested title markers and keep valid siblings",()=>{
  const nested="<pui-session-title><pui-session-title>inner</pui-session-title></pui-session-title>"
  assert.equal(extractMarkedTitle(nested),undefined)
  assert.equal(extractMarkedTitle("<pui-session-title>Valid</pui-session-title>"+nested),"Valid")
})
test("low remaining context blocks recall",async()=>{
  const budget={marker:4,attempts:0,bytes:0}
  const tx={latestHeadMarker:()=>({id:4,head:2}),doc:()=>budget,scanEntries:()=>({items:[{id:5,model:[{role:"assistant",usage:{totalTokens:30000}}]}]})}
  assert.equal(await recover(tx,1,{mode:"user_messages"},32000),"Insufficient context for recall.")
  assert.equal(budget.attempts,0)
})
test("invalid search query length does not consume recall budget",async()=>{
  const budget={marker:4,attempts:0,bytes:0}
  const tx={latestHeadMarker:()=>({id:4,head:2}),doc:()=>budget,scanEntries:()=>({items:[]})}
  assert.equal(await recover(tx,1,{mode:"search",query:"a"}),"Use 2–128 characters.")
  assert.equal(await recover(tx,1,{mode:"search",query:"x".repeat(129)}),"Use 2–128 characters.")
  assert.equal(budget.attempts,0)
})
import { insertHistoryNote, parseTitleConfig } from "../worker.ts"
import { personText } from "../title.ts"
import { sensitive } from "../recall.ts"
test("personText joins all text parts returned by saidParts",()=>{
  const entry = {
    kind: "pi.harness.input",
    data: { author: { kind: "person" } },
    model: [{ role: "user", content: [fauxText("sender"), fauxText("first"), { type: "image" }, fauxText("second")] }],
  }
  assert.equal(personText(entry), "first\nsecond")
  assert.equal(firstMessageName([entry]), "first second")
  const single = {
    kind: "pi.harness.input",
    data: { author: { kind: "person" } },
    model: [{ role: "user", content: [fauxText("sender"), fauxText("only")] }],
  }
  assert.equal(personText(single), "only")
})

test("insertHistoryNote places note after leading system messages",()=>{
  const sys1 = { role: "system", content: "s1" }
  const sys2 = { role: "system", content: "s2" }
  const user = { role: "user", content: "hello" }
  const laterSys = { role: "system", content: "later" }
  assert.deepEqual(insertHistoryNote([sys1, user, laterSys], "note", 10), [
    sys1,
    { role: "user", content: "note", timestamp: 10 },
    user,
    laterSys,
  ])
  assert.deepEqual(insertHistoryNote([sys1, sys2, user], "note", 20), [
    sys1,
    sys2,
    { role: "user", content: "note", timestamp: 20 },
    user,
  ])
  assert.deepEqual(insertHistoryNote([user], "note", 30), [
    { role: "user", content: "note", timestamp: 30 },
    user,
  ])
})

test("sensitive redacts recognizable credentials in historyNote and recall",async()=>{
  const samples = [
    "-----BEGIN RSA PRIVATE KEY-----\nabc",
    "Authorization: Bearer tok_123456",
    "password=secretvalue",
    "api_key: myvalue",
    "sk-1234567890abcdef",
    "ghp_1234567890abcdef",
    "github_pat_1234567890abcdef",
    "AKIA1234567890ABCDEF",
  ]
  for (const sample of samples) assert.equal(sensitive(sample), true, sample)
  assert.equal(sensitive("max_token: 1024 and min-token=64"), false)
  assert.equal(sensitive("normal discussion about tokens"), false)

  const budget = { marker: 0, attempts: 0, bytes: 0 }
  const marker = { id: 10, head: 9 }
  const entries = [
    { id: 8, kind: "pi.harness.input", data: { author: { kind: "person" } }, model: [{ role: "user", content: [fauxText("s"), fauxText("needle password=supersecret")] }] },
    { id: 7, kind: "pi.harness.toolResult", model: [{ role: "toolResult", toolName: "bash", content: [fauxText("needle Bearer topsecret")] }] },
    { id: 6, kind: "pi.harness.assistant", model: [{ role: "assistant", content: [fauxText("needle sk-1234567890abcdef")] }] },
    { id: 5, kind: "pi.harness.input", data: { author: { kind: "person" } }, model: [{ role: "user", content: [fauxText("s"), fauxText("needle safe context")] }] },
  ]
  const tx = {
    doc: () => budget,
    latestHeadMarker: () => marker,
    scanEntries: ({ maxEntryId }) => ({ items: entries.filter(e => !maxEntryId || e.id <= maxEntryId) }),
  }
  const note = await historyNote(tx, 1)
  assert.match(note, /withheld for privacy/i)
  assert.doesNotMatch(note, /supersecret/)

  const latest = await recover(tx, 1, { mode: "user_messages", limit: 1 })
  assert.match(latest, /withheld for privacy/i)
  assert.doesNotMatch(latest, /supersecret/)

  const searched = await recover(tx, 1, { mode: "search", query: "needle" })
  assert.match(searched, /safe context/)
  assert.doesNotMatch(searched, /supersecret|topsecret|sk-1234567890abcdef/)
})

test("recover searches bounded toolResult entries for allowed tools only",async()=>{
  const budget = { marker: 10, attempts: 0, bytes: 0 }
  const marker = { id: 10, head: 9 }
  const allowedTools = ["bash", "read", "grep", "find", "ls", "pui_files__ls", "pui_files__grep", "pui_files__find"]
  for (const toolName of allowedTools) {
    budget.attempts = 0
    budget.bytes = 0
    const entries = [
      { id: 1, model: [{ role: "toolResult", toolName, content: [fauxText("prefix " + "x".repeat(8000) + " TARGET_TOKEN " + "y".repeat(8000))] }] },
    ]
    const tx = {
      doc: () => budget,
      latestHeadMarker: () => marker,
      scanEntries: ({ maxEntryId }) => ({ items: entries.filter(e => !maxEntryId || e.id <= maxEntryId) }),
    }
    const result = await recover(tx, 1, { mode: "search", query: "TARGET_TOKEN" })
    assert.match(result, /toolResult/, toolName)
    assert.match(result, /TARGET_TOKEN/, toolName)
    assert.ok(Buffer.byteLength(result) <= 6000, toolName)
    assert.ok(budget.bytes <= 12000, toolName)
  }

  for (const toolName of ["custom_tool", "pui_files__", "web_search"]) {
    budget.attempts = 0
    budget.bytes = 0
    const entries = [
      { id: 1, model: [{ role: "toolResult", toolName, content: [fauxText("TARGET_TOKEN")] }] },
    ]
    const tx = {
      doc: () => budget,
      latestHeadMarker: () => marker,
      scanEntries: ({ maxEntryId }) => ({ items: entries.filter(e => !maxEntryId || e.id <= maxEntryId) }),
    }
    const result = await recover(tx, 1, { mode: "search", query: "TARGET_TOKEN" })
    assert.match(result, /No matches/, toolName)
  }
})

test("parseTitleConfig validates enabled flag and rejects invalid shapes, empty/untrimmed selectors, case-duplicates, and >4 entries",()=>{
  assert.deepEqual(parseTitleConfig({ schemaVersion: 1, models: [] }), { enabled: true, models: [] })
  assert.deepEqual(parseTitleConfig({ schemaVersion: 1, enabled: false }), { enabled: false, models: [] })
  assert.deepEqual(parseTitleConfig({ schemaVersion: 1, enabled: false, models: ["a/1"] }), { enabled: false, models: ["a/1"] })
  assert.deepEqual(parseTitleConfig({ schemaVersion: 1, enabled: true, models: ["a/1", "b/2", "c/3", "d/4"] }), { enabled: true, models: ["a/1", "b/2", "c/3", "d/4"] })
  const nullProto = Object.assign(Object.create(null), { schemaVersion: 1, models: ["a/1"] })
  assert.deepEqual(parseTitleConfig(nullProto), { enabled: true, models: ["a/1"] })

  const invalid = [
    null,
    undefined,
    "str",
    42,
    [],
    new Date(),
    Object.create({ schemaVersion: 1, models: [] }),
    { schemaVersion: 2, models: [] },
    { schemaVersion: 1 },
    { schemaVersion: 1, enabled: true },
    { schemaVersion: 1, enabled: "false", models: [] },
    { schemaVersion: 1, enabled: false, models: "a/1" },
    { schemaVersion: 1, models: "a/1" },
    { schemaVersion: 1, models: [""] },
    { schemaVersion: 1, models: ["  "] },
    { schemaVersion: 1, models: [" a/1"] },
    { schemaVersion: 1, models: ["a/1 "] },
    { schemaVersion: 1, models: [123] },
    { schemaVersion: 1, models: ["Provider/Model", "provider/model"] },
    { schemaVersion: 1, models: ["a/1", "b/2", "c/3", "d/4", "e/5"] },
  ]
  for (const value of invalid) assert.equal(parseTitleConfig(value), undefined, JSON.stringify(value))
})

test("session-titles.json uses explicit, environment, then managed config directories", async t => {
  const root = await fs.mkdtemp(join(tmpdir(), "pui-session-"));
  const previous = process.env.PUI_ROAM_CONFIG_DIR;
  t.after(async () => {
    if (previous === undefined) delete process.env.PUI_ROAM_CONFIG_DIR;
    else process.env.PUI_ROAM_CONFIG_DIR = previous;
    await fs.rm(root, { recursive: true, force: true });
  });
  delete process.env.PUI_ROAM_CONFIG_DIR;
  const dir = join(root, "config");
  const file = (path: string) => join(root, "plugins", "pui-session", path);
  const load = async (dir?: string) => await selectors(dir, file);
  await fs.mkdir(dir);
  assert.deepEqual(await load(), []);
  assert.deepEqual(await loadTitleConfig(undefined, file), { enabled: true, models: [] });
  const path = join(dir, "session-titles.json");
  await fs.writeFile(path, JSON.stringify({ schemaVersion: 1, models: ["test/a"] }));
  assert.deepEqual(await load(), ["test/a"]);
  await fs.writeFile(path, JSON.stringify({ schemaVersion: 1, enabled: false }));
  assert.deepEqual(await loadTitleConfig(undefined, file), { enabled: false, models: [] });
  await fs.writeFile(path, JSON.stringify({ schemaVersion: 1, models: ["test/a"] }));
  process.env.PUI_ROAM_CONFIG_DIR = root;
  assert.deepEqual(await load(), []);
  assert.deepEqual(await load(dir), ["test/a"]);
  process.env.PUI_ROAM_CONFIG_DIR = "";
  await fs.writeFile(path, "{");
  const warn = t.mock.method(console, "warn", () => {});
  assert.deepEqual(await load(), []);
  assert.equal(warn.mock.callCount(), 1);
});
