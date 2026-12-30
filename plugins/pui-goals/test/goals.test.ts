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
import { fauxAssistantMessage, fauxText, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { apply, assistant, DEFAULT_GOAL_CONFIG, parseGoalConfig, type State } from "../state.ts";
import { loadGoalConfig } from "../worker.ts";
import { goalSuggestions } from "../suggestions.ts";

test("slash suggestions insert goal commands without confirming an exception", () => {
  const picks = (query: string) => goalSuggestions(query).map(item => item.insert);
  assert.deepEqual(picks(""), [
    "/goal ", "/goal edit ", "/goal pause", "/goal resume", "/goal status", "/goal stop", "/goal finish-unreviewed",
  ]);
  assert.equal(picks("goal")[0], "/goal ");
  assert.deepEqual(picks("resume"), ["/goal resume"]);
  assert.deepEqual(picks("confirm"), []);
  assert.deepEqual(picks("compact"), []);
});

test("status and redundant resume leave a working goal unlocked", () => {
  const state: State = {};
  for (const text of ["/goal Work", "/goal", "/goal resume"]) {
    apply(state, {
      id: 1, conversationId: 1, kind: "pi.harness.input", data: {author: {kind: "person", person: "owner"}},
      model: [{role: "user", content: [fauxText("sender"), fauxText(text)], timestamp: 1}],
    } as Parameters<typeof apply>[1]);
    assert.equal(state.goal?.phase, "working");
    assert.equal(state.lock, false);
  }
});

const root = fileURLToPath(new URL("../", import.meta.url));
const say = (text: string) => fauxAssistantMessage([fauxText(text)]);
const proposal = {summary: "Checked the output"};
const accept = {verdict: "accept", reason: "Output matches", findings: []};
const gap = {verdict: "continue", reason: "Missing output", findings: [
  {requirement: "output", evidence: "empty response", nextStep: "repair"},
]};
const call = (args: object) => ({messages}) => {
  const goal_id = /goal_id (\d+)/.exec(messages.at(-1).content)[1];
  return fauxAssistantMessage([fauxToolCall("goal_complete", {...args, goal_id})], {stopReason: "toolUse"});
};
const expectPhase = (phase: string) => ({messages}) => {
  assert.equal(JSON.parse(messages.at(-1).content.split("\n")[1]).phase, phase);
  return say(phase);
};

test("Roam continues, reviews and accepts only a single matching verdict", async t => {
  const server = await fixture([root, TEST_MODEL_PROVIDER]);
  let h;
  t.after(async () => {try { await h?.close(context); } finally { await server.close(context); }});
  h = await testHarness(server, {plugins: [root]}, context);
  h.respond([
    say("Checking"),
    call(proposal),
    fauxAssistantMessage(fauxToolCall("codemode", {code:"return 1;"}), {stopReason: "toolUse"}),
    call({...proposal, review: accept}),
    expectPhase("complete"),
  ]);
  assert.equal((await h.ask("/goal Check the output", context)).status, "done");
  assert.deepEqual(h.results().map(r => [r.tool, r.isError]), [["goal_complete", false], ["codemode", true], ["goal_complete", false]]);
  assert.match(h.results()[1].text, /Only the requested verdict/);

  const send = async (text, ...responses) => {
    h.respond(responses);
    assert.equal((await h.ask(text, context)).status, "done", text);
  };
  const reject = () => call({...proposal, review: gap});
  await send("/goal Second check", call(proposal), reject(), call(proposal), reject(), expectPhase("paused"));
  await send("/goal finish-unreviewed", expectPhase("paused"));
  await send("/goal finish-unreviewed confirm", call(proposal), expectPhase("complete"));
  await h.restart(context);
  await send("/goal", expectPhase("complete"));
  await send("/goal Do work", say("idle"), say("idle"), say("idle"));
  await send("/goal", expectPhase("paused"));
  await send("/goal resume", call(proposal), say("wrong"), say("wrong"));
  await send("/goal", expectPhase("paused"));
  await send("/goal stop", expectPhase("stopped"));
  await send("/goal --no-review Last", call(proposal), expectPhase("complete"));
  const script = (...codes: string[]) => fauxAssistantMessage(
    codes.map(code => fauxToolCall("codemode", {code})), {stopReason: "toolUse"});
  const fail = "throw new Error('fixture failure');";
  await send("/goal Handle failures", script(fail, fail), script(fail),
    script("return 1;", fail), script(fail), script(fail), script(fail), expectPhase("paused"));
  assert.deepEqual(h.results().slice(-8).map(r => r.isError), [true, true, true, false, true, true, true, true]);
  assert.match(h.results().at(-1).text, /fixture failure/);
  await send("/goal resume", call(proposal), call({...proposal, review: accept}), expectPhase("complete"));
  const conversation = await (await h.harness(context)).durable.root(context);
  const current = (await conversation.agent(context)).model;
  const next = {...current, modelId: current.modelId === "faux-1" ? "faux-thinking" : "faux-1"};
  await send("/goal Check model identity", async request => {
    await conversation.configure({model: next}, context);
    return call(proposal)(request);
  }, ({messages}, _options, _state, model) => {
    assert.equal(model.id, next.modelId);
    assert.doesNotMatch(JSON.stringify(messages), /Review required|Checked the output|Check model identity/);
    return say("Model changed");
  });
  await send("/goal", expectPhase("paused"));
  await send("/goal resume", call(proposal), call({...proposal, review: accept}), expectPhase("complete"));
  assert.deepEqual(h.errors, []);
});

test("/goal edit toggles --no-review, --review, --no-report, and --report while preserving other state", () => {
  const state: State = {};
  let id = 0;
  const send = (text: string) => apply(state, {
    id: ++id, conversationId: 1, kind: "pi.harness.input", data: { author: { kind: "person", person: "owner" } },
    model: [{ role: "user", content: [fauxText("sender"), fauxText(text)], timestamp: id }],
  } as Parameters<typeof apply>[1]);

  send("/goal --tokens 5k Ship it");
  assert.equal(state.goal?.reviewed, true);
  assert.equal(state.goal?.report, true);
  assert.equal(state.goal?.budget, 5000);
  assert.equal(state.goal?.objective, "Ship it");

  send("/goal edit --no-review");
  assert.equal(state.goal?.reviewed, false);
  assert.equal(state.goal?.report, true);
  assert.equal(state.goal?.budget, 5000);
  assert.equal(state.goal?.objective, "Ship it");

  send("/goal edit --no-report");
  assert.equal(state.goal?.reviewed, false);
  assert.equal(state.goal?.report, false);
  assert.equal(state.goal?.objective, "Ship it");

  send("/goal edit --review --report Updated objective");
  assert.equal(state.goal?.reviewed, true);
  assert.equal(state.goal?.report, true);
  assert.equal(state.goal?.budget, 5000);
  assert.equal(state.goal?.objective, "Updated objective");
});

test("goal_complete enforces max 1000 per review string field and maxItems 16 on review.findings", async t => {
  const server = await fixture([root, TEST_MODEL_PROVIDER]);
  let h;
  t.after(async () => { try { await h?.close(context); } finally { await server.close(context); } });
  h = await testHarness(server, { plugins: [root] }, context);
  const agent = await (await (await h.harness(context)).durable.root(context)).agent(context);
  const tool = agent.tools.find(entry => entry.name === "goal_complete");
  assert.ok(tool, "goal_complete tool should be registered");
  const params = tool.parameters as {
    properties: {
      review: {
        properties: {
          reason: { maxLength?: number };
          findings: {
            maxItems?: number;
            items: { properties: Record<string, { maxLength?: number }> };
          };
        };
      };
    };
  };
  const reviewProps = params.properties.review.properties;
  assert.equal(reviewProps.reason.maxLength, 1000);
  assert.equal(reviewProps.findings.maxItems, 16);
  assert.equal(reviewProps.findings.items.properties.requirement.maxLength, 1000);
  assert.equal(reviewProps.findings.items.properties.evidence.maxLength, 1000);
  assert.equal(reviewProps.findings.items.properties.nextStep.maxLength, 1000);

  // Verify Durable rejects oversized review fields and >16 findings during actual execution.
  const tooLong = "x".repeat(1001);
  const overFindings = Array.from({ length: 17 }, (_, i) => ({ requirement: `r${i}`, evidence: "e", nextStep: "n" }));
  const sendInvalid = async (review: object) => {
    let reviewChecked = false;
    let pausedChecked = false;
    h.respond([
      say("working"),
      call(proposal),
      call({ ...proposal, review }),
      request => {
        reviewChecked = true;
        return expectPhase("review")(request);
      },
    ]);
    const res = await h.ask("/goal Validate bounds", context);
    assert.equal(res.status, "done");
    assert.equal(reviewChecked, true);
    const result = h.results().at(-1);
    assert.equal(result?.isError, true);
    assert.match(result?.text ?? "", /at most (?:1000 characters|16 items)/i);
    h.respond([
      request => {
        pausedChecked = true;
        return expectPhase("paused")(request);
      },
    ]);
    assert.equal((await h.ask("/goal", context)).status, "done");
    assert.equal(pausedChecked, true);
  };
  const stopGoal = async () => {
    h.respond([expectPhase("stopped")]);
    const res = await h.ask("/goal stop", context);
    assert.equal(res.status, "done");
  };
  await sendInvalid({ verdict: "continue", reason: tooLong, findings: [{ requirement: "r", evidence: "e", nextStep: "n" }] });
  await stopGoal();
  await sendInvalid({ verdict: "continue", reason: "ok", findings: overFindings });
  await stopGoal();
  await sendInvalid({ verdict: "continue", reason: "ok", findings: [{ requirement: tooLong, evidence: "e", nextStep: "n" }] });
  await stopGoal();
  assert.deepEqual(h.errors, []);
});

test("pi-goal.json config validation, defaults, CLI flag overrides, and continuation limits", async (t) => {
  const dir = await fs.mkdtemp(join(tmpdir(), "pui-goal-cfg-"));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));

  // Missing file uses defaults.
  assert.deepEqual(loadGoalConfig(dir), DEFAULT_GOAL_CONFIG);

  // Invalid JSON fails clearly.
  await fs.writeFile(join(dir, "pi-goal.json"), "{");
  assert.throws(() => loadGoalConfig(dir), /Invalid pi-goal\.json/);

  // Invalid schema fails clearly.
  for (const bad of [
    null,
    [],
    { completionReview: true },
    { completionReview: { enabled: "yes" } },
    { completionSummary: { enabled: 1 } },
    { continuationLimits: "none" },
    { continuationLimits: { noProgressTurns: 0 } },
    { continuationLimits: { noProgressTurns: 1.5 } },
    { continuationLimits: { automaticTurns: 0 } },
    { continuationLimits: { automaticTurns: -1 } },
    { continuationLimits: { automaticTurns: "unlimited" } },
  ]) {
    assert.throws(() => parseGoalConfig(bad), /Invalid pi-goal\.json/);
  }

  // Valid partial config merges defaults and preserves sibling keys.
  const cfg = parseGoalConfig({
    completionReview: { enabled: false },
    completionSummary: { enabled: false, template: "custom" },
    continuationLimits: { noProgressTurns: 2, automaticTurns: 2 },
  });
  assert.deepEqual(cfg, {
    completionReview: { enabled: false },
    completionSummary: { enabled: false },
    continuationLimits: { noProgressTurns: 2, automaticTurns: 2 },
  });

  // CLI flags override configured defaults.
  const state: State = {};
  let id = 0;
  const send = (text: string) =>
    apply(state, {
      id: ++id,
      conversationId: 1,
      kind: "pi.harness.input",
      data: { author: { kind: "person", person: "owner" } },
      model: [{ role: "user", content: [fauxText("sender"), fauxText(text)], timestamp: id }],
    } as Parameters<typeof apply>[1], true, cfg);

  send("/goal Default off");
  assert.equal(state.goal?.reviewed, false);
  assert.equal(state.goal?.report, false);
  send("/goal stop");

  send("/goal --review --report Override on");
  assert.equal(state.goal?.reviewed, true);
  assert.equal(state.goal?.report, true);
  send("/goal stop");

  // noProgressTurns pauses after configured limit.
  send("/goal Check noProgress");
  assistant(state, fauxAssistantMessage([fauxText("idle 1")]));
  assert.equal(state.goal?.phase, "working");
  assistant(state, fauxAssistantMessage([fauxText("idle 2")]));
  assert.equal(state.goal?.phase, "paused");
  assert.equal(state.goal?.note, "2 turns without progress.");

  // automaticTurns pauses even when progress resets idle count.
  const autoCfg = parseGoalConfig({ continuationLimits: { noProgressTurns: 5, automaticTurns: 2 } });
  const autoState: State = {};
  apply(autoState, {
    id: 1,
    conversationId: 1,
    kind: "pi.harness.input",
    data: { author: { kind: "person", person: "owner" } },
    model: [{ role: "user", content: [fauxText("sender"), fauxText("/goal Auto cap")], timestamp: 1 }],
  } as Parameters<typeof apply>[1], true, autoCfg);
  assistant(autoState, fauxAssistantMessage([fauxText("yield 1")]));
  assert.equal(autoState.goal?.phase, "working");
  autoState.goal!.idle = 0; // simulate successful tool resetting idle
  assistant(autoState, fauxAssistantMessage([fauxText("yield 2")]));
  assert.equal(autoState.goal?.phase, "paused");
  assert.equal(autoState.goal?.note, "Automatic turn limit reached.");
});

test("worker restart preserves each goal's review, report and continuation defaults", async t => {
  const previous = process.env.PUI_ROAM_CONFIG_DIR;
  const dir = await fs.mkdtemp(join(tmpdir(), "pui-goal-replay-"));
  process.env.PUI_ROAM_CONFIG_DIR = dir;
  t.after(async () => {
    if (previous === undefined) delete process.env.PUI_ROAM_CONFIG_DIR;
    else process.env.PUI_ROAM_CONFIG_DIR = previous;
    await fs.rm(dir, { recursive: true, force: true });
  });
  const configure = (value: object) => fs.writeFile(join(dir, "pi-goal.json"), JSON.stringify(value));
  const server = await fixture([root, TEST_MODEL_PROVIDER]);
  let h;
  t.after(async () => { try { await h?.close(context); } finally { await server.close(context); } });
  h = await testHarness(server, { plugins: [root] }, context);
  const send = async (text, ...responses) => {
    h.respond(responses);
    assert.equal((await h.ask(text, context)).status, "done", text);
  };
  await send("/goal First", call(proposal), call({...proposal, review: {...gap, verdict: "blocked"}}), expectPhase("paused"));
  await send("/goal finish-unreviewed", expectPhase("paused"));
  await configure({
    completionReview: {enabled: false}, completionSummary: {enabled: false},
    continuationLimits: {automaticTurns: 1},
  });
  await h.restart(context);
  let afterRestart = "";
  await send("/goal finish-unreviewed confirm", ({messages}) => {
    afterRestart = messages.at(-1).content;
    return say("Status");
  });
  assert.equal(JSON.parse(afterRestart.split("\n")[1]).phase, "paused");
  assert.match(afterRestart, /Confirmation unavailable or expired/);
  await send("/goal stop", expectPhase("stopped"));
  await send("/goal Second", say("First turn"));
  await configure({});
  await h.restart(context);
  await send("/goal", expectPhase("paused"));
  await send("/goal edit Second revised", expectPhase("paused"));
  await send("/goal resume", call(proposal));
  await h.restart(context);
  await send("/goal", expectPhase("complete"));

  // An input predating snapshots must retain the built-in review default.
  const {durable} = await h.harness(context);
  const conversation = await durable.root(context);
  await durable.commit(tx => tx.appendEntry(conversation.id, {
    kind: "pi.harness.input", data: {author: {kind: "person", person: "owner"}},
    model: [{role: "user", content: [fauxText("sender"), fauxText("/goal Legacy")], timestamp: 1}],
  }), context);
  await configure({completionReview: {enabled: false}});
  await h.restart(context);
  await send("/goal", request => {
    assert.equal(JSON.parse(request.messages.at(-1).content.split("\n")[1]).reviewed, true);
    return call(proposal)(request);
  }, call({...proposal, review: accept}), expectPhase("complete"));

  // A run that failed before the first request has neither a snapshot nor an
  // assistant message. Continue reuses its first entry but not its submissions.
  const current = await (await h.harness(context)).durable.root(context);
  const {model} = await current.agent(context);
  await current.configure({model: null}, context);
  const failed = await h.ask("/goal Interrupted", context);
  assert.equal(failed.status, "unanswered");
  assert.equal(failed.reason, "no_model");
  await current.configure({model}, context);
  let reviewed: boolean | undefined;
  h.respond([request => {
    reviewed = JSON.parse(request.messages.at(-1).content.split("\n")[1]).reviewed;
    return call(proposal)(request);
  }, call({...proposal, review: accept}), expectPhase("complete")]);
  const continued = await current.submit({type: "continue"}, context);
  const result = await continued.wait(context);
  assert.equal(reviewed, true);
  assert.equal(result.status, "done");
  assert.deepEqual(h.errors, []);
});

test("Roam harness applies pi-goal.json completionReview default and allows --review override", async (t) => {
  const prev = process.env.PUI_ROAM_CONFIG_DIR;
  const dir = await fs.mkdtemp(join(tmpdir(), "pui-goal-harness-"));
  process.env.PUI_ROAM_CONFIG_DIR = dir;
  t.after(async () => {
    if (prev === undefined) delete process.env.PUI_ROAM_CONFIG_DIR;
    else process.env.PUI_ROAM_CONFIG_DIR = prev;
    await fs.rm(dir, { recursive: true, force: true });
  });
  await fs.writeFile(join(dir, "pi-goal.json"), JSON.stringify({
    completionReview: { enabled: false },
    completionSummary: { enabled: false },
  }));

  const server = await fixture([root, TEST_MODEL_PROVIDER]);
  let h;
  t.after(async () => {
    try { await h?.close(context); } finally { await server.close(context); }
  });
  h = await testHarness(server, { plugins: [root] }, context);
  h.respond([call(proposal), expectPhase("complete")]);
  assert.equal((await h.ask("/goal Skip review by config", context)).status, "done");

  h.respond([call(proposal), call({ ...proposal, review: accept }), expectPhase("complete")]);
  assert.equal((await h.ask("/goal --review Force review", context)).status, "done");
  assert.deepEqual(h.errors, []);
});




test("pi-goal.json uses explicit, environment, then managed config directories", async t => {
  const root = await fs.mkdtemp(join(tmpdir(), "pui-goals-"));
  const previous = process.env.PUI_ROAM_CONFIG_DIR;
  t.after(async () => {
    if (previous === undefined) delete process.env.PUI_ROAM_CONFIG_DIR;
    else process.env.PUI_ROAM_CONFIG_DIR = previous;
    await fs.rm(root, { recursive: true, force: true });
  });
  delete process.env.PUI_ROAM_CONFIG_DIR;
  const dir = join(root, "config");
  const file = (path: string) => join(root, "plugins", "pui-goals", path);
  const load = (dir?: string) => loadGoalConfig(dir, file).completionReview.enabled;
  await fs.mkdir(dir);
  assert.deepEqual(load(), true);
  const path = join(dir, "pi-goal.json");
  await fs.writeFile(path, JSON.stringify({ completionReview: { enabled: false } }));
  assert.deepEqual(load(), false);
  process.env.PUI_ROAM_CONFIG_DIR = root;
  assert.deepEqual(load(), true);
  assert.deepEqual(load(dir), false);
  process.env.PUI_ROAM_CONFIG_DIR = "";
  await fs.writeFile(path, "{");
  assert.throws(() => load(), /Invalid pi-goal\.json/);
});
