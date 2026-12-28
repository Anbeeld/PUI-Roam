import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { resolve } from "node:path";
import test from "node:test";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";

async function fixture(plugins) {
  if (process.platform !== "win32") return testServer({ plugins }, ctx);
  // Roam links plugin directories. Junctions also work without Developer Mode.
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

test("assembled Roam workers expose recall, Ask and restricted Explorer together", async t => {
  delete process.env.PUI_ROAM_CONFIG_DIR;
  const root = resolve(import.meta.dirname, "..");
  const dirs = await fs.readdir(resolve(root, "plugins"), { withFileTypes: true });
  const plugins = dirs.filter(d => d.isDirectory()).map(d => resolve(root, "plugins", d.name));
  const workerPlugins = (await Promise.all(
    plugins.map(async dir => {
      try {
        await fs.access(resolve(dir, "worker.ts"));
        return dir;
      } catch {
        return null;
      }
    }),
  )).filter(Boolean);
  const stock = ["subagents", "agent-to-agent", "terminals"].map(name =>
    resolve(root, "node_modules/@earendil-works/pi-roam/plugins", name));
  const server = await fixture([...plugins, TEST_MODEL_PROVIDER]);
  let h;
  t.after(async () => {
    try { await h?.close(ctx); } finally { await server.close(ctx); }
  });
  h = await testHarness(server, { plugins: [...workerPlugins, ...stock], settings: "agent thing" }, ctx);
  const call = (name, args) => fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });
  h.respond([
    call("session_recall", { mode: "user_messages" }),
    call("codemode", { code: 'return api("jalco__ask__tools")' }),
    call("codemode", { code: `console.log(await tools.pi__subagents__tools__spawn({
      name: "Explorer-probe", task: "Inspect", wait: true,
      tools: ["bash", "load_skill", "write", "pui_files", "pui_web", "pui_browser", "pui_jobs"]
    }))` }),
    fauxAssistantMessage("research evidence"),
    call("codemode", { code: "console.log(await tools.pi__subagents__tools__list({}))" }),
    fauxAssistantMessage("done")
  ]);
  assert.equal((await h.ask("Run checks", ctx)).status, "done");
  const [recall, ask, spawn, roster] = h.results();
  assert.match(recall.text, /No compacted history/);
  assert.match(ask.text, /questions/);
  assert.match(spawn.text, /research evidence/);
  const grants = roster.text.split('"tools":[{')[0];
  assert.match(grants, /Explorer-probe/);
  assert.match(grants, /pui_files/);
  assert.match(grants, /pui_web/);
  assert.match(grants, /load_skill/);
  // The harness does not offer Bash to the parent.
  assert.doesNotMatch(grants, /bash|write|pui_browser|pui_jobs/);
});
