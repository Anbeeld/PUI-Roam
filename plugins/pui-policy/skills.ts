import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { arr, obj, opt, str, union } from "@earendil-works/pi-roam/v1";
import type { Message } from "@earendil-works/pi-roam/v1/worker";
import { defineTool } from "@earendil-works/pi-roam/v1/worker/harness";
import { unescapeXml } from "./policy.ts";

export const MAX_OUTPUT_BYTES = 50 * 1024;
export const MAX_OUTPUT_LINES = 2000;

export const EXTRA_SKILL_ROOT_NAMES = [".claude", ".github", ".gemini", ".codex"] as const;

export const LOAD_SKILL_HINT = "Use the load_skill tool to load a skill or its reference files.";

export const LOAD_SKILL_DESCRIPTION =
  "Use instead of `read` for skill instructions and Markdown references. Exact `name` alone returns SKILL.md, its directory and reference filenames. Pass `reference` as one listed filename or relative path inside the skill folder, or an array. Includes the parent skill if absent from context. Repeated requests return an already-loaded notice.";

export interface DiscoveredSkill {
  name: string;
  description: string;
  filePath: string;
  baseDir: string;
  disableModelInvocation: boolean;
  source: "prompt" | "repo";
}

export interface LoaderDetails {
  puiSkillLoader: 1;
  kind: "skill" | "reference";
  skill: string;
  reference?: string;
  references?: string[];
  includesSkill?: boolean;
  baseDir?: string;
  containsContent: boolean;
}

const KEY_LINE = /^([A-Za-z0-9_-]+):(?:[ \t]+(.*))?$/;
const TRUE_VALUES = new Set(["true", "True", "TRUE"]);

function closingQuote(whole: string): number {
  let at = 1;
  while (at < whole.length && !(whole[at] === "'" && whole[at + 1] !== "'")) {
    at += whole[at] === "'" ? 2 : 1;
  }
  return at;
}

function doubleQuoted(whole: string): string {
  let at = 1;
  while (at < whole.length && whole[at] !== '"') {
    at += whole[at] === "\\" ? 2 : 1;
  }
  const inner = whole.slice(1, at);
  try {
    return JSON.parse(`"${inner}"`);
  } catch {
    return inner;
  }
}

function blockValue(literal: boolean, under: readonly string[]): string {
  const indents = under.filter((line) => line.trim() !== "").map((line) => /^\s*/.exec(line)![0].length);
  const indent = indents.length > 0 ? Math.min(...indents) : 0;
  const lines = under.map((line) => line.slice(indent));
  return (literal ? lines.join("\n") : lines.map((line) => (line === "" ? "\n" : line)).join(" ")).trim();
}

function fieldValue(first: string, under: readonly string[]): string {
  if (/^[|>][+-]?\d*$/.test(first)) return blockValue(first.startsWith("|"), under);
  const whole = [first, ...under.map((line) => line.trim())].filter((part) => part !== "").join(" ");
  if (whole.startsWith('"')) return doubleQuoted(whole);
  if (whole.startsWith("'")) return whole.slice(1, closingQuote(whole)).replaceAll("''", "'");
  return whole.replace(/\s+#.*$/, "");
}

export function parseSkillFrontmatter(text: string): {
  name: string | undefined;
  description: string | undefined;
  disableModelInvocation: boolean;
} {
  const normalizedText = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  const end = normalizedText.startsWith("---") ? normalizedText.indexOf("\n---", 3) : -1;
  if (end === -1) return { name: undefined, description: undefined, disableModelInvocation: false };
  const fields = new Map<string, string>();
  const lines = normalizedText.slice(4, end).split("\n");
  for (let at = 0; at < lines.length; at++) {
    const match = KEY_LINE.exec(lines[at]!);
    if (!match) continue;
    const under: string[] = [];
    while (at + 1 < lines.length && /^(\s|$)/.test(lines[at + 1]!)) under.push(lines[++at]!);
    fields.set(match[1]!, fieldValue((match[2] ?? "").trim(), under));
  }
  const nonEmpty = (value: string | undefined) => (value === undefined || value.trim() === "" ? undefined : value);
  return {
    name: nonEmpty(fields.get("name")),
    description: nonEmpty(fields.get("description")),
    disableModelInvocation: TRUE_VALUES.has(fields.get("disable-model-invocation") ?? ""),
  };
}

export function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

function lstatOrUndefined(file: string) {
  return lstatSync(file, { throwIfNoEntry: false });
}

function isSamePath(left: string, right: string): boolean {
  const rel = relative(left, right);
  return rel === "";
}

export function discoverRepoSkillRoots(cwd: string): string[] {
  if (!cwd || !existsSync(cwd)) return [];
  const homes = [process.env.HOME, process.env.USERPROFILE, homedir()]
    .filter((value): value is string => Boolean(value))
    .map((home) => (existsSync(home) ? realpathSync(home) : resolve(home)));
  let dir: string;
  try {
    dir = realpathSync(cwd);
  } catch {
    return [];
  }
  const ancestors: string[] = [];
  for (;;) {
    if (homes.some((home) => isSamePath(home, dir))) return [];
    ancestors.push(dir);
    const git = lstatOrUndefined(join(dir, ".git"));
    if (git?.isDirectory() || git?.isFile()) break;
    const parent = dirname(dir);
    if (dir === parent) return [];
    dir = parent;
  }
  const roots: string[] = [];
  for (const ancestor of ancestors) {
    for (const name of EXTRA_SKILL_ROOT_NAMES) {
      const baseDir = join(ancestor, name);
      const root = join(baseDir, "skills");
      if (lstatOrUndefined(baseDir)?.isDirectory() && lstatOrUndefined(root)?.isDirectory()) {
        roots.push(root);
      }
    }
  }
  return roots;
}

function collectSkillFiles(root: string): string[] {
  const files: string[] = [];
  const visit = (dir: string) => {
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en"));
    } catch {
      return;
    }
    const skill = entries.find((entry) => entry.name === "SKILL.md");
    if (skill) {
      const file = join(dir, skill.name);
      const stat = lstatOrUndefined(file);
      if (skill.isFile() && stat?.isFile() && !stat.isSymbolicLink() && stat.nlink === 1) {
        files.push(file);
      }
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || entry.name.startsWith(".") || entry.name === "node_modules") {
        continue;
      }
      visit(join(dir, entry.name));
    }
  };
  visit(root);
  return files;
}

export function discoverRepoSkills(cwd: string): DiscoveredSkill[] {
  const roots = discoverRepoSkillRoots(cwd);
  const skills: DiscoveredSkill[] = [];
  const seen = new Set<string>();
  for (const root of roots) {
    for (const filePath of collectSkillFiles(root)) {
      let text: string;
      try {
        text = readFileSync(filePath, "utf8");
      } catch {
        continue;
      }
      const { name, description, disableModelInvocation } = parseSkillFrontmatter(text);
      if (!description) continue;
      const resolvedName = name ?? basename(dirname(filePath));
      if (seen.has(resolvedName)) continue;
      seen.add(resolvedName);
      if (disableModelInvocation) continue;
      skills.push({
        name: resolvedName,
        description,
        filePath,
        baseDir: dirname(filePath),
        disableModelInvocation,
        source: "repo",
      });
    }
  }
  return skills;
}

const SKILL_ENTRY_PATTERN =
  /<skill>\s*<name>([\s\S]*?)<\/name>\s*<description>([\s\S]*?)<\/description>(?:\s*<location>([\s\S]*?)<\/location>)?\s*<\/skill>/g;

export function parsePromptSkills(text: string): DiscoveredSkill[] {
  const opening = text.indexOf("<available_skills>");
  const closing = opening < 0 ? -1 : text.indexOf("</available_skills>", opening);
  if (opening < 0 || closing < 0) return [];
  const inner = text.slice(opening + "<available_skills>".length, closing);
  const skills: DiscoveredSkill[] = [];
  for (const match of inner.matchAll(SKILL_ENTRY_PATTERN)) {
    const name = unescapeXml(match[1]!.trim());
    const description = unescapeXml(match[2]!.trim());
    const filePath = match[3] ? unescapeXml(match[3].trim()) : "";
    if (!name) continue;
    skills.push({
      name,
      description,
      filePath,
      baseDir: filePath ? dirname(filePath) : "",
      disableModelInvocation: false,
      source: "prompt",
    });
  }
  return skills;
}

export function formatCatalogBlock(skills: readonly DiscoveredSkill[]): string {
  const lines = [
    "The following skills provide specialized instructions for specific tasks.",
    LOAD_SKILL_HINT,
    "",
    "<available_skills>",
  ];
  for (const skill of skills) {
    lines.push("  <skill>");
    lines.push(`    <name>${escapeXml(skill.name)}</name>`);
    lines.push(`    <description>${escapeXml(skill.description)}</description>`);
    lines.push("  </skill>");
  }
  lines.push("</available_skills>");
  return lines.join("\n");
}

function replaceSkillHints(text: string): string {
  let out = text.replace(
    /Use the read tool to load a skill's file when the task matches its description\./g,
    LOAD_SKILL_HINT,
  );
  out = out.replace(
    /\r?\nResolve relative paths against the skill's directory \(parent of SKILL\.md\)\. Use absolute paths in tool calls\./g,
    "",
  );
  out = out.replace(
    /\r?\nWhen a skill file references a relative path, resolve it against the skill directory \(parent of SKILL\.md \/ dirname of the path\) and use that absolute path in tool commands\./g,
    "",
  );
  return out;
}

export function transformSkillSectionText(
  text: string,
  extraSkills: readonly DiscoveredSkill[],
): { text: string; skills: DiscoveredSkill[]; changed: boolean } {
  const existing = parsePromptSkills(text);
  const existingNames = new Set(existing.map((skill) => skill.name));
  const additions = extraSkills.filter((skill) => !skill.disableModelInvocation && !existingNames.has(skill.name));
  const merged = [...existing, ...additions];

  const opening = text.indexOf("<available_skills>");
  const closing = opening < 0 ? -1 : text.indexOf("</available_skills>", opening);
  if (opening < 0 || closing < 0) {
    if (additions.length === 0) return { text, skills: merged, changed: false };
    const block = formatCatalogBlock(additions);
    const next = text.trim() ? `${text.trimEnd()}\n\n${block}` : block;
    return { text: next, skills: merged, changed: next !== text };
  }

  const before = replaceSkillHints(text.slice(0, opening));
  const after = text.slice(closing + "</available_skills>".length);
  const inner = text.slice(opening + "<available_skills>".length, closing);
  const strippedInner = inner.replace(/[ \t]*<location>[\s\S]*?<\/location>[ \t]*\r?\n?/g, "");
  let rebuiltInner = strippedInner;
  if (additions.length > 0) {
    const addedXml = additions
      .map((skill) =>
        [
          "  <skill>",
          `    <name>${escapeXml(skill.name)}</name>`,
          `    <description>${escapeXml(skill.description)}</description>`,
          "  </skill>",
        ].join("\n"),
      )
      .join("\n");
    const trimmed = rebuiltInner.trimEnd();
    rebuiltInner = trimmed ? `${trimmed}\n${addedXml}\n` : `\n${addedXml}\n`;
  }
  const next = `${before}<available_skills>${rebuiltInner}</available_skills>${after}`;
  return { text: next, skills: merged, changed: next !== text };
}

function isSkillFile(skill: DiscoveredSkill): boolean {
  return Boolean(skill.filePath) && basename(skill.filePath).toLowerCase() === "skill.md";
}

function referenceNames(skill: DiscoveredSkill): string[] {
  if (!isSkillFile(skill) || !skill.baseDir) return [];
  const directory = join(skill.baseDir, "references");
  const dirStat = lstatOrUndefined(directory);
  if (!dirStat?.isDirectory() || dirStat.isSymbolicLink()) return [];
  let entries;
  try {
    entries = readdirSync(directory, { withFileTypes: true });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
  return entries
    .filter((entry) => entry.isFile() && !entry.isSymbolicLink() && entry.name.endsWith(".md") && !/[\0\r\n]/.test(entry.name))
    .map((entry) => entry.name)
    .sort((left, right) => left.localeCompare(right, "en"));
}

function normalizeRelativeReference(raw: string): { isPath: boolean; normalized: string } {
  if (!raw || typeof raw !== "string" || /[\0\r\n]/.test(raw)) {
    throw new Error("A reference must be a non-empty filename or relative path inside the skill folder.");
  }
  const trimmed = raw.trim();
  if (!trimmed) {
    throw new Error("A reference must be a non-empty filename or relative path inside the skill folder.");
  }
  if (/^[A-Za-z]:/.test(trimmed) || trimmed.startsWith("/") || trimmed.startsWith("\\") || isAbsolute(trimmed)) {
    throw new Error("Absolute paths are not allowed for skill references.");
  }
  const slashed = trimmed.replaceAll("\\", "/");
  const parts = slashed.split("/");
  if (parts.some((part) => part === "" || part === "." || part === "..")) {
    throw new Error("Path traversal is not allowed for skill references.");
  }
  if (parts.length === 1) {
    const file = parts[0]!.endsWith(".md") ? parts[0]! : `${parts[0]!}.md`;
    return { isPath: false, normalized: file };
  }
  return { isPath: true, normalized: parts.join("/") };
}

function assertContainedRegularFile(baseDir: string, relativePath: string, label: string): string {
  let realBase: string;
  try {
    realBase = realpathSync(baseDir);
  } catch {
    throw new Error(`Reference "${label}" is unavailable.`);
  }
  const segments = relativePath.split("/");
  let current = realBase;
  for (let i = 0; i < segments.length; i++) {
    current = join(current, segments[i]!);
    const stat = lstatOrUndefined(current);
    if (!stat) throw new Error(`Reference "${label}" is unavailable.`);
    if (stat.isSymbolicLink()) {
      throw new Error(`Symlink traversal is not allowed for skill reference "${label}".`);
    }
    if (i < segments.length - 1) {
      if (!stat.isDirectory()) throw new Error(`Reference "${label}" is unavailable.`);
    } else if (!stat.isFile()) {
      throw new Error(`Reference "${label}" is unavailable.`);
    }
  }
  const realTarget = realpathSync(current);
  const rel = relative(realBase, realTarget);
  if (!rel || rel.startsWith("..") || isAbsolute(rel) || rel.split(sep).includes("..")) {
    throw new Error(`Path traversal is not allowed for skill reference "${label}".`);
  }
  return realTarget;
}

function resolveReferenceFile(skill: DiscoveredSkill, raw: string, available: string[]): { key: string; filePath: string } {
  if (!isSkillFile(skill) || !skill.baseDir) {
    throw new Error(`Reference "${raw}" is unavailable for skill "${skill.name}". Available references: none.`);
  }
  const { isPath, normalized } = normalizeRelativeReference(raw);
  if (!isPath) {
    const rel = `references/${normalized}`;
    const candidate = join(skill.baseDir, rel);
    const stat = lstatOrUndefined(candidate);
    if (!stat) {
      throw new Error(
        `Reference "${normalized}" is unavailable for skill "${skill.name}". Available references: ${available.join(", ") || "none"}.`,
      );
    }
    const filePath = assertContainedRegularFile(skill.baseDir, rel, normalized);
    return { key: normalized, filePath };
  }
  const rel = normalize(normalized).replaceAll("\\", "/");
  const filePath = assertContainedRegularFile(skill.baseDir, rel, rel);
  return { key: rel, filePath };
}

function outputFits(content: string): boolean {
  return Buffer.byteLength(content, "utf8") <= MAX_OUTPUT_BYTES && content.split("\n").length <= MAX_OUTPUT_LINES;
}

function assertOutputFits(content: string, label: string): void {
  if (!outputFits(content)) {
    throw new Error(
      `${label} exceeds the load_skill output limit (${MAX_OUTPUT_BYTES} bytes or ${MAX_OUTPUT_LINES} lines). No partial content was loaded.`,
    );
  }
}

function isLoaderDetails(value: unknown): value is LoaderDetails {
  if (!value || typeof value !== "object") return false;
  const details = value as Partial<LoaderDetails>;
  return (
    details.puiSkillLoader === 1 &&
    details.containsContent === true &&
    (details.kind === "skill" || details.kind === "reference") &&
    typeof details.skill === "string"
  );
}

function contentKeys(details: LoaderDetails): string[] {
  if (details.kind === "skill") return [`skill:${details.skill}`];
  const names = Array.isArray(details.references)
    ? details.references
    : details.reference
      ? [details.reference]
      : [];
  const keys = names.map((reference) => `reference:${details.skill}/${reference}`);
  if (details.includesSkill === true) keys.unshift(`skill:${details.skill}`);
  return keys;
}

export function collectLoadedContent(messages: readonly Message[]): Set<string> {
  const current = new Set<string>();
  for (const message of messages) {
    if (message?.role === "toolResult" && message.toolName === "load_skill" && isLoaderDetails(message.details)) {
      for (const key of contentKeys(message.details)) current.add(key);
    }
  }
  return current;
}

function skillOutput(skill: DiscoveredSkill, references: string[]): string {
  const instructions = readFileSync(skill.filePath, "utf8").trimEnd();
  const suffix = references.length > 0 ? `\n\nAvailable references: ${references.join(", ")}` : "";
  return `Loaded skill: ${skill.name}\nSkill directory: ${skill.baseDir}\n\nInstructions:\n${instructions}${suffix}`;
}

export function executeLoadSkill(
  params: { name: string; reference?: string | string[] },
  skills: ReadonlyMap<string, DiscoveredSkill>,
  loadedContent: Set<string>,
  isProhibited: (name: string) => boolean = () => false,
): { output: { type: "text"; text: string }[]; details: LoaderDetails } {
  const skill = skills.get(params.name);
  if (!skill || skill.disableModelInvocation || isProhibited(skill.name)) {
    const available = [...skills.keys()]
      .filter((name) => !isProhibited(name))
      .sort((a, b) => a.localeCompare(b, "en"));
    throw new Error(`Skill "${params.name}" is unavailable. Available skills: ${available.join(", ") || "none"}.`);
  }

  if (params.reference === undefined) {
    const key = `skill:${skill.name}`;
    if (loadedContent.has(key)) {
      return {
        output: [{ type: "text", text: `Skill "${skill.name}" is already loaded.` }],
        details: { puiSkillLoader: 1, kind: "skill", skill: skill.name, containsContent: false },
      };
    }
    const references = referenceNames(skill);
    const body = skillOutput(skill, references);
    const hint = "\nReuse SKILL.md above. For needed references, call load_skill with the same name and a reference array of filenames.";
    assertOutputFits(body, `Skill "${skill.name}"`);
    const text = references.length > 0 && outputFits(body + hint) ? body + hint : body;
    loadedContent.add(key);
    return {
      output: [{ type: "text", text }],
      details: { puiSkillLoader: 1, kind: "skill", skill: skill.name, baseDir: skill.baseDir, containsContent: true },
    };
  }

  const requested = Array.isArray(params.reference) ? params.reference : [params.reference];
  if (requested.length === 0) {
    throw new Error("Provide at least one reference filename.");
  }

  const available = referenceNames(skill);
  const resolved: { key: string; filePath: string }[] = [];
  const seenKeys = new Set<string>();
  for (const entry of requested) {
    const item = resolveReferenceFile(skill, String(entry), available);
    if (!seenKeys.has(item.key)) {
      seenKeys.add(item.key);
      resolved.push(item);
    }
  }

  const includesSkill = !loadedContent.has(`skill:${skill.name}`);
  const missing = includesSkill
    ? resolved
    : resolved.filter((item) => !loadedContent.has(`reference:${skill.name}/${item.key}`));
  const normalizedKeys = resolved.map((item) => item.key);
  const detailsFields = normalizedKeys.length === 1
    ? { reference: normalizedKeys[0] }
    : { references: normalizedKeys };

  if (missing.length === 0) {
    const names = normalizedKeys.map((reference) => `"${skill.name}/${reference}"`);
    const text = normalizedKeys.length === 1
      ? `Reference ${names[0]} is already loaded.`
      : `References ${names.join(", ")} are already loaded.`;
    return {
      output: [{ type: "text", text }],
      details: { puiSkillLoader: 1, kind: "reference", skill: skill.name, ...detailsFields, containsContent: false },
    };
  }

  const parts: { type: "text"; text: string }[] = [];
  if (includesSkill) {
    const body = skillOutput(skill, available);
    assertOutputFits(body, `Skill "${skill.name}"`);
    parts.push({ type: "text", text: body });
  }
  if (normalizedKeys.length > 1) {
    const missingKeys = missing.map((item) => item.key);
    const summaryLines = [
      `Loaded references from skill "${skill.name}": ${missingKeys.join(", ")}`,
      `Skill directory: ${skill.baseDir}`,
    ];
    const already = normalizedKeys.filter((reference) => !missingKeys.includes(reference));
    if (already.length > 0) summaryLines.push(`Already loaded: ${already.join(", ")}`);
    parts.push({ type: "text", text: summaryLines.join("\n") });
  }
  for (const item of missing) {
    const content = readFileSync(item.filePath, "utf8").trimEnd();
    const directory = normalizedKeys.length === 1 && !includesSkill ? `\nSkill directory: ${skill.baseDir}` : "";
    const section = `Loaded reference: ${skill.name}/${item.key}${directory}\n\n${content}`;
    assertOutputFits(section, `Reference "${skill.name}/${item.key}"`);
    parts.push({ type: "text", text: section });
  }
  assertOutputFits(parts.map((part) => part.text).join("\n"), `References for skill "${skill.name}"`);

  if (includesSkill) loadedContent.add(`skill:${skill.name}`);
  for (const item of missing) loadedContent.add(`reference:${skill.name}/${item.key}`);

  const loadedKeys = missing.map((item) => item.key);
  const contentFields = normalizedKeys.length === 1
    ? { reference: loadedKeys[0] }
    : { references: loadedKeys };
  return {
    output: parts,
    details: {
      puiSkillLoader: 1,
      kind: "reference",
      skill: skill.name,
      ...contentFields,
      includesSkill,
      baseDir: skill.baseDir,
      containsContent: true,
    },
  };
}

export function createLoadSkillTool(options: {
  skillsFor: (conversationId: number, ctx: unknown) => Promise<ReadonlyMap<string, DiscoveredSkill>>;
  loadedFor: (conversationId: number) => Set<string>;
  isProhibitedFor: (conversationId: number, name: string) => Promise<boolean> | boolean;
}) {
  return defineTool({
    name: "load_skill",
    direct: true,
    callers: ["model"],
    executionMode: "sequential",
    description: LOAD_SKILL_DESCRIPTION,
    parameters: obj({
      name: str({ min: 1 }),
      reference: opt(union([str({ min: 1 }), arr(str({ min: 1 }), { min: 1 })])),
    }),
    async execute(params, api, ctx) {
      const skills = await options.skillsFor(api.conversationId, ctx);
      const loaded = options.loadedFor(api.conversationId);
      const prohibited = new Set<string>();
      for (const name of skills.keys()) {
        if (await options.isProhibitedFor(api.conversationId, name)) prohibited.add(name);
      }
      return executeLoadSkill(params, skills, loaded, (name) => prohibited.has(name));
    },
  });
}
