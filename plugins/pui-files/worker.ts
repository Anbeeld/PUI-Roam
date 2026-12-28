import { bool, type Context, defineFacet, obj, opt, str } from "@earendil-works/pi-roam/v1";
import { defineExtension, type ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { defineTool, HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";

function unwrap<T>(result: { ok: true; value: T } | { ok: false; error: Error }) {
  if (!result.ok) throw result.error;
  return result.value;
}

type Operation = "ls" | "find" | "grep";
export type SearchOptions = {
  regex?: boolean;
  glob?: string;
  ignored?: boolean;
};

type GitignoreRule = {
  basePrefix: string;
  negated: boolean;
  dirOnly: boolean;
  anchored: boolean;
  regex: RegExp;
};

const skipped = /^(?:\.git|node_modules|\.env.*|\.ssh|\.aws|\.npmrc|.*\.(?:pem|key|pfx))$/is;
const segment = (s: string) => !!s && !/[\\/:\0]/.test(s) && !/[. ]$/.test(s) && !skipped.test(s);
const maxGitignoreBytes = 64 * 1024;
const maxFileBytes = 512 * 1024;

function globToRegExp(glob: string): RegExp {
  let out = "^";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        if (glob[i + 2] === "/") {
          out += "(?:.*/)?";
          i += 2;
        } else {
          out += ".*";
          i += 1;
        }
      } else {
        out += "[^/]*";
      }
    } else if (ch === "?") {
      out += "[^/]";
    } else {
      out += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return new RegExp(out + "$");
}

function compileGlob(raw: string): (relPath: string) => boolean {
  const normalized = raw.replaceAll("\\", "/").replace(/^\.\//, "");
  if (!normalized || normalized.length > 256 || normalized.includes("\0")) {
    throw Error("Expected a glob pattern of 1–256 characters");
  }
  const hasSlash = normalized.includes("/");
  const re = globToRegExp(normalized);
  return (relPath: string) => {
    const target = hasSlash ? relPath : relPath.slice(relPath.lastIndexOf("/") + 1);
    return re.test(target);
  };
}

function stripTrailingSpaces(line: string): string {
  let end = line.length;
  while (end > 0 && line[end - 1] === " ") {
    let escapes = 0;
    for (let i = end - 2; i >= 0 && line[i] === "\\"; i--) escapes++;
    if (escapes % 2 === 1) break;
    end--;
  }
  return line.slice(0, end).replace(/\\ /g, " ");
}

function parseGitignore(content: string, base: string[]): GitignoreRule[] {
  const basePrefix = base.length ? base.join("/") + "/" : "";
  const rules: GitignoreRule[] = [];
  for (const rawLine of content.split("\n")) {
    let line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    if (!line || line.startsWith("#")) continue;
    line = stripTrailingSpaces(line);
    if (!line) continue;
    let negated = false;
    if (line.startsWith("!")) {
      negated = true;
      line = line.slice(1);
    } else if (line.startsWith("\\#") || line.startsWith("\\!")) {
      line = line.slice(1);
    }
    if (!line) continue;
    let dirOnly = false;
    if (line.endsWith("/")) {
      dirOnly = true;
      line = line.slice(0, -1);
    }
    if (!line) continue;
    const anchored = line.startsWith("/") || line.includes("/");
    if (line.startsWith("/")) line = line.slice(1);
    if (!line) continue;
    rules.push({ basePrefix, negated, dirOnly, anchored, regex: globToRegExp(line) });
  }
  return rules;
}

function isIgnored(rules: GitignoreRule[], relPath: string, isDir: boolean): boolean {
  let ignored = false;
  for (const rule of rules) {
    if (rule.dirOnly && !isDir) continue;
    if (rule.basePrefix && !relPath.startsWith(rule.basePrefix)) continue;
    const sub = rule.basePrefix ? relPath.slice(rule.basePrefix.length) : relPath;
    const target = rule.anchored ? sub : sub.slice(sub.lastIndexOf("/") + 1);
    if (rule.regex.test(target)) ignored = !rule.negated;
  }
  return ignored;
}

// Always use the conversation's environment, including on remote machines.
export async function search(
  env: ExecutionEnv,
  context: Context,
  mode: Operation,
  path = ".",
  query = "",
  options: SearchOptions = {}
) {
  if (mode !== "ls" && (!query || query.length > 256)) {
    throw Error(options.regex && mode === "grep" ? "Expected a regex pattern of 1–256 characters" : "Expected 1–256 literal characters");
  }
  let regex: RegExp | undefined;
  if (mode === "grep" && options.regex) {
    try {
      regex = new RegExp(query);
    } catch (err) {
      throw Error("Invalid regular expression: " + (err instanceof Error ? err.message : String(err)));
    }
  }
  const matchGlob = mode !== "ls" && options.glob !== undefined ? compileGlob(options.glob) : undefined;
  const includeIgnored = options.ignored === true;

  const parts = path.split(/[\\/]/).filter(s => s !== ".");
  if (path.length > 1024 || parts.length > 64 || !parts.every(segment)) throw Error("Expected a workspace-relative directory");
  const root = unwrap(await env.canonicalPath(env.cwd, context));
  async function checked(relative: string[]) {
    const target = unwrap(await env.joinPath([root, ...relative], context));
    if (unwrap(await env.canonicalPath(target, context)) !== target) throw Error("Linked paths are not supported");
    return target;
  }
  for (let i = 1; i <= parts.length; i++) await checked(parts.slice(0, i));

  async function readGitignore(folder: string[], knownSize?: number): Promise<GitignoreRule[]> {
    if (knownSize !== undefined && (knownSize === 0 || knownSize > maxGitignoreBytes)) return [];
    let target: string;
    try {
      target = await checked([...folder, ".gitignore"]);
    } catch {
      return [];
    }
    const opened = await env.openBinaryReader(target, { noFollow: true }, context);
    if (!opened.ok) return [];
    const reader = opened.value;
    try {
      let data: Uint8Array;
      if (knownSize !== undefined) {
        data = unwrap(await reader.read(0, knownSize, context));
      } else {
        const info = unwrap(await reader.info(context));
        if (info.size === 0 || (info.size !== undefined && info.size > maxGitignoreBytes)) return [];
        data = unwrap(await reader.read(0, info.size ?? maxGitignoreBytes + 1, context));
        if (data.byteLength > maxGitignoreBytes) return [];
      }
      if (data.includes(0)) return [];
      return parseGitignore(new TextDecoder().decode(data), folder);
    } finally {
      await reader.close(context);
    }
  }

  let initialRules: GitignoreRule[] = [];
  if (!includeIgnored && parts.length > 0) {
    for (let i = 0; i < parts.length; i++) {
      const ancestor = parts.slice(0, i);
      const added = await readGitignore(ancestor);
      if (added.length) initialRules = [...initialRules, ...added];
      const childPath = parts.slice(0, i + 1).join("/");
      if (isIgnored(initialRules, childPath, true)) return { matches: [], truncated: false, omitted: 1 };
    }
  }

  const queue: Array<{ folder: string[]; rules: GitignoreRule[] }> = [{ folder: parts, rules: initialRules }];
  const matches: string[] = [];
  let remaining = 5000, bytes = 8 * 1024 * 1024, output = 0, omitted = 0;
  const result = (truncated: boolean) => ({ matches, truncated, omitted });
  function emit(text: string) {
    output += Buffer.byteLength(JSON.stringify(text)) + 1;
    if (output > 16000 || matches.length >= 100) return false;
    matches.push(text);
    return true;
  }

  for (const { folder, rules: parentRules } of queue) {
    const directory = unwrap(await env.openDirReader(await checked(folder), context));
    const entries: Array<{ name: string; kind: string; size?: number }> = [];
    let truncatedDuringScan = false;
    try {
      while (true) {
        const page = unwrap(await directory.next(64, context));
        for (const item of page.entries) {
          if (--remaining < 0) {
            truncatedDuringScan = true;
            break;
          }
          entries.push(item);
        }
        if (truncatedDuringScan || page.done) break;
      }
    } finally {
      await directory.close(context);
    }

    let rules = parentRules;
    if (!includeIgnored) {
      const gi = entries.find(item => item.name === ".gitignore" && item.kind === "file");
      if (gi) {
        const added = await readGitignore(folder, gi.size);
        if (added.length) rules = [...parentRules, ...added];
      }
    }

    for (const item of entries) {
      if (item.kind === "symlink" || !segment(item.name)) { omitted++; continue; }
      const child = [...folder, item.name];
      const name = child.join("/");
      const isDir = item.kind === "directory";
      if (!includeIgnored && rules.length > 0 && isIgnored(rules, name, isDir)) {
        omitted++;
        continue;
      }
      if (mode !== "grep" && (mode === "ls" || (item.name.includes(query) && (!matchGlob || matchGlob(name))))) {
        if (!emit(name + (isDir ? "/" : ""))) return result(true);
      }
      if (isDir && mode !== "ls") {
        if (child.length > 64) omitted++;
        else queue.push({ folder: child, rules });
      }
      if (mode !== "grep" || item.kind !== "file") continue;
      if (matchGlob && !matchGlob(name)) continue;
      if (item.size === 0) continue;
      if (item.size !== undefined) {
        if (item.size > maxFileBytes) { omitted++; continue; }
        if ((bytes -= item.size) < 0) return result(true);
      } else if (bytes <= 0) {
        return result(true);
      }
      const reader = unwrap(await env.openBinaryReader(await checked(child), { noFollow: true }, context));
      try {
        let data: Uint8Array;
        if (item.size !== undefined) {
          data = unwrap(await reader.read(0, item.size, context));
        } else {
          const info = unwrap(await reader.info(context));
          if (info.size === 0) continue;
          if (info.size !== undefined) {
            if (info.size > maxFileBytes) { omitted++; continue; }
            if ((bytes -= info.size) < 0) return result(true);
            data = unwrap(await reader.read(0, info.size, context));
          } else {
            const limit = Math.min(maxFileBytes, bytes);
            data = unwrap(await reader.read(0, limit + 1, context));
            if (data.byteLength > maxFileBytes) { omitted++; continue; }
            if ((bytes -= data.byteLength) < 0) return result(true);
          }
        }
        if (data.includes(0)) { omitted++; continue; }
        let line = 0;
        for (const raw of new TextDecoder().decode(data).split("\n")) {
          line++;
          const text = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
          let idx = -1;
          let matchLen = 0;
          if (regex) {
            const m = regex.exec(text);
            if (m) { idx = m.index; matchLen = m[0].length; }
          } else {
            idx = text.indexOf(query);
            matchLen = query.length;
          }
          if (idx < 0) continue;
          let snippet = text;
          if (text.length > 500) {
            const width = 500;
            const start = Math.max(0, Math.min(text.length - width, idx - Math.floor((width - matchLen) / 2)));
            const end = Math.min(text.length, start + width);
            snippet = (start > 0 ? "…" : "") + text.slice(start, end) + (end < text.length ? "…" : "");
          }
          if (!emit(name + ":" + line + ":" + snippet)) return result(true);
        }
      } finally { await reader.close(context); }
    }
    if (truncatedDuringScan) return result(true);
  }
  return result(false);
}

const descriptions = {
  ls: "List a directory",
  grep: "Search text lines recursively for a literal query or regex in files up to 512 KiB",
  find: "Find filenames recursively containing a literal query"
};
export default defineFacet((_host, self) => {
  self.contribute(HarnessPlugins, [defineExtension({
    name: "pui.files.search",
    namespace: { name: "pui_files", description: "Read-only workspace file search and directory listings" },
    tools: (["ls", "grep", "find"] as const).map(mode => defineTool({
      name: "pui_files__" + mode,
      description: descriptions[mode] + ". Optional workspace-relative directory path, glob filter (find/grep), regex (grep), and ignored (include .gitignore entries). Always skips links, .git, node_modules, and sensitive filenames. At most 100 matches.",
      parameters: mode === "ls"
        ? obj({ path: opt(str()), query: opt(str()), ignored: opt(bool()) })
        : mode === "find"
          ? obj({ path: opt(str()), query: str(), glob: opt(str()), ignored: opt(bool()) })
          : obj({ path: opt(str()), query: str(), regex: opt(bool()), glob: opt(str()), ignored: opt(bool()) }),
      replay: "safe",
      async execute(args, api, context) {
        if (!api.env) throw Error("No workspace location selected");
        const { path, query, regex, glob, ignored } = args as { path?: string; query?: string; regex?: boolean; glob?: string; ignored?: boolean };
        const result = await search(api.env, context, mode, path, query, { regex, glob, ignored });
        return { output: [{ type: "text", text: JSON.stringify(result) }], structuredOutput: result };
      }
    }))
  })]);
});
