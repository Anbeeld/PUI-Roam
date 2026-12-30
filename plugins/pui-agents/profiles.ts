import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import type { Context } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { basename, join } from "node:path";

export type LockableField = "model" | "thinking" | "tools";
export type LockDeclaration = true | LockableField[];

export interface AgentProfile {
  name: string;
  displayName?: string;
  description: string;
  tools: string[];
  model?: string;
  thinking?: string;
  promptMode: "append" | "replace";
  systemPrompt: string;
  locked?: LockDeclaration;
  enabled: boolean;
  source: "global" | "instance" | "project" | "builtin";
}

export const DEFAULT_CUSTOM_TOOLS = ["read", "pui_files", "load_skill", "bash", "edit", "write"] as const;

const THINKING_LEVELS = new Set(["off", "minimal", "low", "medium", "high", "xhigh", "max"]);
const LOCKABLE_FIELDS = new Set<LockableField>(["model", "thinking", "tools"]);
const PROFILE_NAME_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const KEY_LINE = /^([A-Za-z0-9_-]+):(?:[ \t]*(.*))?$/;
const MAX_PROFILE_BYTES = 64 * 1024;

export function isFieldLocked(profile: AgentProfile, field: LockableField): boolean {
  if (profile.locked === true) return true;
  return Array.isArray(profile.locked) && profile.locked.includes(field);
}

function unquoteScalar(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    try {
      return String(JSON.parse(trimmed));
    } catch {
      return trimmed.slice(1, -1);
    }
  }
  if (trimmed.length >= 2 && trimmed.startsWith("'") && trimmed.endsWith("'")) {
    return trimmed.slice(1, -1).replaceAll("''", "'");
  }
  return trimmed.replace(/\s+#.*$/, "").trim();
}

function parseInlineArray(raw: string): string[] | undefined {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return undefined;
  const inner = trimmed.slice(1, -1).trim();
  if (!inner) return [];
  const items: string[] = [];
  let current = "";
  let quote: '"' | "'" | null = null;
  for (let i = 0; i < inner.length; i++) {
    const ch = inner[i]!;
    if (quote) {
      if (ch === "\\" && quote === '"' && i + 1 < inner.length) {
        current += ch + inner[++i]!;
      } else if (ch === quote) {
        current += ch;
        quote = null;
      } else {
        current += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === ",") {
      const value = unquoteScalar(current);
      if (value) items.push(value);
      current = "";
    } else {
      current += ch;
    }
  }
  const tail = unquoteScalar(current);
  if (tail) items.push(tail);
  return items;
}

function parseFrontmatter(content: string): { fields: Map<string, string | string[]>; body: string } {
  const normalized = content.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const fields = new Map<string, string | string[]>();
  if (!normalized.startsWith("---\n") && normalized !== "---") {
    return { fields, body: normalized };
  }
  const end = normalized.indexOf("\n---", 3);
  if (end === -1) return { fields, body: normalized };
  const afterClose = normalized.indexOf("\n", end + 4);
  const body = afterClose === -1 ? "" : normalized.slice(afterClose + 1);
  const lines = normalized.slice(4, end).split("\n");

  for (let i = 0; i < lines.length; i++) {
    const match = KEY_LINE.exec(lines[i]!);
    if (!match) continue;
    const key = match[1]!;
    const first = (match[2] ?? "").trim();
    const under: string[] = [];
    while (i + 1 < lines.length && (/^[ \t]+/.test(lines[i + 1]!) || lines[i + 1]!.trim() === "")) {
      under.push(lines[++i]!);
    }

    if (!first && under.some((line) => /^\s*-\s+/.test(line))) {
      const list = under
        .map((line) => /^\s*-\s+(.*)$/.exec(line)?.[1])
        .filter((item): item is string => item !== undefined)
        .map((item) => unquoteScalar(item))
        .filter(Boolean);
      fields.set(key, list);
      continue;
    }

    if (/^[|>][+-]?\d*$/.test(first)) {
      const literal = first.startsWith("|");
      const indents = under.filter((line) => line.trim() !== "").map((line) => /^\s*/.exec(line)![0].length);
      const indent = indents.length ? Math.min(...indents) : 0;
      const stripped = under.map((line) => line.slice(indent));
      const value = (literal ? stripped.join("\n") : stripped.map((line) => (line === "" ? "\n" : line)).join(" ")).trim();
      fields.set(key, value);
      continue;
    }

    const inlineList = parseInlineArray(first);
    if (inlineList !== undefined) {
      fields.set(key, inlineList);
      continue;
    }

    const joined = [first, ...under.map((line) => line.trim())].filter(Boolean).join(" ");
    fields.set(key, unquoteScalar(joined));
  }

  return { fields, body };
}

function parseBool(value: string | string[] | undefined): boolean | undefined {
  if (typeof value !== "string") return undefined;
  const lower = value.toLowerCase();
  if (lower === "true") return true;
  if (lower === "false") return false;
  return undefined;
}

function parseList(value: string | string[] | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const items = Array.isArray(value)
    ? value.map((item) => item.trim()).filter(Boolean)
    : value.split(",").map((item) => item.trim()).filter(Boolean);
  if (items.length === 0) return [];
  if (items.length === 1 && items[0]!.toLowerCase() === "none") return [];
  return items;
}

function parseLocked(value: string | string[] | undefined): LockDeclaration | undefined {
  const boolVal = parseBool(value);
  if (boolVal !== undefined) return boolVal ? true : undefined;
  const items = parseList(value);
  if (!items || items.length === 0) return undefined;
  const locked = items.filter((item): item is LockableField => LOCKABLE_FIELDS.has(item as LockableField));
  return locked.length > 0 ? locked : undefined;
}

function nonEmptyString(value: string | string[] | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return trimmed || undefined;
}

export function parseProfileMarkdown(
  name: string,
  content: string,
  source: AgentProfile["source"],
): AgentProfile {
  const { fields, body } = parseFrontmatter(content);
  const tools = parseList(fields.get("tools")) ?? [...DEFAULT_CUSTOM_TOOLS];
  const rawThinking = nonEmptyString(fields.get("thinking"));
  const thinking = rawThinking && THINKING_LEVELS.has(rawThinking) ? rawThinking : undefined;
  const promptMode = nonEmptyString(fields.get("prompt_mode")) === "replace" ? "replace" : "append";
  const enabled = parseBool(fields.get("enabled")) !== false;
  return {
    name,
    displayName: nonEmptyString(fields.get("display_name")),
    description: nonEmptyString(fields.get("description")) ?? name,
    tools,
    model: nonEmptyString(fields.get("model")),
    thinking,
    promptMode,
    systemPrompt: body.trim(),
    locked: parseLocked(fields.get("locked")),
    enabled,
    source,
  };
}

function statSafe(path: string) {
  return lstatSync(path, { throwIfNoEntry: false });
}

function loadFromDir(
  dir: string | undefined,
  source: AgentProfile["source"],
  profiles: Map<string, AgentProfile>,
): void {
  if (!dir) return;
  const dirStat = statSafe(dir);
  if (!dirStat || dirStat.isSymbolicLink() || !dirStat.isDirectory()) return;
  let files: string[];
  try {
    files = readdirSync(dir).filter((file) => file.endsWith(".md")).sort((a, b) => a.localeCompare(b, "en"));
  } catch {
    return;
  }
  for (const file of files) {
    const name = basename(file, ".md");
    if (!PROFILE_NAME_RE.test(name) || name.toLowerCase() === "main") continue;
    const fullPath = join(dir, file);
    const info = statSafe(fullPath);
    if (!info || info.isSymbolicLink() || !info.isFile() || info.size > MAX_PROFILE_BYTES) continue;
    let content: string;
    try {
      content = readFileSync(fullPath, "utf8");
    } catch {
      continue;
    }
    addProfile(profiles, parseProfileMarkdown(name, content, source));
  }
}

function addProfile(profiles: Map<string, AgentProfile>, profile: AgentProfile) {
  for (const existing of profiles.keys()) {
    if (existing.toLowerCase() === profile.name.toLowerCase()) {
      profiles.delete(existing);
      break;
    }
  }
  profiles.set(profile.name, profile);
}

// Project paths belong to the execution machine, which can differ from the worker host.
async function loadProjectProfiles(env: ExecutionEnv, profiles: Map<string, AgentProfile>, ctx: Context) {
  const root = await env.canonicalPath(env.cwd, ctx);
  if (!root.ok) return;
  const dir = await env.joinPath([root.value, ".pi", "agents"], ctx);
  if (!dir.ok) return;
  const canonical = await env.canonicalPath(dir.value, ctx);
  if (!canonical.ok || canonical.value !== dir.value) return;
  const directory = await env.openDirReader(dir.value, ctx);
  if (!directory.ok) return;
  const files: string[] = [];
  try {
    while (true) {
      const page = await directory.value.next(64, ctx);
      if (!page.ok) return;
      for (const item of page.value.entries) {
        if (item.kind === "file" && item.name.endsWith(".md")) files.push(item.name);
      }
      if (page.value.done) break;
    }
  } finally {
    await directory.value.close(ctx);
  }
  for (const file of files.sort((a, b) => a.localeCompare(b, "en"))) {
    const name = file.slice(0, -3);
    if (!PROFILE_NAME_RE.test(name) || name.toLowerCase() === "main") continue;
    const path = await env.joinPath([dir.value, file], ctx);
    if (!path.ok) continue;
    const reader = await env.openBinaryReader(path.value, { noFollow: true }, ctx);
    if (!reader.ok) continue;
    try {
      const bytes = await reader.value.read(0, MAX_PROFILE_BYTES + 1, ctx);
      if (!bytes.ok || bytes.value.byteLength > MAX_PROFILE_BYTES) continue;
      addProfile(profiles, parseProfileMarkdown(name, new TextDecoder().decode(bytes.value), "project"));
    } finally {
      await reader.value.close(ctx);
    }
  }
}

export function defaultGlobalAgentsDir(): string {
  const agentDir = process.env.PI_CODING_AGENT_DIR || join(homedir(), ".pi", "agent");
  return join(agentDir, "agents");
}

export async function loadCustomProfiles(options: {
  env?: ExecutionEnv;
  configDir?: string;
  globalDir?: string;
}, ctx: Context): Promise<Map<string, AgentProfile>> {
  const profiles = new Map<string, AgentProfile>();
  loadFromDir(options.globalDir ?? defaultGlobalAgentsDir(), "global", profiles);
  if (options.configDir) loadFromDir(join(options.configDir, "agents"), "instance", profiles);
  if (options.env) await loadProjectProfiles(options.env, profiles, ctx);
  return profiles;
}

const local = ["read", "pui_files", "bash", "load_skill"];
const builtin = { source:"builtin", enabled:true, promptMode:"replace", systemPrompt:"" } as const;
const builtins: AgentProfile[] = [
  { ...builtin, name:"explorer", tools:[...local, "pui_web"],
    description:"Inspect code, Git and web sources and run read-only checks. Specify inputs, sources and coverage." },
  { ...builtin, name:"worker", tools:[...local, "edit", "write"],
    description:"Execute scoped local work, including edits, builds and tests. Specify owned files, constraints and validation." },
];

export type Profiles = ReadonlyMap<string, AgentProfile>;

function catalog(profiles?: Profiles) {
  const entries = new Map(builtins.map(profile => [profile.name, profile]));
  for (const profile of profiles?.values() ?? []) entries.set(profile.name.toLowerCase(), profile);
  return [...entries.values()].filter(profile => profile.enabled);
}

export function findProfile(key: string, profiles?: Profiles) {
  const lower = key.toLowerCase();
  return (profiles && [...profiles.values()].find(p => p.name.toLowerCase() === lower))
    ?? builtins.find(p => p.name === lower);
}

export function resolveProfile(key: unknown, profiles?: Profiles): AgentProfile {
  if (typeof key !== "string" || !key.trim()) throw Error("A subagent profile is required");
  const profile = findProfile(key, profiles);
  if (!profile) {
    const available = catalog(profiles).map(p => p.name).join(", ") || "none";
    throw Error(`Unknown or unavailable subagent profile "${key}". Available profiles: ${available}`);
  }
  if (!profile.enabled) throw Error(`Subagent profile "${profile.name}" is disabled`);
  return profile;
}

export function formatProfilesSection(profiles?: Profiles): string {
  const lines = ["Available subagent profiles (use the exact key, case-insensitive):"];
  for (const profile of catalog(profiles)) {
    const toolText = profile.tools.length > 0 ? profile.tools.join(", ") : "none";
    lines.push(`- ${profile.name}: ${profile.description} (tools: ${toolText})`);
  }
  if (lines.length === 1) lines.push("None enabled. Do not spawn.");
  return lines.join("\n");
}
