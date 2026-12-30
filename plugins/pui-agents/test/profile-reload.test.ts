import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { testHarness, testServer, TEST_MODEL_PROVIDER, subagentFixture } from "../../../tests/subagent-fixture.js";

test("profile reload guards already submitted child work before generation", async t => {
  const config = await mkdtemp(join(tmpdir(), "pui-profile-reload-"));
  const previous = process.env.PUI_ROAM_CONFIG_DIR;
  process.env.PUI_ROAM_CONFIG_DIR = config;
  t.after(async () => {
    if (previous === undefined) delete process.env.PUI_ROAM_CONFIG_DIR;
    else process.env.PUI_ROAM_CONFIG_DIR = previous;
    await rm(config, {recursive:true, force:true});
  });
  await mkdir(join(config, "agents"));
  const file = join(config, "agents", "LiveAudit.md");
  await writeFile(file, "Inspect baseline.");
  const plugin = resolve(import.meta.dirname, "..");
  const native = await subagentFixture(t);
  const server = await testServer({plugins:[plugin, native, TEST_MODEL_PROVIDER]}, ctx);
  t.after(() => server.close(ctx));
  const h = await testHarness(server, {plugins:[plugin, native], settings:"agent thing"}, ctx);
  t.after(() => h.close(ctx));

  const call = (method:string) => fauxAssistantMessage(fauxToolCall("codemode", {
    code:"console.log(await tools.pi__subagents__tools__" + method + ")"
  }), {stopReason:"toolUse"});
  h.respond([call('spawn({name:"Worker-audit",profile:"liveaudit",task:"Inspect",wait:true})'),
    fauxAssistantMessage("baseline checked"), fauxAssistantMessage("done")]);
  await h.ask("spawn", ctx);
  assert.match(h.results().at(-1)!.text, /baseline checked/);
  const [row] = JSON.parse(h.sections().get("pui-delegation")!.split("Retained subagents: ")[1].split("\n")[0]);
  assert.equal(row.profile, "liveaudit");
  await h.restart(ctx);

  const open = await h.harness(ctx);
  const author = {kind:"conversation", name:"main", main:true, conversation:conversationKey((await open.durable.root(ctx)).id)} as const;
  // Bypass parent send guards, simulating a carrier admitted before the change.
  async function submit(requestId: string) {
    const id = await open.submit(row.id, {text:"Check again", requestId, author}, ctx);
    return (await open.durable.submission(id, ctx))!.wait(ctx);
  }
  await unlink(file);
  h.respond([call('send({to:"Worker-audit",message:"Check again",wait:true})'), fauxAssistantMessage("done")]);
  await h.ask("resume audit", ctx);
  assert.match(h.results().at(-1)!.text, /unavailable subagent profile/i);
  let attempts = 0;
  h.respond([() => { attempts++; return fauxAssistantMessage("unexpected"); }]);
  assert.equal((await submit("removed")).status, "unanswered");
  assert.equal(attempts, 0);
  await writeFile(file, "---\nenabled: false\n---\nDisabled.");
  assert.equal((await submit("disabled")).status, "unanswered");
  assert.equal(attempts, 0);
  h.respond([call('update({name:"Worker-audit",model:null})'), fauxAssistantMessage("done")]);
  await h.ask("change model", ctx);
  assert.match(h.results().at(-1)!.text, /disabled/);
  await writeFile(file, "---\nlocked: [model]\n---\nInspect restored state.");
  h.respond([call('update({name:"Worker-audit",model:null})'), fauxAssistantMessage("done")]);
  await h.ask("check restored lock", ctx);
  assert.match(h.results().at(-1)!.text, /locks its model/);
  let prompt = "";
  h.respond([({messages}) => {
    prompt = JSON.stringify(messages.filter(m => m.role === "system"));
    return fauxAssistantMessage("restored");
  }]);
  assert.equal((await submit("restored")).status, "done");
  assert.match(prompt, /Inspect restored state/);
});
