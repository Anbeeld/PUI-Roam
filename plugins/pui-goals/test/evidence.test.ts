import assert from "node:assert/strict";
import { test } from "node:test";
import { apply, type State } from "../state.ts";
import { goalContext, display, truncate, SUMMARY_LIMIT } from "../evidence.ts";

function replay() {
  const state: State = {};
  let id = 0;
  const emit = (message: object, kind = "message", data = {}) => apply(state, {
    id: ++id, conversationId: 1, kind, data, model: [{timestamp: id, ...message}],
  } as Parameters<typeof apply>[1], true);
  const input = (text: string, drawn = false) => emit({
    role: "user", content: [{type: "text", text: "who"}, {type: "text", text}],
  }, drawn ? "report" : "pi.harness.input", {author: {kind: "person", person: "owner"}, harness: drawn ? "drawn" : "input"});
  const work = (text: string, isError = false) => emit({
    role: "toolResult", toolName: "read", toolCallId: "work", isError, content: [{type: "text", text}],
  });
  const propose = (requirement?: string, summary = "done") => {
    const review = requirement && {verdict: "continue", reason: "gap", findings: [{requirement, evidence: "missing", nextStep: "check"}]};
    const call = {type: "toolCall", id: String(id), name: "goal_complete", arguments: {goal_id: "1", summary, review}};
    emit({role: "assistant", content: [call], usage: {totalTokens: 1}});
    emit({role: "toolResult", isError: false, toolName: call.name, toolCallId: call.id, content: []});
  };
  input("/goal Work");
  return {state, input, work, propose};
}

test("only fresh successful evidence clears a normalized repeated requirement", () => {
  for (const [text, failed, phase] of [["same", false, "paused"], ["  ", false, "paused"], ["new", true, "paused"], ["new", false, "working"]] as const) {
    const {state, work, propose} = replay();
    work("same");
    propose();
    propose("Linux support");
    work(text, failed);
    propose();
    propose(" Linux  SUPPORT ");
    assert.equal(state.goal?.phase, phase);
  }
});

test("continued work and review omit internal comparison keys and withheld requirements", () => {
  const {state, propose} = replay();
  propose();
  propose("private@example.test");
  const goal = state.goal!;
  assert.equal(goal.phase, "working");
  assert.match(goal.previous[0], /^[a-f0-9]{64}$/);
  assert.match(goalContext(goal).note, /Sensitive detail omitted/);
  for (const phase of ["working", "review"] as const) {
    if (phase === "review") propose();
    assert.equal(goal.phase, phase);
    const context = goalContext(goal);
    assert.ok(!("previous" in context));
    assert.doesNotMatch(JSON.stringify(context), /private@example\.test|[a-f0-9]{64}/);
    assert.ok(!context.proposal || !("model" in context.proposal));
  }
});

test("drawn inputs supersede reviews and exceptions without executing controls", () => {
  const {state, input, propose} = replay();
  propose();
  input("/goal stop", true);
  assert.equal(state.goal?.phase, "working");
  assert.equal(state.goal?.proposal, undefined);
  for (let i = 0; i < 2; i++) { propose(); propose("missing"); }
  input("/goal finish-unreviewed");
  assert.equal(state.goal?.offer, "owner");
  input("/goal finish-unreviewed confirm", true);
  input("/goal finish-unreviewed confirm");
  assert.equal(state.goal?.confirmed, undefined);
  assert.equal(state.goal?.offer, undefined);
  assert.equal(state.goal?.proposal, undefined);
});

test("an escaped proposal fits the confirmation tool and matches exactly", () => {
  const {state, input, propose} = replay();
  const summary = "[x] ".repeat(800).trim();
  assert.equal(display(summary).length, 4799);
  for (let i = 0; i < 2; i++) { propose(undefined, summary); propose("missing", summary); }
  input("/goal finish-unreviewed");
  const shown = goalContext(state.goal!).proposal!.summary;
  assert.ok(shown.length <= 4000 && shown.endsWith("…"));
  input("/goal finish-unreviewed confirm");
  assert.equal(goalContext(state.goal!).proposal!.summary, shown);
  propose(undefined, shown);
  assert.equal(state.goal?.phase, "complete");
});

test("confirmation and outcome context omit sensitive fields and internal keys", () => {
  const {state} = replay();
  const omitted = "[Sensitive detail omitted]";
  for (const phase of ["paused", "complete"] as const) {
    const context = goalContext({...state.goal!, phase, objective: "private@example.test", note: "authorization required",
      proposal: {model:"model", summary: "password prompt"}, previous: ["internal"]});
    assert.equal(context.objective, omitted);
    assert.equal(context.note, omitted);
    assert.equal(context.proposal?.summary, omitted);
    assert.ok(!("previous" in context));
  }
  const revision = "commit " + "a".repeat(40);
  assert.equal(display(revision), revision);
  assert.equal(display("a".repeat(40)), omitted);
});

test("seen evidence is cleared outside active goals", () => {
  const state: State = {};
  let id = 0;
  const emit = (message: object, kind = "message", data = {}) => apply(state, {
    id: ++id, conversationId: 1, kind, data, model: [{timestamp: id, ...message}],
  } as Parameters<typeof apply>[1], true);
  const work = (text: string) => emit({
    role: "toolResult", toolName: "read", toolCallId: "work", isError: false, content: [{type: "text", text}],
  });
  const input = (text: string) => emit({
    role: "user", content: [{type: "text", text: "who"}, {type: "text", text}],
  }, "pi.harness.input", {author: {kind: "person", person: "owner"}, harness: "input"});

  work("before goal");
  assert.equal(state.seen, undefined);
  input("/goal Work");
  work("during goal");
  assert.equal(state.seen?.size, 1);
  input("/goal pause");
  assert.equal(state.seen, undefined);
  work("while paused");
  assert.equal(state.seen, undefined);
  input("/goal resume");
  work("after resume");
  assert.equal(state.seen?.size, 1);
  input("/goal stop");
  assert.equal(state.seen, undefined);
  work("after stop");
  assert.equal(state.seen, undefined);
});

test("URL credential redaction omits username and password, and truncate avoids dangling surrogates or backslashes", () => {
  assert.equal(display("https://alice:s3cr3t@example.com/repo"), "https://[Sensitive detail omitted]/repo");
  assert.doesNotMatch(display("postgres://admin:p%40ss@db.local:5432/app"), /admin|p%40ss/);
  assert.doesNotMatch(display("http://alice:secret@[::1]:8080/path"), /alice|secret/);
  assert.equal(display("contact private@example.test"), "contact [Sensitive detail omitted]");

  const surrogateStr = "a".repeat(SUMMARY_LIMIT - 2) + "\u{1F600}tail";
  const cutSurrogate = truncate(surrogateStr);
  assert.ok(cutSurrogate.length <= SUMMARY_LIMIT && cutSurrogate.endsWith("…"));
  assert.ok(!/[\uD800-\uDBFF]$/.test(cutSurrogate.slice(0, -1)));

  const escapeStr = "a".repeat(SUMMARY_LIMIT - 2) + "\\[tail";
  const cutEscape = truncate(escapeStr);
  assert.ok(cutEscape.length <= SUMMARY_LIMIT && cutEscape.endsWith("…"));
  assert.ok(!cutEscape.slice(0, -1).endsWith("\\"));
});
