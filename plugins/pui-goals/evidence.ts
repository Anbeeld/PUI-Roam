import { createHash } from "node:crypto";
import type { Goal } from "./state.ts";

function digest(text: string) {
  return createHash("sha256").update(text).digest("hex");
}

export function requirement(text: string) {
  return digest(text.trim().replace(/\s+/gu, " ").toLowerCase());
}

export function freshEvidence(seen: Set<string>, content: readonly { type: string; text?: string; data?: string }[]) {
  const value = content.map(part => part.type === "text" ? part.text?.trim() :
    part.type === "image" ? part.data : "").filter(Boolean).join("\n");
  if (!value) return false;
  const id = digest(value);
  if (seen.has(id)) return false;
  seen.add(id);
  return true;
}

// Port PUI's display rules. A value can precede its label, so withhold ambiguous fields in full.
function safeGitPrefix(prefix: string) {
  return /^\s*(?:(?:check|checked|test|tested|verify|verified)\s+)?(?:commit|revision|sha)\s*[:=]?\s+(?:[a-f0-9]{40}|[a-f0-9]{64})[.,;:]?\s+$/iu.test(prefix) ? prefix : "";
}

export function display(value: string) {
  const omitted = "[Sensitive detail omitted]";
  const text = value.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim().replace(/[<>\[\]`]/gu, character => "\\" + character)
    .replace(/[^\s:/?#]+:[^\s/?#@]*@(?:[\w.-]+|\\?\[[0-9a-f:.]+\\?\])/gu, omitted)
    .replace(/[\w+.-]+@[\w.-]+/gu, omitted);
  const marker = text.match(/password|passphrase|secret|authorization|api[ _-]?key|access[ _-]?token|private[ _-]?key|bearer|cookie|credential|tokens?\b(?!\s+budget\b)/iu);
  if (marker) {
    const assignment = /^\s*[:=]/u.test(text.slice(marker.index! + marker[0].length));
    return assignment ? safeGitPrefix(text.slice(0, marker.index)) + omitted : omitted;
  }
  return text.replace(/[a-z0-9_-]{32,}/giu, (id, index) =>
    /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/iu.test(id) && /\b(?:commit|revision|sha)\s*[:=]?\s+$/iu.test(text.slice(0, index))
      ? id : omitted);
}

export const SUMMARY_LIMIT = 4000;

export function truncate(text: string, limit = SUMMARY_LIMIT) {
  if (text.length <= limit) return text;
  return text.slice(0, limit - 1).replace(/[\uD800-\uDBFF\\]$/, "") + "…";
}

export function confirmationSummary(summary: string) {
  return truncate(display(summary) || "[No visible summary]");
}

export function goalContext(g: Goal) {
  const active = g.phase === "working" || g.phase === "review";
  return {
    id: g.id, phase: g.phase, spent: g.spent, budget: g.budget, reviewed: g.reviewed,
    objective: active ? g.objective : display(g.objective), note: active ? g.note : display(g.note),
    proposal: g.proposal && {summary: active ? g.proposal.summary : confirmationSummary(g.proposal.summary)},
  };
}
