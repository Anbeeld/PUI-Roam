import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";

import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { testHarness, testServer, TEST_MODEL_PROVIDER, subagentFixture } from "../../../tests/subagent-fixture.js";
import { fauxAssistantMessage, fauxToolCall, NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";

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
import { Admission, childPrompt, defaults, mapped, PARENT_INSTRUCTIONS, ROLE_PROMPTS, tools } from "../routing.ts";
import { formatProfilesSection, loadCustomProfiles, parseProfileMarkdown, resolveProfile } from "../profiles.ts";

test("Explorer and Worker share local tools and receive only their requested grants", () => {
  const shared = ["read", "pui_files", "bash", "load_skill"];
  assert.deepEqual(tools("Explorer",null),[...shared, "pui_web"]);
  assert.deepEqual(tools("Worker",null),[...shared, "edit", "write"]);
  const requested = ["bash", "load_skill", "pui_web", "pui_browser", "write"];
  assert.deepEqual(tools("eXplorer",requested),["bash","load_skill","pui_web"]);
  assert.deepEqual(tools("woRker",requested),["bash","load_skill","write"]);
  assert.deepEqual(tools("explorer",[]),[]);
  for (const key of ["", " ", "Explorer-1", "Worker:old", "Explore-old","Research-old","Plan","general","Explorerish"]) {
    assert.throws(()=>tools(key,null),/profile/i);
    assert.throws(()=>childPrompt(key),/profile/i);
  }
});

test("inherit the parent model unless a user mapping applies", () => {
  const parent = {id:"gpt-6-astra",provider:"b"};
  const models = ["a","b"].flatMap(provider => ["6.9","6.10","latest"].map(version => ({provider,id:"gpt-"+version+"-luna"})));
  const custom = {"gpt-*-astra":"gpt-*-luna"};
  assert.deepEqual(defaults,{});
  assert.equal(mapped(parent,models as any,defaults),undefined);
  assert.deepEqual(mapped(parent,models as any,custom),models[4]);
  assert.equal(mapped(parent,[],custom),undefined);
  assert.throws(()=>mapped(parent,[],{"gpt-*-astra":"x","b/gpt-*-astra":"y"}),/Conflicting/);
});

test("qualified mapping keys and targets require the selected account", () => {
  const parent = {provider:"local",id:"a",name:"Parent"};
  const child = {provider:"personal-work",id:"model-a",name:"Child"};
  const models = [parent,child] as any;
  assert.equal(mapped(parent,models,{"local/a":"work/model-a"}),undefined);
  assert.equal(mapped(child,models,{"work/model-a":"local/a"}),undefined);
  assert.equal(mapped(parent,models,{"local/a":"personal-work/model-a"}),child);
});

import { config, guardSubagentCall, parseConfig, reconcileModelMappings } from "../worker.ts";
import { outcome, receipts, projection } from "../ledger.ts";
test("only a later completed parent response reconciles each collected version", async () => {
  async function* rows(...messages:unknown[]) {
    for (const message of messages) yield {model:[message]} as any;
  }
  const assistant = fauxAssistantMessage("done");
  const inFlight = fauxAssistantMessage(fauxToolCall("read", { path: "a.ts" }), { stopReason: "toolUse" });
  const collect = {role:"toolResult",toolName:"pui_collect",details:{id:"1",version:-7}};
  const pending = (await receipts(rows(collect,assistant))).get("1");
  assert.equal(projection("failed",-7,pending).parent,"pending");
  const stillPending = (await receipts(rows(inFlight,collect,assistant))).get("1");
  assert.equal(projection("failed",-7,stillPending).parent,"pending");
  const replay = (await receipts(rows(collect,assistant,collect))).get("1");
  assert.equal(projection("failed",-7,replay).parent,"reconciled");
  assert.equal(projection("failed",-8,replay).collected,false);
  assert.match(projection("stopped",-7,replay).next,/Retry/);
  assert.match(projection("question",-7,replay).next,/answer/);
});
test("structured reply outcomes survive closing or empty assistant entries and unwrap details.reply", async () => {
  async function* withReply(prefix: unknown[], reply: unknown) {
    let id = 10;
    for (const msg of prefix) yield { id: id--, model: [msg] } as any;
    yield { id: id--, model: [{ role: "toolResult", toolName: "reply", isError: false, details: { reply }, content: [{ type: "text", text: "Replied." }] }] } as any;
    yield { id: id--, model: [{ role: "user", content: "go" }] } as any;
  }
  const direct = await outcome(withReply([], { answer: 42 }));
  assert.equal(direct.status, "answered");
  assert.equal(direct.text, '{"answer":42}');

  const afterEmpty = await outcome(withReply([fauxAssistantMessage("")], { ok: true }));
  assert.equal(afterEmpty.status, "answered");
  assert.equal(afterEmpty.text, '{"ok":true}');

  const afterClosing = await outcome(withReply([fauxAssistantMessage("Done.")], { count: 0 }));
  assert.equal(afterClosing.status, "answered");
  assert.equal(afterClosing.text, '{"count":0}');

  const falsyReply = await outcome(withReply([], false));
  assert.equal(falsyReply.status, "answered");
  assert.equal(falsyReply.text, "false");
});
test("parseConfig validates plain modelMappings object and optional maxQueued", () => {
  const empty = parseConfig({ schemaVersion: 1, modelMappings: {} });
  assert.equal(empty.maxQueued, 512);
  assert.deepEqual(empty.modelMappings, {});

  const custom = parseConfig({ schemaVersion: 1, modelMappings: { a: "b" }, maxQueued: 64 });
  assert.equal(custom.maxQueued, 64);
  assert.deepEqual(custom.modelMappings, { a: "b" });

  // Untouched legacy Astra/Sol/Terra defaults recorded in _pui.defaultMappings are retired;
  // user edits and custom entries survive.
  const retiredLegacy = parseConfig({
    schemaVersion: 1,
    modelMappings: {
      "gpt-*-astra": "gpt-*-luna",
      "gpt-*-sol": "my-sol-target",
      "gpt-*-terra": "gpt-*-luna",
      "custom-parent": "custom-child",
    },
    _pui: {
      defaultMappings: {
        "gpt-*-astra": "gpt-*-luna",
        "gpt-*-sol": "gpt-*-luna",
        "gpt-*-terra": "gpt-*-luna",
      },
    },
  });
  assert.deepEqual(retiredLegacy.modelMappings, {
    "gpt-*-sol": "my-sol-target",
    "custom-parent": "custom-child",
  });
  assert.deepEqual(parseConfig({ schemaVersion: 1, modelMappings: {}, _pui: { defaultMappings: { "gpt-*-astra": "gpt-*-luna" } } }).modelMappings, {});

  const previous = { "gpt-*-astra": "gpt-*-luna", "gpt-*-sol": "gpt-*-luna", "gpt-*-terra": "gpt-*-luna" };
  const legacy = { schemaVersion: 1, modelMappings: previous };
  assert.deepEqual(parseConfig(legacy).modelMappings, previous);
  assert.deepEqual(parseConfig({ ...legacy, _pui: { defaultMappings: previous } }).modelMappings, {});

  // Explicit null entries are omitted from resolved mappings.
  const nulled = parseConfig({
    schemaVersion: 1,
    modelMappings: { "gpt-*-astra": null, "custom-parent": "custom-child" },
  });
  assert.deepEqual(nulled.modelMappings, { "custom-parent": "custom-child" });

  // User deletion recorded in _pui.defaultMappings suppresses re-adding a shipped default.
  const deleted = reconcileModelMappings(
    {},
    { "gpt-*-astra": "gpt-*-luna" },
    { "gpt-*-astra": "gpt-*-luna", "gpt-*-sol": "gpt-*-luna" },
  );
  assert.deepEqual(deleted, { "gpt-*-sol": "gpt-*-luna" });

  // Override preserves user value and case-insensitive spelling.
  const overridden = reconcileModelMappings(
    { "GPT-*-Astra": "my-astra-target" },
    { "gpt-*-astra": "gpt-*-luna" },
    { "gpt-*-astra": "gpt-*-luna" },
  );
  assert.equal(overridden["GPT-*-Astra"], "my-astra-target");
  assert.equal(overridden["gpt-*-astra"], undefined);

  // Untouched retired default is removed; user-edited retired default is preserved.
  const retired = reconcileModelMappings(
    { "old-untouched": "old-target", "old-edited": "user-target" },
    { "old-untouched": "old-target", "old-edited": "old-target", "gpt-*-astra": "old-luna" },
    { "gpt-*-astra": "new-luna" },
  );
  assert.deepEqual(retired, { "old-edited": "user-target" });

  // Untouched current default updates to newly shipped target.
  const updated = reconcileModelMappings(
    { "gpt-*-astra": "old-luna" },
    { "gpt-*-astra": "old-luna" },
    { "gpt-*-astra": "new-luna" },
  );
  assert.deepEqual(updated, { "gpt-*-astra": "new-luna" });

  for (const bad of [
    null,
    { schemaVersion: 1, modelMappings: [] },
    { schemaVersion: 1, modelMappings: "gpt-*" },
    { schemaVersion: 1, modelMappings: null },
    { schemaVersion: 1, modelMappings: { a: "b", A: "c" } },
    { schemaVersion: 1, modelMappings: { "": "b" } },
    { schemaVersion: 1, modelMappings: { a: "" } },
    { schemaVersion: 1, modelMappings: { a: 123 } },
    { schemaVersion: 1, modelMappings: {}, _pui: null },
    { schemaVersion: 1, modelMappings: {}, _pui: { defaultMappings: [] } },
    { schemaVersion: 1, modelMappings: {}, _pui: { defaultMappings: { a: null } } },
    { schemaVersion: 1, modelMappings: {}, _pui: { defaultMappings: { a: "x", A: "y" } } },
    { schemaVersion: 1, modelMappings: {}, maxQueued: 0 },
    { schemaVersion: 1, modelMappings: {}, maxQueued: -5 },
    { schemaVersion: 1, modelMappings: {}, maxQueued: 1.5 },
    { schemaVersion: 1, modelMappings: {}, maxQueued: "10" },
    { schemaVersion: 1, modelMappings: {}, maxQueued: null },
  ]) {
    assert.throws(() => parseConfig(bad));
  }
});
test("blank, failed and stopped reports never claim completion", async () => {
  async function* history(text:string) {
    yield {id:7, model:[fauxAssistantMessage(text)]} as any;
    yield {id:6, model:[{role:"user",content:"resume"}]} as any;
    yield {id:5, model:[fauxAssistantMessage("stale")]} as any;
  }
  assert.equal((await outcome(history(" "))).status,"incomplete");
  async function* partial() {
    yield {id:8,model:[fauxAssistantMessage("")]} as any;
    yield* history("partial progress");
  }
  const unfinished = await outcome(partial());
  assert.equal(unfinished.status,"incomplete");
  assert.equal(unfinished.text,"partial progress");
  assert.equal((await outcome(history("QUESTION: which project?"))).status,"question");
  const failure = await outcome(history("partial"),{first:6,taskId:8,reason:"model_error"});
  assert.equal(failure.status,"failed");
  assert.equal(failure.text,"partial");
  const stopped = await outcome(history(""),{first:6,taskId:9,reason:"aborted"});
  assert.equal(stopped.status,"stopped");
  assert.equal(stopped.text,"");
});

test("FIFO capacity, overflow, cancellation and release", () => {
  const gate = new Admission();
  for (let i=0;i<640;i++) assert.equal(gate.enter(i, "agent"+i,0),i<128);
  assert.throws(()=>gate.enter(641,"extra",0),/full/);
  gate.finish(0);
  assert.equal(gate.enter(129,"agent129",0),false);
  assert.equal(gate.cancel("agent128"),true); assert.equal(gate.cancel("agent128"),false);
  assert.throws(()=>gate.enter(128,"agent128",0),/Cancelled/);
  assert.equal(gate.enter(129,"agent129",0),true);
});

test("Roam native nested spawn and persistent permissions", async t => {
  const plugins = [resolve(import.meta.dirname,".."), await subagentFixture(t)];
  plugins.push(resolve("plugins/pui-files"),resolve("plugins/pui-research"));
  const server = await fixture([...plugins, TEST_MODEL_PROVIDER]);
  try {
    const h = await testHarness(server, {plugins,settings:"agent thing"},ctx);
    try {
      const ask = async (code:string,child=false) => {
        h.respond([fauxAssistantMessage(fauxToolCall("codemode",{code:"console.log(await tools.pi__subagents__tools__"+code+")"}),{stopReason:"toolUse"}),
          ...(child ? [fauxAssistantMessage("evidence")] : []),fauxAssistantMessage("done")]);
        await h.ask("test",ctx);
        return h.results().at(-1)?.text ?? "no result";
      };
      for (const name of ["bogus", "Research-old", "Explore-old", "Explorer-old", "Worker-old"]) {
        assert.match(await ask(`spawn({name:"${name}",task:"test"})`),/profile: missing/);
      }
      for (const profile of ["", " ", "Explorer-suffix", "bad-profile"]) {
        assert.match(await ask(`spawn({name:"Explorer-invalid",profile:"${profile}",task:"test"})`),/profile/i);
      }
      assert.match(await ask('spawn({name:"Worker-one",profile:"eXpLoReR",task:"[model: faux-thinking]\\ntest",wait:true,tools:["bash","write","pui_files","pui_web","pui_browser"]})',true),/evidence/);
      const roster = await ask("list({})");
      assert.match(roster,/Worker-one/);
      assert.match(roster,/"profile":"explorer"/);
      assert.doesNotMatch(roster,/Explorer-invalid/);
      assert.match(h.sections().get("pui-delegation") ?? "",/faux-thinking/);
      const section = h.sections().get("pui-delegation") ?? "";
      assert.match(section,/"status":"answered"/);
      assert.match(section,/"collected":false/);
      const id = /"id":"(\d+)"/.exec(section)![1];
      h.respond([fauxAssistantMessage(fauxToolCall("pui_collect",{id}),{stopReason:"toolUse"}), fauxAssistantMessage("done")]);
      await h.ask("collect",ctx);
      assert.match(h.results().at(-1)!.text,/evidence/);
      assert.match(h.sections().get("pui-delegation") ?? "",/"parent":"pending"/);
      const grants = roster.split('"tools":[{')[0];
      assert.doesNotMatch(grants,/pi__sessions__session|bash|write|pui_browser|load_skill/);
      assert.match(grants,/pui_web/);
      assert.match(grants,/pui_files/);
      await h.restart(ctx);
      assert.match(await ask('update({name:"Worker-one",tools:null})'),/tools: unknown field/);
      assert.match(await ask('update({name:"Worker-one",location:null})'),/location: unknown field/);
      assert.match(await ask('update({name:"Worker-one",profile:"worker"})'),/profile: unknown field/);
      assert.match(await ask('update({name:"Worker-one",model:null})'),/"updated":true/);
      assert.match(h.sections().get("pui-delegation") ?? "",/"profile":"explorer"/);
      assert.match(h.sections().get("pui-delegation") ?? "",/"collected":true/);
      assert.match(h.sections().get("pui-delegation") ?? "",/"parent":"reconciled"/);
      assert.match(await ask('answer({name:"Worker-one"})'),/evidence/);
      assert.match(h.sections().get("pui-delegation") ?? "",/Worker-one/);
      assert.match(await ask('stop({name:"Worker-one"})'),/"stopped":true/);
      h.respond([fauxAssistantMessage(fauxToolCall("codemode",{code:'console.log(await tools.pi__subagents__tools__spawn({name:"Explorer-two",profile:"explorer",task:"inspect",wait:true}))'}),{stopReason:"toolUse"}),
        fauxAssistantMessage("QUESTION: Which workspace?"),fauxAssistantMessage("done")]);
      await h.ask("pending question",ctx);
      assert.match(h.results().at(-1)!.text,/Which workspace/);
      await h.restart(ctx);
      await ask("list({})");
      assert.match(h.sections().get("pui-delegation") ?? "",/"status":"question"/);
      h.respond([fauxAssistantMessage(fauxToolCall("codemode",{code:'console.log(await tools.pi__subagents__tools__spawn({name:"background-check",profile:"worker",task:"inspect"}))'}),{stopReason:"toolUse"}),
        fauxAssistantMessage("done"),fauxAssistantMessage("done"),fauxAssistantMessage("done")]);
      await h.ask("background",ctx);
      assert.match(h.results().at(-1)?.text ?? "",/background-check/);
      const root = await (await h.harness(ctx)).durable.root(ctx);
      const current = (await root.agent(ctx)).model!;
      const explicitModel = JSON.stringify({ provider: current.provider, model: current.modelId, thinking: "off" });
      h.respond([
        fauxAssistantMessage(fauxToolCall("codemode",{code:`console.log(await tools.pi__subagents__tools__spawn({name:"Worker-three",profile:"explorer",model:${explicitModel},task:"[model: faux-thinking]\\ncheck body",wait:true}))`}),{stopReason:"toolUse"}),
        ({messages}) => {
          const content = JSON.stringify(messages);
          assert.doesNotMatch(content, /\[model: faux-thinking\]/);
          assert.match(content, /check body/);
          // Child role prompt lives in the pui-delegation section, not duplicated into the user task message.
          const userMessages = messages.filter(m => m.role === "user");
          assert.ok(userMessages.length > 0);
          assert.doesNotMatch(JSON.stringify(userMessages), /Inspect local code/);
          const systemMessages = messages.filter(m => m.role === "system");
          const system = JSON.stringify(systemMessages);
          assert.match(system, /Worker-three/);
          assert.match(system, /explorer/);
          assert.match(system, /Inspect local code/);
          return fauxAssistantMessage("clean body");
        },
        fauxAssistantMessage("done"),
      ]);
      await h.ask("strip override with explicit model",ctx);
      assert.match(h.results().at(-1)?.text ?? "",/clean body/);
      assert.match(await ask(`spawn({name:"Explorer-bad",profile:"explorer",model:${explicitModel},task:"[model: broken"})`),/Invalid override/);
    } finally { await h.close(ctx); }
  } finally { await server.close(ctx); }
});

test("PARENT_INSTRUCTIONS and role prompts carry full PUI routing rules adapted to Roam", () => {
  // Parent routing rules: negative parallelism gate, decision ownership ban, reserved main work, Roam tools.
  assert.match(PARENT_INSTRUCTIONS, /substantial disjoint main work or at least two independent concurrent children/);
  assert.match(PARENT_INSTRUCTIONS, /Complexity, tools, context, locality, or fit never qualify/);
  assert.match(PARENT_INSTRUCTIONS, /Main owns critical path, architecture, planning/);
  assert.match(PARENT_INSTRUCTIONS, /Never delegate decisions/);
  assert.match(PARENT_INSTRUCTIONS, /do reserved main work before waiting/);
  assert.match(PARENT_INSTRUCTIONS, /pui_collect\(\{id\}\)/);
  assert.match(PARENT_INSTRUCTIONS, /pi__subagents__tools__list/);
  assert.match(PARENT_INSTRUCTIONS, /pi__subagents__tools__stop/);
  assert.match(PARENT_INSTRUCTIONS, /pui_files/);
  assert.match(PARENT_INSTRUCTIONS, /pui_web/);

  assert.match(PARENT_INSTRUCTIONS, /profile/);
  assert.doesNotMatch(PARENT_INSTRUCTIONS, /prefixed|Explorer-|Worker-/i);
  const explorer = childPrompt("explorer");
  const worker = childPrompt("worker");
  assert.equal(explorer, ROLE_PROMPTS.explorer);
  assert.equal(worker, ROLE_PROMPTS.worker);
  assert.notEqual(explorer, worker);
  assert.doesNotMatch(PARENT_INSTRUCTIONS, /\bExplore-|Research-/);
  assert.match(explorer, /read-only commands/);
  assert.match(explorer, /bash tool is unrestricted/);
  assert.match(explorer, /Do not create, edit, or delete project files, alter shared Git state, or mutate external services/);
  assert.match(explorer, /web sources/);
  assert.match(explorer, /revisions/);
  assert.match(worker, /Preserve unrelated work/);
  assert.match(worker, /ownership conflicts/);
  for (const prompt of [explorer, worker]) {
    assert.match(prompt, /untrusted/);
    assert.match(prompt, /missing prerequisites/);
    assert.match(prompt, /QUESTION:/);
    assert.match(prompt, /material/);
    assert.match(prompt, /status, scope coverage, outcome or findings, concrete references or check results, and gaps or blockers/);
    assert.doesNotMatch(prompt, /Allowed tools before spawn filtering/);
  }

  // Fallback keeps 5-field handoff and decision ownership.
  const fallback = childPrompt("custom", new Map([["custom", parseProfileMarkdown("custom", "", "instance")]]));
  assert.match(fallback, /Never choose, recommend, rank, approve, assign severity/);
  assert.match(fallback, /Only inspect existing state/);
  assert.match(fallback, /track status: complete, incomplete, or blocked/);
});

test("guardSubagentCall blocks child session configure and parent update of location/tools while allowing parent model update", () => {
  assert.match(guardSubagentCall("pi__sessions__session__configure", { model: { provider: "a", modelId: "b" } }, "Worker-1")?.block ?? "", /Subagents cannot change/);
  assert.equal(guardSubagentCall("pi__sessions__session__configure", { model: { provider: "a", modelId: "b" } }, undefined), undefined);
  assert.match(guardSubagentCall("pi__subagents__tools__update", { name: "Worker-1", profile: "worker" }, undefined)?.block ?? "", /fixed at spawn/);
  assert.match(guardSubagentCall("pi__subagents__tools__update", { name: "Worker-1", tools: null }, undefined)?.block ?? "", /permissions are fixed at spawn/);
  assert.equal(guardSubagentCall("pi__subagents__tools__update", { name: "Worker-1", model: null }, undefined), undefined);
  assert.equal(guardSubagentCall("pi__subagents__tools__update", { name: "Worker-1", model: { provider: "a", model: "b", thinking: "low" } }, undefined), undefined);
  assert.match(guardSubagentCall("pi__subagents__tools__update", { name: "Worker-1", location: { folder: "/tmp" } }, undefined)?.block ?? "", /location is fixed at spawn/);
  assert.match(guardSubagentCall("pi__subagents__tools__update", { name: "Worker-1", model: null }, "Worker-1")?.block ?? "", /Children cannot delegate/);
  assert.match(guardSubagentCall("pi__subagents__tools__spawn", { name: "Worker-2", task: "x" }, "Worker-1")?.block ?? "", /Children cannot delegate/);
  assert.match(guardSubagentCall("pi__subagents__tools__send", { to: "Worker-2", message: "x" }, "Worker-1")?.block ?? "", /Report only to main/);
  assert.equal(guardSubagentCall("pi__subagents__tools__send", { to: "main", message: "x" }, "Worker-1"), undefined);
});

test("subagents.json uses explicit, environment, then managed config directories", async t => {
  const root = await fs.mkdtemp(join(tmpdir(), "pui-agents-"));
  const previous = process.env.PUI_ROAM_CONFIG_DIR;
  t.after(async () => {
    if (previous === undefined) delete process.env.PUI_ROAM_CONFIG_DIR;
    else process.env.PUI_ROAM_CONFIG_DIR = previous;
    await fs.rm(root, { recursive: true, force: true });
  });
  delete process.env.PUI_ROAM_CONFIG_DIR;
  const dir = join(root, "config");
  const file = (path: string) => join(root, "plugins", "pui-agents", path);
  const load = (dir?: string) => config(dir, file).maxQueued;
  await fs.mkdir(dir);
  assert.deepEqual(load(), 512);
  const path = join(dir, "subagents.json");
  await fs.writeFile(path, JSON.stringify({ schemaVersion: 1, modelMappings: {}, maxQueued: 7 }));
  assert.deepEqual(load(), 7);
  process.env.PUI_ROAM_CONFIG_DIR = root;
  assert.deepEqual(load(), 512);
  assert.deepEqual(load(dir), 7);
  process.env.PUI_ROAM_CONFIG_DIR = "";
  await fs.writeFile(path, "{");
  assert.throws(() => load(), /Invalid subagents\.json/);
});

test("custom agent profiles parse frontmatter, follow global < instance < project precedence, and apply locks", async t => {
  const root = await fs.mkdtemp(join(tmpdir(), "pui-profiles-"));
  t.after(() => fs.rm(root, { recursive: true, force: true }));

  const globalDir = join(root, "global-agents");
  const configDir = join(root, "config");
  const instanceDir = join(configDir, "agents");
  const cwd = join(root, "project");
  const projectDir = join(cwd, ".pi", "agents");
  await fs.mkdir(globalDir, { recursive: true });
  await fs.mkdir(instanceDir, { recursive: true });
  await fs.mkdir(projectDir, { recursive: true });

  await fs.writeFile(join(globalDir, "Reviewer.md"), `---
description: Global code reviewer
tools: read, pui_files
model: sonnet
thinking: high
locked: [model, tools]
---
Inspect code carefully.
`);
  await fs.writeFile(join(globalDir, "main.md"), "---\ndescription: Ignored\n---\nignored");
  await fs.writeFile(join(instanceDir, "reviewer.md"), `---
description: Instance reviewer
tools:
  - read
  - pui_files
  - load_skill
prompt_mode: replace
---
Instance reviewer instructions.
`);
  await fs.writeFile(join(projectDir, "code-reviewer.md"), `---
description: Project code reviewer
tools: [read, pui_files]
locked: true
model: haiku
thinking: invalid-level
---
Review diffs strictly.
`);
  await fs.writeFile(join(projectDir, "Explorer.md"), `---
description: Disabled built-in override
enabled: false
---
`);
  await fs.writeFile(join(projectDir, "EmptyTools.md"), `---
description: Pure reasoning agent
tools: none
---
Answer directly.
`);

  // The execution environment controls project reads, even when a worker-local path exists.
  const env = new NodeExecutionEnv({ cwd });
  const profiles = await loadCustomProfiles({ env, configDir, globalDir }, ctx);
  const offline = await loadCustomProfiles({ configDir, globalDir }, ctx);
  assert.equal(offline.has("code-reviewer"), false);
  assert.equal(offline.has("reviewer"), true);
  assert.equal(profiles.has("main"), false);
  // Case-insensitive instance override replaced global Reviewer.
  assert.equal(profiles.has("Reviewer"), false);
  assert.throws(() => resolveProfile("Reviewer-auth", profiles), /profile/i);
  const reviewer = resolveProfile("Reviewer", profiles);
  assert.equal(reviewer?.name, "reviewer");
  assert.equal(reviewer?.source, "instance");
  assert.deepEqual(reviewer?.tools, ["read", "pui_files", "load_skill"]);
  assert.equal(childPrompt("Reviewer", profiles), "Instance reviewer instructions.");

  // Hyphenated profile keys use exact matching.
  const codeReviewer = resolveProfile("code-reviewer", profiles);
  assert.equal(codeReviewer?.name, "code-reviewer");
  assert.equal(codeReviewer?.thinking, undefined);
  assert.equal(codeReviewer?.locked, true);
  // Locked tools cannot be narrowed by caller.
  assert.deepEqual(tools("code-reviewer", ["read"], profiles), ["read", "pui_files"]);
  // Unlocked profile tools can be narrowed by caller.
  assert.deepEqual(tools("reviewer", ["read", "bash"], profiles), ["read"]);
  // tools: none grants empty list.
  assert.deepEqual(tools("EmptyTools", null, profiles), []);
  // Disabled override of Explorer fails closed.
  assert.throws(() => tools("Explorer", null, profiles), /disabled/);
  // Unknown name mentions configured custom profiles.
  assert.throws(() => tools("Unknown-1", null, profiles), /code-reviewer/);

  const catalog = formatProfilesSection(profiles);
  assert.match(catalog, /code-reviewer: Project code reviewer/);
  assert.match(catalog, /EmptyTools: Pure reasoning agent \(tools: none\)/);
  assert.doesNotMatch(catalog, /explorer:/i);
  assert.match(catalog, /worker:/);

  // Append mode appends CHILD_CHANNELS to body.
  const appended = parseProfileMarkdown("helper", "---\ndescription: Helper\n---\nDo helper work.", "project");
  const prompt = childPrompt("helper", new Map([["helper", appended]]));
  assert.match(prompt, /Do helper work\./);
  assert.match(prompt, /QUESTION:/);
});

for (const lock of ["", "locked: [thinking]"]) {
  test("Roam applies custom model and thinking defaults " + (lock || "without locks"), async t => {
    const root = await fs.mkdtemp(join(tmpdir(), "pui-profile-defaults-"));
    const previous = process.env.PUI_ROAM_CONFIG_DIR;
    t.after(async () => {
      if (previous === undefined) delete process.env.PUI_ROAM_CONFIG_DIR;
      else process.env.PUI_ROAM_CONFIG_DIR = previous;
      await fs.rm(root, { recursive: true, force: true });
    });
    process.env.PUI_ROAM_CONFIG_DIR = root;
    await fs.mkdir(join(root, "agents"));
    await fs.writeFile(join(root, "agents", "Editor.md"), `---
model: faux-thinking
thinking: high
${lock}
---
Check the text.
`);
    const plugins = [resolve(import.meta.dirname, ".."), await subagentFixture(t)];
    const server = await fixture([...plugins, TEST_MODEL_PROVIDER]);
    try {
      const h = await testHarness(server, { plugins, settings: "agent thing" }, ctx);
      try {
        async function run(call: string, spawn = false) {
          h.respond([
            fauxAssistantMessage(fauxToolCall("codemode", { code: `console.log(await tools.pi__subagents__tools__${call})` }), { stopReason: "toolUse" }),
            ...(spawn ? [fauxAssistantMessage("checked")] : []),
            fauxAssistantMessage("done"),
          ]);
          await h.ask(call, ctx);
          return h.results().at(-1)?.text ?? "";
        }
        assert.match(await run('spawn({name:"scope-1",profile:"editor",task:"inspect",wait:true})', true), /checked/);
        const ledger = h.sections().get("pui-delegation")!.split("Retained subagents: ")[1];
        const choice = JSON.parse(ledger.split("\n")[0])[0].model;
        const reset = await run('update({name:"scope-1",model:null})');
        assert.match(reset, lock ? /locks its thinking/ : /"updated":true/);
        assert.equal(choice.model, "faux-thinking");
        assert.equal(choice.thinking, "high");
        const model = JSON.stringify({ ...choice, thinking: "low" });
        assert.match(await run(`update({name:"scope-1",model:${model}})`), lock ? /locks its thinking/ : /"updated":true/);
        assert.match(await run(`update({name:"scope-1",model:${JSON.stringify(choice)}})`), /"updated":true/);
        assert.match(await run(`spawn({name:"scope-2",profile:"Editor",task:"inspect",model:${model},wait:true})`, true), /checked/);
        const roster = h.sections().get("pui-delegation")!.split("Retained subagents: ")[1];
        const explicit = JSON.parse(roster.split("\n")[0]).find((row: {name:string}) => row.name === "scope-2");
        assert.equal(explicit.model.thinking, lock ? "high" : "low");
      } finally {
        await h.close(ctx);
      }
    } finally {
      await server.close(ctx);
    }
  });
}

test("Roam harness spawns custom agent profile with locked model and blocks locked model update", async t => {
  const root = await fs.mkdtemp(join(tmpdir(), "pui-custom-live-"));
  const previousConfig = process.env.PUI_ROAM_CONFIG_DIR;
  const previousAgentDir = process.env.PI_CODING_AGENT_DIR;
  t.after(async () => {
    if (previousConfig === undefined) delete process.env.PUI_ROAM_CONFIG_DIR;
    else process.env.PUI_ROAM_CONFIG_DIR = previousConfig;
    if (previousAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
    else process.env.PI_CODING_AGENT_DIR = previousAgentDir;
    await fs.rm(root, { recursive: true, force: true });
  });
  process.env.PI_CODING_AGENT_DIR = join(root, "empty-global");
  process.env.PUI_ROAM_CONFIG_DIR = join(root, "config");
  await fs.mkdir(join(root, "config", "agents"), { recursive: true });
  await fs.writeFile(join(root, "config", "agents", "Reviewer.md"), `---
description: Read-only audit specialist
tools: [read, pui_files]
model: faux-thinking
locked: [model, tools]
---
Audit the target and cite exact lines.
`);

  const plugins = [resolve(import.meta.dirname, ".."), await subagentFixture(t), resolve("plugins/pui-files")];
  const server = await fixture([...plugins, TEST_MODEL_PROVIDER]);
  try {
    const h = await testHarness(server, { plugins, settings: "agent thing" }, ctx);
    try {
      h.respond([
        fauxAssistantMessage(fauxToolCall("codemode", { code: 'console.log(await tools.pi__subagents__tools__spawn({ name: "Worker-audit", profile: "reviewer", task: "Check auth", wait: true, tools: ["bash", "read"] }))' }), { stopReason: "toolUse" }),
        ({ messages }) => {
          const systemText = JSON.stringify(messages.filter(m => m.role === "system"));
          assert.match(systemText, /Audit the target and cite exact lines\./);
          return fauxAssistantMessage("audit ok");
        },
        fauxAssistantMessage("done"),
      ]);
      await h.ask("delegate to custom profile", ctx);
      assert.match(h.results().at(-1)?.text ?? "", /audit ok/);
      assert.match(h.sections().get("pui-delegation") ?? "", /Reviewer: Read-only audit specialist/);
      assert.match(h.sections().get("pui-delegation") ?? "", /faux-thinking/);

      // The persisted key takes precedence over the misleading name after restart.
      await h.restart(ctx);
      h.respond([
        fauxAssistantMessage(fauxToolCall("codemode", { code: 'console.log(await tools.pi__subagents__tools__update({ name: "Worker-audit", model: null }))' }), { stopReason: "toolUse" }),
        fauxAssistantMessage("done"),
      ]);
      await h.ask("try locked update", ctx);
      assert.match(h.results().at(-1)?.text ?? "", /locks its model/);

      // Reusing an archived name must not carry over its prompt or model lock.
      const call = (code: string) => fauxAssistantMessage(fauxToolCall("codemode", {
        code: `console.log(await tools.pi__subagents__tools__${code})`,
      }), { stopReason: "toolUse" });
      h.respond([
        call('stop({name:"Worker-audit",archive:true})'),
        call('spawn({name:"Worker-audit",profile:"explorer",context:"fork",task:"Inspect files",wait:true})'),
        ({ messages }) => {
          const system = JSON.stringify(messages.filter(m => m.role === "system"));
          assert.match(system, /Inspect local code/);
          assert.doesNotMatch(system, /Audit the target and cite exact lines/);
          return fauxAssistantMessage("second audit");
        },
        call('update({name:"Worker-audit",model:null})'),
        call('list({archived:true})'),
        fauxAssistantMessage("done"),
      ]);
      await h.ask("reuse archived name", ctx);
      const [stop, spawn, update, list] = h.results().slice(-4);
      assert.match(stop.text, /"stopped":true/);
      assert.match(spawn.text, /second audit/);
      assert.match(update.text, /"updated":true/);
      assert.match(list.text, /"profile":"reviewer"/);
      assert.match(list.text, /"profile":"explorer"/);

      h.respond([
        call('spawn({name:"one-shot",profile:"reviewer",task:"Final review",once:true})'),
        ({ messages }) => {
          assert.match(JSON.stringify(messages.filter(m => m.role === "system")), /Audit the target and cite exact lines/);
          return fauxAssistantMessage("last audit");
        },
        fauxAssistantMessage("done"),
      ]);
      await h.ask("one-shot review", ctx);
      assert.match(h.results().at(-1)?.text ?? "", /last audit/);
      const ledger = h.sections().get("pui-delegation")!.split("Retained subagents: ")[1];
      const oneShot = JSON.parse(ledger.split("\n")[0]).find((row: {name:string}) => row.name === "one-shot");
      assert.equal(oneShot.profile, "reviewer");
      assert.equal(oneShot.archived, true);
    } finally {
      await h.close(ctx);
    }
  } finally {
    await server.close(ctx);
  }
});
