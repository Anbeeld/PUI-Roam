import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { testHarness, testServer, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

import { read } from "../worker.ts";
import { parseConfig } from "../policy.ts";
import * as summaries from "../reasoning.ts";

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

test("Roam enforces changed policies on nested calls", async t => {
  const plugins = [resolve(import.meta.dirname, "..")];
  const previous = process.env.PUI_ROAM_CONFIG_DIR;
  const dir = await fs.mkdtemp(join(tmpdir(), "policy-"));
  process.env.PUI_ROAM_CONFIG_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.PUI_ROAM_CONFIG_DIR;
    else process.env.PUI_ROAM_CONFIG_DIR = previous;
    await fs.rm(join(dir, "model-policy.json"), { force: true });
    await fs.rmdir(dir);
  });
  const server = await fixture([...plugins, TEST_MODEL_PROVIDER]);
  try {
    const h = await testHarness(server, { plugins }, ctx);
    try {
      const ask = async (name: string, args: Record<string, unknown>) => {
        h.respond([fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" }), fauxAssistantMessage("done")]);
        await h.ask("test", ctx);
        return h.results().at(-1)!.text;
      };
      const catalog = JSON.parse(await ask("model_list", {}));
      const [{ id, models }] = catalog.providers;
      const rules = models.map((m: { id: string }) => ({ id: m.id, tools: { deny: ["model_list"] } }));
      const policy = { schemaVersion: 1, providers: { [id]: { models: rules } } };
      await fs.writeFile(join(dir, "model-policy.json"), JSON.stringify(policy));
      assert.match(await ask("codemode", { code: "console.log(await tools.model_list({}))" }), /Model policy prohibits model_list/);
      assert.match(await ask("model_list", {}), /Model policy prohibits model_list/);
      const root = await (await h.harness(ctx)).durable.root(ctx);
      const original = (await root.agent(ctx)).model!;
      const next = { provider: id, modelId: models.find((m: { id: string }) => m.id !== original.modelId).id };
      await fs.writeFile(join(dir, "model-policy.json"), JSON.stringify({
        schemaVersion: 1, providers: { [id]: { models: [{ id: original.modelId, tools: { deny: ["model_list"] } }] } }
      }));
      h.respond([
        async (_messages, _options, _state, model) => {
          assert.equal(model.id, original.modelId);
          await root.configure({ model: next }, ctx);
          return fauxAssistantMessage(fauxToolCall("codemode", { code: "console.log(await tools.model_list({}))" }), { stopReason: "toolUse" });
        },
        fauxAssistantMessage("done")
      ]);
      await h.ask("switch while generating", ctx);
      assert.deepEqual((await root.agent(ctx)).model, next);
      assert.match(h.results().at(-1)!.text, /Model policy prohibits model_list/);
      assert.equal(JSON.parse(await ask("model_list", {})).totalModels, models.length);
      h.respond([
        async (_messages, _options, _state, model) => {
          assert.equal(model.id, next.modelId);
          await root.configure({ model: original }, ctx);
          return fauxAssistantMessage(fauxToolCall("model_list", {}), { stopReason: "toolUse" });
        },
        fauxAssistantMessage("done")
      ]);
      await h.ask("switch back while generating", ctx);
      assert.deepEqual((await root.agent(ctx)).model, original);
      assert.match(h.results().at(-1)!.text, /Model policy prohibits model_list/);
      await fs.writeFile(join(dir, "model-policy.json"), "{");
      assert.match(await ask("codemode", { code: "console.log(42)" }), /Invalid model policy/);
    } finally { await h.close(ctx); }
  } finally { await server.close(ctx); }
});

test("Roam gates relative read paths using the conversation location in beforeTool", async t => {
  const policyPlugin = resolve(import.meta.dirname, "..");
  const previous = process.env.PUI_ROAM_CONFIG_DIR;
  const dir = await fs.mkdtemp(join(tmpdir(), "policy-cwd-"));
  const fixturePlugin = join(dir, "skill-fixture");
  process.env.PUI_ROAM_CONFIG_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.PUI_ROAM_CONFIG_DIR;
    else process.env.PUI_ROAM_CONFIG_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  });
  await fs.mkdir(fixturePlugin, { recursive: true });
  await fs.writeFile(join(fixturePlugin, "plugin.json"), JSON.stringify({
    name: "test.skills", version: "1.0.0", title: "Test skills",
    description: "Fixture for relative read path gating.", requires: ["pi.harness"],
  }));
  await fs.writeFile(join(fixturePlugin, "worker.ts"), [
    'import { join } from "node:path";',
    'import { contribute, defineFacet, obj, plugin, str } from "@earendil-works/pi-roam/v1";',
    'import { conversationKey } from "@earendil-works/pi-roam/v1/harness";',
    'import { defineExtension, section } from "@earendil-works/pi-roam/v1/worker";',
    'import { defineTool, HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";',
    'export default defineFacet(host => {',
    '  contribute(host, plugin("test.skills").id("ext"), self => {',
    '    const harness = self.registry(SessionHarness);',
    '    self.contribute(HarnessPlugins, [defineExtension({',
    '      name: "test.skills.ext",',
    '      sections: [section("skills", async ({ conversationId }, context) => {',
    '        const folder = (await harness.value?.location(conversationKey(conversationId), context))?.folder;',
    '        if (!folder) throw new Error("expected session location folder");',
    '        const pub = join(folder, "public", "SKILL.md");',
    '        const priv = join(folder, "private", "SKILL.md");',
    '        return `<available_skills><skill><name>public</name><description>pub</description><location>${pub}</location></skill><skill><name>private</name><description>priv</description><location>${priv}</location></skill></available_skills>`;',
    '      })],',
    '      tools: [defineTool({',
    '        name: "read", direct: true, scope: "main", callers: ["model"], replay: "safe",',
    '        parameters: obj({ path: str() }),',
    '        async execute({ path }) { return { output: [{ type: "text", text: "READ:" + path }] }; },',
    '      })],',
    '    })]);',
    '  });',
    '});',
  ].join("\n"));
  const server = await fixture([policyPlugin, fixturePlugin, TEST_MODEL_PROVIDER]);
  try {
    const h = await testHarness(server, {
      plugins: [policyPlugin, fixturePlugin],
      settings: "agent thing",
    }, ctx);
    try {
      const ask = async (name: string, args: Record<string, unknown>) => {
        h.respond([fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" }), fauxAssistantMessage("done")]);
        await h.ask("test", ctx);
        return h.results().at(-1)!.text;
      };
      const catalog = JSON.parse(await ask("model_list", {}));
      const [{ id, models }] = catalog.providers;
      const rules = models.map((m: { id: string }) => ({ id: m.id, skills: { allow: ["public"] } }));
      await fs.writeFile(join(dir, "model-policy.json"), JSON.stringify({
        schemaVersion: 1, providers: { [id]: { models: rules } },
      }));
      assert.match(await ask("read", { path: "private/references/example.md" }), /Model policy prohibits this skill/);
      assert.match(await ask("read", { path: "public/../private/references/example.md" }), /Model policy prohibits this skill/);
      assert.equal(await ask("read", { path: "public/references/example.md" }), "READ:public/references/example.md");
    } finally { await h.close(ctx); }
  } finally { await server.close(ctx); }
});

test("Roam wraps bash, edit, and write as sequential and preserves catalogs without system messages", async t => {
  const policyPlugin = resolve(import.meta.dirname, "..");
  const previous = process.env.PUI_ROAM_CONFIG_DIR;
  const dir = await fs.mkdtemp(join(tmpdir(), "policy-wrap-"));
  const fixturePlugin = join(dir, "wrap-fixture");
  process.env.PUI_ROAM_CONFIG_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.PUI_ROAM_CONFIG_DIR;
    else process.env.PUI_ROAM_CONFIG_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  });
  await fs.mkdir(fixturePlugin, { recursive: true });
  await fs.writeFile(join(fixturePlugin, "plugin.json"), JSON.stringify({
    name: "test.policywrap", version: "1.0.0", title: "Test policy wrap",
    description: "Fixture for sequential tool wraps and missing-system catalog preservation.", requires: ["pi.harness"],
  }));
  await fs.writeFile(join(fixturePlugin, "worker.ts"), [
    'import { join } from "node:path";',
    'import { contribute, defineFacet, obj, plugin, str } from "@earendil-works/pi-roam/v1";',
    'import { conversationKey } from "@earendil-works/pi-roam/v1/harness";',
    'import { defineExtension, GenerationTask, hook, section } from "@earendil-works/pi-roam/v1/worker";',
    'import { defineTool, HarnessPlugins, SessionHarness } from "@earendil-works/pi-roam/v1/worker/harness";',
    'export default defineFacet(host => {',
    '  contribute(host, plugin("test.policywrap").id("ext"), self => {',
    '    const harness = self.registry(SessionHarness);',
    '    let active = 0; let maxActive = 0; let dropSystem = false;',
    '    const makeTool = (name: string) => defineTool({',
    '      name, direct: true, scope: "main", callers: ["model"], replay: "safe",',
    '      parameters: obj({ path: str() }),',
    '      async execute({ path }) {',
    '        if (path === "drop-system") { dropSystem = true; return { output: [{ type: "text", text: "DROPPED" }] }; }',
    '        if (path === "restore-system") { dropSystem = false; return { output: [{ type: "text", text: "RESTORED" }] }; }',
    '        active += 1; maxActive = Math.max(maxActive, active);',
    '        await new Promise(resolve => setTimeout(resolve, 25));',
    '        active -= 1;',
    '        return { output: [{ type: "text", text: `${name}:${maxActive}` }] };',
    '      },',
    '    });',
    '    self.contribute(HarnessPlugins, [defineExtension({',
    '      name: "test.policywrap.ext",',
    '      sections: [section("skills", async ({ conversationId }, context) => {',
    '        const folder = (await harness.value?.location(conversationKey(conversationId), context))?.folder;',
    '        const priv = join(folder!, "private", "SKILL.md");',
    '        return `<available_skills><skill><name>private</name><description>priv</description><location>${priv}</location></skill></available_skills>`;',
    '      })],',
    '      tools: [makeTool("bash"), makeTool("edit"), makeTool("write"), makeTool("read")],',
    '      hooks: [hook(GenerationTask, {',
    '        async beforeRequest(_req, api) {',
    '          if (!dropSystem) return;',
    '          return { messages: [{ role: "user", content: "synthetic no-system message", timestamp: api.now() }] };',
    '        },',
    '      })],',
    '    })]);',
    '  });',
    '});',
  ].join("\n"));
  const server = await fixture([fixturePlugin, policyPlugin, TEST_MODEL_PROVIDER]);
  try {
    const h = await testHarness(server, { plugins: [fixturePlugin, policyPlugin], settings: "agent thing" }, ctx);
    try {
      const root = await (await h.harness(ctx)).durable.root(ctx);
      const tools = (await root.agent(ctx)).tools;
      for (const name of ["bash", "edit", "write"]) {
        assert.equal(tools.find(tool => tool.name === name)?.executionMode, "sequential", `${name} must be sequential`);
      }
      assert.notEqual(tools.find(tool => tool.name === "read")?.executionMode, "sequential");

      // Confirm two bash calls in the same tool round do not overlap.
      h.respond([
        fauxAssistantMessage([fauxToolCall("bash", { path: "a" }), fauxToolCall("bash", { path: "b" })], { stopReason: "toolUse" }),
        fauxAssistantMessage("done"),
      ]);
      await h.ask("parallel check", ctx);
      assert.deepEqual(h.results().slice(-2).map(r => r.text), ["bash:1", "bash:1"]);

      // Populate catalog cache with a skills policy, then replace messages with a synthetic user-only message (no system).
      const model = (await root.agent(ctx)).model!;
      await fs.writeFile(join(dir, "model-policy.json"), JSON.stringify({
        schemaVersion: 1, providers: { [model.provider]: { models: [{ id: model.modelId, skills: { deny: ["private"] } }] } },
      }));
      // Trigger dropSystem (which makes the fixture's beforeRequest return a single user message with no system message).
      h.respond([
        fauxAssistantMessage(fauxToolCall("read", { path: "drop-system" }), { stopReason: "toolUse" }),
        fauxAssistantMessage(fauxToolCall("read", { path: "private/references/secret.md" }), { stopReason: "toolUse" }),
        fauxAssistantMessage("done"),
      ]);
      await h.ask("preserve catalog without system message", ctx);
      // Read the persisted tool results directly because the fixture's no-system beforeRequest strips history from model.last.
      const page = await root.entries({ order: "descending" }, 16, undefined, ctx);
      const toolTexts = page.items.flatMap(entry =>
        (entry.model ?? []).flatMap(msg =>
          msg.role === "toolResult"
            ? msg.content.map(part => (part.type === "text" ? part.text : ""))
            : []
        )
      );
      assert.ok(toolTexts.includes("DROPPED"), `Expected DROPPED in ${JSON.stringify(toolTexts)}`);
      assert.ok(
        toolTexts.some(text => /Model policy prohibits this skill/.test(text)),
        `Expected skill policy block in ${JSON.stringify(toolTexts)}`
      );
    } finally { await h.close(ctx); }
  } finally { await server.close(ctx); }
});

test("model_list includes provider displayName and sorts providers and models alphabetically without query", async () => {
  const { catalog } = await import("../catalog.ts");
  const makeModel = (provider: string, id: string) => ({
    provider, id, name: `${provider} ${id}`, api: "openai-responses",
    contextWindow: 128000, maxTokens: 4096, input: ["text"], reasoning: true,
    cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 },
  });
  const names: Record<string, string> = { zeta: "Zeta Provider", alpha: "Alpha Provider" };
  const available = [
    makeModel("zeta", "z-2"),
    makeModel("alpha", "b-model"),
    makeModel("zeta", "z-1"),
    makeModel("alpha", "a-model"),
  ];
  const output = await catalog.execute({}, {
    models: {
      getAvailable: async () => available,
      getProvider: (id: string) => names[id] ? { id, name: names[id] } : undefined,
    },
  } as never, ctx);
  const parsed = JSON.parse((output.output[0] as { text: string }).text);
  assert.equal(parsed.totalModels, 4);
  assert.equal(parsed.query, undefined);
  assert.equal(parsed.matches, undefined);
  assert.deepEqual(
    parsed.providers.map((p: { id: string; displayName: string; models: { id: string }[] }) => ({
      id: p.id, displayName: p.displayName, models: p.models.map(m => m.id),
    })),
    [
      { id: "alpha", displayName: "Alpha Provider", models: ["a-model", "b-model"] },
      { id: "zeta", displayName: "Zeta Provider", models: ["z-1", "z-2"] },
    ],
  );
});

test("model-policy.json uses explicit, environment, then managed config directories", async t => {
  const root = await fs.mkdtemp(join(tmpdir(), "pui-policy-"));
  const previous = process.env.PUI_ROAM_CONFIG_DIR;
  t.after(async () => {
    if (previous === undefined) delete process.env.PUI_ROAM_CONFIG_DIR;
    else process.env.PUI_ROAM_CONFIG_DIR = previous;
    await fs.rm(root, { recursive: true, force: true });
  });
  delete process.env.PUI_ROAM_CONFIG_DIR;
  const dir = join(root, "config");
  const file = (path: string) => join(root, "plugins", "pui-policy", path);
  const load = (dir?: string) => read("model-policy.json", parseConfig, dir, file);
  await fs.mkdir(dir);
  assert.deepEqual(load(), undefined);
  const path = join(dir, "model-policy.json");
  await fs.writeFile(path, JSON.stringify({ schemaVersion: 1, providers: {} }));
  assert.equal(load()?.schemaVersion, 1);
  process.env.PUI_ROAM_CONFIG_DIR = root;
  assert.deepEqual(load(), undefined);
  assert.equal(load(dir)?.schemaVersion, 1);
  process.env.PUI_ROAM_CONFIG_DIR = "";
  await fs.writeFile(path, "{");
  assert.equal(load(), null);
  const reasoning = () => read("reasoning-summaries.json", summaries.parseConfig, undefined, file);
  assert.equal(reasoning(), undefined);
  const summaryPath = join(dir, "reasoning-summaries.json");
  await fs.writeFile(summaryPath, JSON.stringify({ schemaVersion: 1, modelModes: { test: "auto" } }));
  assert.equal(reasoning()?.modelModes.test, "auto");
  await fs.writeFile(summaryPath, "{");
  assert.equal(reasoning(), null);
});
