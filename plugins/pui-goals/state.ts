import type { AssistantMessage, EntryRecord, ToolCall } from "@earendil-works/pi-roam/v1/worker";
import { confirmationSummary, display, freshEvidence, requirement, truncate } from "./evidence.ts";

export type GoalConfig = {
  completionReview: { enabled: boolean };
  completionSummary: { enabled: boolean };
  continuationLimits: {
    noProgressTurns: number;
    automaticTurns: number | null;
  };
};

export const DEFAULT_GOAL_CONFIG: GoalConfig = {
  completionReview: { enabled: true },
  completionSummary: { enabled: true },
  continuationLimits: { noProgressTurns: 3, automaticTurns: null },
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function parseGoalConfig(value: unknown): GoalConfig {
  if (!isPlainObject(value)) throw Error("Invalid pi-goal.json: expected a JSON object");
  let reviewEnabled = DEFAULT_GOAL_CONFIG.completionReview.enabled;
  if (value.completionReview !== undefined) {
    if (!isPlainObject(value.completionReview)) {
      throw Error("Invalid pi-goal.json: completionReview must be an object");
    }
    if (value.completionReview.enabled !== undefined) {
      if (typeof value.completionReview.enabled !== "boolean") {
        throw Error("Invalid pi-goal.json: completionReview.enabled must be a boolean");
      }
      reviewEnabled = value.completionReview.enabled;
    }
  }
  let summaryEnabled = DEFAULT_GOAL_CONFIG.completionSummary.enabled;
  if (value.completionSummary !== undefined) {
    if (!isPlainObject(value.completionSummary)) {
      throw Error("Invalid pi-goal.json: completionSummary must be an object");
    }
    if (value.completionSummary.enabled !== undefined) {
      if (typeof value.completionSummary.enabled !== "boolean") {
        throw Error("Invalid pi-goal.json: completionSummary.enabled must be a boolean");
      }
      summaryEnabled = value.completionSummary.enabled;
    }
  }
  let noProgressTurns = DEFAULT_GOAL_CONFIG.continuationLimits.noProgressTurns;
  let automaticTurns: number | null = DEFAULT_GOAL_CONFIG.continuationLimits.automaticTurns;
  if (value.continuationLimits !== undefined) {
    if (!isPlainObject(value.continuationLimits)) {
      throw Error("Invalid pi-goal.json: continuationLimits must be an object");
    }
    if (value.continuationLimits.noProgressTurns !== undefined) {
      const n = value.continuationLimits.noProgressTurns;
      if (typeof n !== "number" || !Number.isSafeInteger(n) || n < 1) {
        throw Error("Invalid pi-goal.json: continuationLimits.noProgressTurns must be a positive integer");
      }
      noProgressTurns = n;
    }
    if (value.continuationLimits.automaticTurns !== undefined) {
      const a = value.continuationLimits.automaticTurns;
      if (a !== null && (typeof a !== "number" || !Number.isSafeInteger(a) || a < 1)) {
        throw Error("Invalid pi-goal.json: continuationLimits.automaticTurns must be null or a positive integer");
      }
      automaticTurns = a;
    }
  }
  return {
    completionReview: { enabled: reviewEnabled },
    completionSummary: { enabled: summaryEnabled },
    continuationLimits: { noProgressTurns, automaticTurns },
  };
}

export const COMPLETE = "goal_complete";
type Proposal = { summary: string; model: string };
type Review = {
  verdict: "accept" | "continue" | "blocked" | "inconclusive";
  reason: string;
  findings: { requirement: string; evidence: string; nextStep: string }[];
};
export type Goal = {
  id: string;
  objective: string;
  phase: "working" | "review" | "paused" | "stopped" | "complete";
  blocked?: boolean;
  spent: number;
  budget?: number;
  idle: number;
  autoTurns?: number;
  rejects: number;
  invalid: number;
  previous: string[];
  proposal?: Proposal;
  note: string;
  reviewed: boolean;
  report: boolean;
  limits: GoalConfig["continuationLimits"];
  offer?: string;
  confirmed?: boolean;
  eligible?: boolean;
};

export type State = {
  seen?: Set<string>;
  goal?: Goal;
  notice?: string;
  pending?: { call: ToolCall; model: string };
  waiting?: string[];
  restricted?: string;
  lock?: boolean;
};

function noProgressReason(limit: number): string {
  return limit === 3 ? "Three turns without progress." : `${limit} turns without progress.`;
}

function pause(g: Goal, reason: string, blocked = false) {
  g.blocked = blocked;
  g.phase = "paused";
  g.note = reason;
}

function control(s: State, text: string, id: number, person: string, witnessed: boolean, config: GoalConfig) {
  const g = s.goal;
  const offer = g?.offer;
  if (g) {
    delete g.offer;
    delete g.confirmed;
  }
  s.lock = false;
  s.notice = undefined;
  if (!/^\/goal(?:\s|$)/.test(text)) {
    if (g?.phase === "review") {
      g.phase = "working";
      g.note = "New input. Recheck the evidence and propose again.";
    }
    if (g) delete g.proposal;
    return;
  }
  const command = text.slice(5).trim();
  s.lock = g?.phase !== "working" && g?.phase !== "review";
  if (!command || command === "status") {
    s.notice = !g ? "No goal. Send /goal followed by an objective." :
      s.lock ? "Report goal status only." : "Report goal status and continue.";
    return;
  }
  const error = (reason: string) => { s.notice = reason; };
  if (command === "stop" || command === "pause") {
    if (!g || g.phase === "complete" || g.phase === "stopped") return error("No open goal.");
    pause(g, "Paused by user.");
    s.lock = true;
    delete g.proposal;
    if (command === "stop") Object.assign(g, {phase: "stopped", note: "Stopped by user."});
    return;
  }
  if (command === "resume") {
    if (g?.phase !== "paused") return error("No paused goal.");
    if (g.budget && g.spent >= g.budget) return error("Increase the budget first using /goal edit --tokens N.");
    Object.assign(g, {phase: "working", rejects: 0, invalid: 0, previous: [], idle: 0, autoTurns: 0, note: ""});
    delete g.proposal;
    s.lock = false;
    return;
  }
  if (command.startsWith("finish-unreviewed")) {
    if (!g?.proposal || g.phase !== "paused") return error("No eligible paused proposal.");
    if (command === "finish-unreviewed" && witnessed && g.eligible) {
      g.offer = person;
      return error("Show the objective, proposal and pause reason with sensitive details withheld. Ask for /goal finish-unreviewed confirm to finish without review approval.");
    }
    if (command === "finish-unreviewed confirm" && witnessed && offer === person) {
      g.confirmed = true;
      return error("Record the user's explicit exception with a single goal_complete call repeating the proposal without review.");
    }
    return error("Confirmation unavailable or expired.");
  }
  const edit = /^edit(?:\s|$)/.test(command);
  const open = g && g.phase !== "complete" && g.phase !== "stopped";
  if (edit && !open) return error("No open goal to edit.");
  if (!edit && open) return error("Use /goal edit or stop the current goal.");
  let objective = edit ? command.slice(4).trim() : command;
  let budget = edit ? g?.budget : undefined;
  let reviewed = edit ? g!.reviewed : config.completionReview.enabled;
  let report = edit ? g!.report : config.completionSummary.enabled;
  while (objective.startsWith("--")) {
    const match = /^--tokens\s+(\d+)([km]?)(?:\s+|$)/i.exec(objective);
    if (match) {
      budget = Number(match[1]) * (match[2] ? match[2].toLowerCase() === "k" ? 1000 : 1000000 : 1);
      if (!Number.isSafeInteger(budget) || budget <= 0) return error("Invalid token budget.");
      objective = objective.slice(match[0].length);
    } else if (/^--no-review(?:\s+|$)/.test(objective)) {
      reviewed = false;
      objective = objective.slice(11).trimStart();
    } else if (/^--review(?:\s+|$)/.test(objective)) {
      reviewed = true;
      objective = objective.slice(8).trimStart();
    } else if (/^--no-report(?:\s+|$)/.test(objective)) {
      report = false;
      objective = objective.slice(11).trimStart();
    } else if (/^--report(?:\s+|$)/.test(objective)) {
      report = true;
      objective = objective.slice(8).trimStart();
    } else return error("Invalid goal option or budget.");
  }
  if (!objective && edit) objective = g!.objective;
  if (!objective) return error("Supply an objective.");
  const next: Goal = {
    id: String(id), objective, budget, reviewed, report, spent: edit ? g!.spent : 0,
    limits: edit ? g!.limits : config.continuationLimits,
    phase: edit && g!.phase === "paused" ? "paused" : "working",
    idle: 0, autoTurns: edit ? (g!.autoTurns ?? 0) : 0, rejects: 0, previous: [], invalid: 0, note: "",
  };
  if (budget && next.spent >= budget) pause(next, "Token budget reached.");
  s.goal = next;
  s.lock = next.phase !== "working";
  if (!edit || next.phase !== "working") s.seen = undefined;
}

function invalid(g: Goal) {
  if (++g.invalid >= 2) pause(g, "Two invalid verdicts.");
  else g.note = "Invalid verdict. One retry remains.";
}

function result(g: Goal, call: ToolCall, model: string) {
  const {summary, review} = call.arguments as {summary: string; review?: Review};
  if (g.confirmed || !g.reviewed || review?.verdict === "accept") {
    g.phase = "complete";
    g.note = g.confirmed ? "Finished by user without review approval." : review?.reason ?? "Review disabled.";
    delete g.confirmed;
    delete g.offer;
    return;
  }
  if (!review) {
    g.proposal = {summary, model};
    g.phase = "review";
    g.invalid = 0;
    g.note = "";
    return;
  }
  const issues = review.findings.map(f => requirement(f.requirement));
  const reason = truncate([display(review.reason), ...review.findings.map(f =>
    [f.requirement, f.evidence, f.nextStep].map(display).join(" / "))].join("\n"));
  if (review.verdict !== "continue") return pause(g, reason, review.verdict === "blocked");
  if (++g.rejects >= 3 || issues.some(issue => g.previous.includes(issue))) return pause(g, reason);
  g.previous = issues;
  g.phase = "working";
  g.note = reason;
  delete g.proposal;
}

export function assistant(s: State, message: AssistantMessage) {
  const g = s.goal;
  const calls = message.content.filter(c => c.type === "toolCall");
  const call = calls[0];
  const model = JSON.stringify([message.provider, message.model]);
  s.pending = undefined;
  s.waiting = undefined;
  s.restricted = undefined;
  if (calls.some(c => c.name === COMPLETE)) s.restricted = "Call goal_complete alone for an active goal.";
  if (!g) {
    if (s.lock) s.restricted = "Goal control response only.";
    return;
  }
  if (s.lock && !g.confirmed) {
    s.restricted = "Goal control response only. No tools.";
    return;
  }
  s.notice = undefined;
  if (g.phase !== "working" && g.phase !== "review" && !g.confirmed) return;
  if (message.stopReason === "error" || message.stopReason === "aborted") {
    s.restricted = "Interrupted.";
    return pause(g, s.restricted);
  }
  if (!g.confirmed) {
    g.spent += message.usage.totalTokens;
    if (g.budget && g.spent >= g.budget) {
      s.restricted = "Token budget reached.";
      s.lock = true;
      return pause(g, s.restricted);
    }
  }
  const reviewing = g.phase === "review";
  if (reviewing && g.proposal?.model !== model) {
    s.restricted = "Model changed during review.";
    s.lock = true;
    return pause(g, s.restricted);
  }
  if (reviewing || g.confirmed) s.restricted = "Only the requested verdict may run.";
  if (!reviewing && !g.confirmed && calls.length) s.waiting = calls.map(c => c.id);
  if (calls.length === 1 && call.name === COMPLETE && call.arguments.goal_id === g.id &&
      typeof call.arguments.summary === "string" && call.arguments.summary.trim() &&
      (reviewing === (call.arguments.review !== undefined)) &&
      (!g.proposal || call.arguments.summary === (g.confirmed ? confirmationSummary(g.proposal.summary) : g.proposal.summary)) &&
      (!reviewing || !message.content.some(c => c.type === "text" && c.text.trim()))) {
    s.pending = {call, model};
    return;
  }
  if (reviewing) {
    invalid(g);
    if (g.invalid >= 2) s.lock = true;
  } else if (!calls.length && !g.confirmed) {
    const { noProgressTurns, automaticTurns } = g.limits;
    g.autoTurns = (g.autoTurns ?? 0) + 1;
    if (++g.idle >= noProgressTurns) {
      pause(g, noProgressReason(noProgressTurns));
    } else if (automaticTurns !== null && g.autoTurns >= automaticTurns) {
      pause(g, "Automatic turn limit reached.");
      s.lock = true;
    }
  }
}

function syncSeen(s: State) {
  const g = s.goal;
  if (!g || (g.phase !== "working" && g.phase !== "review")) s.seen = undefined;
}

// Replay only committed entries from this conversation. Compaction changes the model context, not the ledger.
export function apply(s: State, entry: EntryRecord, witnessed = false, config: GoalConfig = DEFAULT_GOAL_CONFIG) {
  const data = entry.data as {author?: {kind: string; person: string}; chat?: unknown; harness?: string} | undefined;
  for (const m of entry.model ?? []) {
    if (m.role === "user" && (entry.kind === "pi.harness.input" || data?.harness === "drawn")) {
      s.pending = undefined;
      s.waiting = undefined;
      const block = Array.isArray(m.content) && m.content[data?.chat ? 2 : 1];
      if (data?.harness !== "drawn" && data?.author?.kind === "person" && block && block.type === "text") {
        control(s, block.text.trim(), entry.id, data.author.person, witnessed, config);
      } else if (s.goal) {
        s.notice = undefined;
        delete s.goal.offer;
        delete s.goal.confirmed;
        delete s.goal.proposal;
        if (s.goal.phase === "review") s.goal.phase = "working";
      }
    }
    if (m.role === "assistant") assistant(s, m);
    syncSeen(s);
    const g = s.goal;
    if (m.role !== "toolResult") continue;
    if (!g) continue;
    const fresh = g.phase === "working" && !m.isError && m.toolName !== COMPLETE && freshEvidence(s.seen ??= new Set(), m.content);
    // Count a failed assistant round once, only after every sibling has failed.
    if (s.waiting?.includes(m.toolCallId)) {
      if (!m.isError) s.waiting = undefined;
      else {
        s.waiting.splice(s.waiting.indexOf(m.toolCallId), 1);
        if (!s.waiting.length && ++g.idle >= g.limits.noProgressTurns) {
          pause(g, noProgressReason(g.limits.noProgressTurns));
          s.lock = true;
        }
      }
    }
    if (!m.isError && m.toolName === COMPLETE && g.proposal &&
        (m.details as {exceptionFor?: string} | undefined)?.exceptionFor === g.id) {
      g.phase = "complete";
      g.note = "Finished by user without review approval.";
      delete g.confirmed;
      s.pending = undefined;
      s.notice = undefined;
      s.lock = true;
      syncSeen(s);
      continue;
    }
    if (s.pending && m.toolCallId === s.pending.call.id && m.toolName === COMPLETE) {
      if (!m.isError) {
        result(g, s.pending.call, s.pending.model);
        if (g.phase === "review") g.eligible = witnessed;
      } else if (g.phase === "review") invalid(g);
      s.lock = g.phase === "complete" || g.phase === "paused";
      s.pending = undefined;
    } else if (g.phase === "working" && !m.isError && m.toolName !== COMPLETE) {
      if (fresh) g.previous = [];
      g.idle = 0;
    }
    syncSeen(s);
  }
}
