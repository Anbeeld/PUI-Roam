import { pluginFile } from "@earendil-works/chord/plugins";
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, statSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { homedir, tmpdir } from "node:os";
import { McpClient, PipeTransport, type CallToolResult } from "@earendil-works/pi-roam/v1/worker";

import { emptySearch, failure, transportFailure } from "./classifier.ts";

export type WebSearchConfig = {
  searchRouting: {
    providers: string[];
    useCurrentModel: boolean;
    fallbackOn: string[];
    timeoutMs?: number;
    offTopicModel?: string;
  };
  fetchRouting: {
    providers: string[];
    allowRemoteHostedProviders: boolean;
  };
  workflow: "none" | "summary-review" | "auto-summary";
};

export const config: WebSearchConfig = {
  searchRouting: {providers:["exa","duckduckgo"], useCurrentModel:false,
    fallbackOn:["quota","transient","network","invalid-response","unsupported"]},
  fetchRouting:{providers:["http"], allowRemoteHostedProviders:false},
  workflow:"none"
};

const RESOLVED_SEARCH_PROVIDERS = new Set([
  "openai", "brave", "parallel", "parallel-mcp", "tinyfish", "searchinfinity",
  "querit", "tavily", "you", "firecrawl", "jina", "searxng", "degoog", "duckduckgo", "perplexity",
  "gemini", "exa", "kagi", "ollama", "anysearch", "xai", "mistral", "valyu", "bocha", "baizhi",
  "zai", "keenable", "ceramic", "deepseek", "linkup", "ninerouter", "cloudflare", "tabstack",
]);

const VALID_ROUTING_KINDS = new Set([
  "transient", "quota", "network", "invalid-response", "unsupported", "empty", "domain-miss", "off-topic",
]);

const OFFTOPIC_JUDGE_MODELS = new Set([
  "cloudflare-workers-ai/@cf/cloudflare/clef",
  "typesafe/jev-latest",
  "cloudflare-workers-ai/typesafe/jev-1.14.0",
]);

const FETCH_PROVIDERS = new Set([
  "http", "firecrawl", "crawl4ai", "jina", "tinyfish", "querit", "kagi", "ollama",
  "parallel", "parallel-mcp", "brightdata", "gemini", "deepseek", "exa", "tabstack",
]);

const VALID_WORKFLOWS = new Set(["none", "summary-review", "auto-summary"]);
const MAX_ROUTING_TIMEOUT_MS = 600_000;

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function assertNoProxyKey(value: unknown, pathLabel: string) {
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i++) assertNoProxyKey(value[i], `${pathLabel}[${i}]`);
    return;
  }
  if (!isPlainObject(value)) return;
  for (const [key, entry] of Object.entries(value)) {
    if (key.toLowerCase() === "proxy") {
      throw Error(`Invalid web-search.json: proxy is not allowed (${pathLabel ? pathLabel + "." : ""}${key})`);
    }
    assertNoProxyKey(entry, pathLabel ? `${pathLabel}.${key}` : key);
  }
}

function assertOnlyKeys(obj: Record<string, unknown>, allowed: readonly string[], label: string) {
  const set = new Set(allowed);
  for (const key of Object.keys(obj)) {
    if (!set.has(key)) throw Error(`Invalid web-search.json: unexpected key ${label}.${key}`);
  }
}

function validateProviderList(value: unknown, allowed: ReadonlySet<string>, label: string): string[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw Error(`Invalid web-search.json: ${label} must be a non-empty array`);
  }
  const out: string[] = [];
  for (const item of value) {
    const normalized = typeof item === "string" ? item.trim().toLowerCase() : "";
    if (!allowed.has(normalized)) {
      throw Error(`Invalid web-search.json: ${label} contains invalid provider ${String(item)}`);
    }
    if (out.includes(normalized)) {
      throw Error(`Invalid web-search.json: ${label} contains duplicate provider ${normalized}`);
    }
    out.push(normalized);
  }
  return out;
}

export function cloneDefaultWebSearchConfig(): WebSearchConfig {
  return {
    searchRouting: {
      providers: [...config.searchRouting.providers],
      useCurrentModel: config.searchRouting.useCurrentModel,
      fallbackOn: [...config.searchRouting.fallbackOn],
    },
    fetchRouting: {
      providers: [...config.fetchRouting.providers],
      allowRemoteHostedProviders: config.fetchRouting.allowRemoteHostedProviders,
    },
    workflow: config.workflow,
  };
}

export function parseWebSearchConfig(raw: unknown): WebSearchConfig {
  if (!isPlainObject(raw)) throw Error("Invalid web-search.json: expected a JSON object");
  assertNoProxyKey(raw, "");
  assertOnlyKeys(raw, ["searchRouting", "fetchRouting", "workflow"], "root");

  const next = cloneDefaultWebSearchConfig();

  if (raw.searchRouting !== undefined) {
    if (!isPlainObject(raw.searchRouting)) {
      throw Error("Invalid web-search.json: searchRouting must be an object");
    }
    assertOnlyKeys(
      raw.searchRouting,
      ["providers", "useCurrentModel", "fallbackOn", "timeoutMs", "offTopicModel"],
      "searchRouting",
    );
    if (raw.searchRouting.providers !== undefined) {
      next.searchRouting.providers = validateProviderList(
        raw.searchRouting.providers,
        RESOLVED_SEARCH_PROVIDERS,
        "searchRouting.providers",
      );
    }
    if (raw.searchRouting.useCurrentModel !== undefined) {
      if (typeof raw.searchRouting.useCurrentModel !== "boolean") {
        throw Error("Invalid web-search.json: searchRouting.useCurrentModel must be a boolean");
      }
      next.searchRouting.useCurrentModel = raw.searchRouting.useCurrentModel;
    }
    if (raw.searchRouting.fallbackOn !== undefined) {
      if (!Array.isArray(raw.searchRouting.fallbackOn) || raw.searchRouting.fallbackOn.length === 0) {
        throw Error("Invalid web-search.json: searchRouting.fallbackOn must be a non-empty array");
      }
      const fallbackOn: string[] = [];
      for (const kind of raw.searchRouting.fallbackOn) {
        if (typeof kind !== "string" || !VALID_ROUTING_KINDS.has(kind)) {
          throw Error(`Invalid web-search.json: searchRouting.fallbackOn contains invalid kind ${String(kind)}`);
        }
        if (!fallbackOn.includes(kind)) fallbackOn.push(kind);
      }
      next.searchRouting.fallbackOn = fallbackOn;
    }
    if (raw.searchRouting.timeoutMs !== undefined) {
      const t = raw.searchRouting.timeoutMs;
      if (typeof t !== "number" || !Number.isInteger(t) || t < 1 || t > MAX_ROUTING_TIMEOUT_MS) {
        throw Error(`Invalid web-search.json: searchRouting.timeoutMs must be an integer from 1 through ${MAX_ROUTING_TIMEOUT_MS}`);
      }
      next.searchRouting.timeoutMs = t;
    }
    if (raw.searchRouting.offTopicModel !== undefined) {
      const model = raw.searchRouting.offTopicModel;
      if (typeof model !== "string" || !OFFTOPIC_JUDGE_MODELS.has(model)) {
        throw Error("Invalid web-search.json: searchRouting.offTopicModel is not supported");
      }
      next.searchRouting.offTopicModel = model;
    }
    if (next.searchRouting.fallbackOn.includes("off-topic") && next.searchRouting.offTopicModel === undefined) {
      throw Error("Invalid web-search.json: searchRouting.fallbackOn includes off-topic without searchRouting.offTopicModel");
    }
  }

  if (raw.fetchRouting !== undefined) {
    if (!isPlainObject(raw.fetchRouting)) {
      throw Error("Invalid web-search.json: fetchRouting must be an object");
    }
    assertOnlyKeys(raw.fetchRouting, ["providers", "allowRemoteHostedProviders"], "fetchRouting");
    if (raw.fetchRouting.providers !== undefined) {
      next.fetchRouting.providers = validateProviderList(
        raw.fetchRouting.providers,
        FETCH_PROVIDERS,
        "fetchRouting.providers",
      );
    }
    if (raw.fetchRouting.allowRemoteHostedProviders !== undefined) {
      if (typeof raw.fetchRouting.allowRemoteHostedProviders !== "boolean") {
        throw Error("Invalid web-search.json: fetchRouting.allowRemoteHostedProviders must be a boolean");
      }
      next.fetchRouting.allowRemoteHostedProviders = raw.fetchRouting.allowRemoteHostedProviders;
    }
  }

  if (raw.workflow !== undefined) {
    if (typeof raw.workflow !== "string" || !VALID_WORKFLOWS.has(raw.workflow)) {
      throw Error("Invalid web-search.json: workflow must be none, summary-review, or auto-summary");
    }
    next.workflow = raw.workflow as WebSearchConfig["workflow"];
  }

  return next;
}

function managedRoot(file = pluginFile) {
  try {
    const plugins = dirname(dirname(file("plugin.json")));
    if (basename(plugins) === "plugins") return dirname(plugins);
  } catch {
    // Direct Node imports have no Chord facet directory.
    return undefined;
  }
}

function defaultConfigDir(file = pluginFile) {
  if (process.env.PUI_ROAM_CONFIG_DIR) return process.env.PUI_ROAM_CONFIG_DIR;
  const root = managedRoot(file);
  if (!root) return;
  const dir = join(root, "config");
  if (statSync(dir, { throwIfNoEntry: false })?.isDirectory()) return dir;
}

export function loadWebSearchConfig(configDir?: string, file = pluginFile): WebSearchConfig {
  configDir ??= defaultConfigDir(file);
  if (!configDir) return cloneDefaultWebSearchConfig();
  let raw: string;
  try {
    raw = readFileSync(join(configDir, "web-search.json"), "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return cloneDefaultWebSearchConfig();
    throw Error("Invalid web-search.json: " + (error instanceof Error ? error.message : String(error)));
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw Error("Invalid web-search.json: " + (error instanceof Error ? error.message : String(error)));
  }
  return parseWebSearchConfig(parsed);
}

function runtimeMetadata(path: string) {
  try {
    const data: unknown = JSON.parse(readFileSync(path, "utf8"));
    if (isPlainObject(data) && data.schemaVersion === 1) return data;
  } catch {
    // Missing or unreadable metadata cannot identify a runtime.
    return undefined;
  }
}

function existingDirectory(path: unknown): path is string {
  if (typeof path !== "string" || !isAbsolute(path)) return false;
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

function defaultModules(file: typeof pluginFile) {
  if (process.env.PUI_ROAM_MODULES) return process.env.PUI_ROAM_MODULES;
  const root = managedRoot(file);
  if (root) {
    const modules = runtimeMetadata(join(root, ".pui-runtime.json"))?.modulesDir;
    if (existingDirectory(modules)) return modules;
  }

  const base = process.platform === "win32"
    ? process.env.LOCALAPPDATA
    : process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
  if (!base || !isAbsolute(base)) return;
  const app = join(base, "pui-roam", "app");
  const marker = runtimeMetadata(join(app, ".pui-roam-runtime"));
  const modules = join(app, "node_modules");
  if (marker?.owner === "pui-roam-standalone" && existingDirectory(modules)) return modules;
}

function removeHome(dir: string | undefined) {
  if (!dir) return;
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export class Server {
  private live?: Promise<McpClient>;
  private home?: string;
  private exited?: Promise<unknown>;
  readonly browser:boolean;
  readonly modules?:string;
  constructor(browser: boolean, modules?: string, file = pluginFile) {
    this.browser=browser;
    this.modules=modules ?? defaultModules(file);
  }
  async client() {
    if (!this.live) {
      this.live = this.start().catch(error => { this.live = undefined; throw error; });
    }
    return this.live;
  }
  async close() {
    const live = this.live;
    const home = this.home;
    const exited = this.exited;
    this.live = undefined;
    this.home = undefined;
    this.exited = undefined;
    try {
      const client = await live?.catch(() => undefined);
      await client?.close();
      await exited?.catch(() => undefined);
    } finally {
      removeHome(home);
    }
  }
  private async start() {
    if (!existingDirectory(this.modules))
      throw Error("Cannot locate the MCP modules directory. Check .pui-runtime.json, the standalone runtime, or PUI_ROAM_MODULES.");
    const pkg = this.browser ? "@playwright/mcp" : "pi-web-access";
    const root = join(this.modules, pkg);
    const version = this.browser ? "0.0.88" : "0.49.0";
    if (JSON.parse(readFileSync(join(root,"package.json"),"utf8")).version !== version)
      throw Error("Expected "+pkg+"@"+version);
    const args = this.browser ? [join(root,"cli.js"),"--headless","--browser","chrome","--isolated"]
      : [join(root,"dist","mcp-cli.js")];
    const home = mkdtempSync(join(tmpdir(),"pui-research-"));
    this.home = home;
    let child: ReturnType<typeof spawn> | undefined;
    let exited: Promise<unknown> | undefined;
    try {
      const env: NodeJS.ProcessEnv = {HOME:home,USERPROFILE:home,PI_CODING_AGENT_DIR:home};
      for (const key of ["PATH","SystemRoot","TEMP","TMP","TMPDIR","ProgramFiles","ProgramFiles(x86)","LOCALAPPDATA","LANG","APPDATA","WINDIR","COMSPEC","SystemDrive","ProgramData"])
        if (process.env[key]) env[key] = process.env[key];
      if (this.browser) {
        env.TEMP = env.TMP = env.TMPDIR = home;
        // Windows Chrome validates its temporary --user-data-dir against
        // the real OS profile even when Playwright uses an isolated context.
        if (process.platform === "win32" && process.env.USERPROFILE) env.USERPROFILE = process.env.USERPROFILE;
      }
      writeFileSync(join(home,"web-search.json"),JSON.stringify(loadWebSearchConfig()));
      const client = new McpClient({name:"pui-research",version:"1.0.0",requestTimeoutMs:90000});
      client.onClose(() => {
        if (this.home === home) {
          this.live = undefined;
          this.home = undefined;
          this.exited = undefined;
        }
      });
      await client.connect(new PipeTransport({
        open: async ({onStdout,onStderr}) => {
          child = spawn(process.execPath,args,{env,cwd:home,windowsHide:true,stdio:"pipe"});
          child.stdout?.on("data",onStdout);
          child.stderr?.on("data",onStderr);
          exited = new Promise((resolve,reject) => {
            child!.once("error",reject);
            child!.stdin?.on("error",reject);
            child!.once("close",code => {
              if (this.home === home) {
                this.live = undefined;
                this.home = undefined;
                this.exited = undefined;
              }
              try {
                removeHome(home);
              } catch {
                // Best-effort cleanup on unexpected exit; close() surfaces errors if called.
              }
              resolve(code);
            });
          });
          this.exited = exited;
          return {write: bytes => {child!.stdin?.write(bytes);}, closeStdin:()=>child!.stdin?.end(),
            close:()=>{child!.kill();},exited};
        }
      }));
      return client;
    } catch (error) {
      if (this.home === home) {
        this.home = undefined;
        this.exited = undefined;
      }
      try {
        if (child && child.exitCode === null) child.kill();
        if (exited) {
          await Promise.race([
            exited.catch(() => undefined),
            new Promise(resolve => { setTimeout(resolve, 2000).unref(); })
          ]);
        }
      } finally {
        removeHome(home);
      }
      throw error;
    }
  }
}

// Match pi-web-access's query expansion, including a JSON array in "query".
function webQueries(input: string[] | string) {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed.startsWith("[") || !trimmed.endsWith("]")) return [trimmed];
    try {
      const parsed = JSON.parse(trimmed);
      if (!Array.isArray(parsed) || !parsed.every(item => typeof item === "string")) return [trimmed];
      input = parsed;
    } catch {
      return [trimmed]; // A literal query with brackets.
    }
  }
  return input.map(query => query.trim()).filter(Boolean);
}

// One provider attempt per slot. A fallback does not block new primary requests.
export class Routing {
  private queues = new Map<string,Promise<void>>();
  private until = new Map<string,number>();
  readonly now:()=>number;
  readonly getConfig:()=>WebSearchConfig;
  constructor(now = Date.now, getConfig:()=>WebSearchConfig = loadWebSearchConfig) {
    this.now=now;
    this.getConfig=getConfig;
  }
  async search(call:(provider:string)=>Promise<CallToolResult>, signal?:AbortSignal, claim?:string, input:string[] | string = []) {
    const queries = webQueries(input);
    let last: CallToolResult | undefined;
    let lastError: unknown;
    const {providers, fallbackOn} = this.getConfig().searchRouting;
    let empty: CallToolResult | undefined;
    for (const provider of providers) {
      const previous = this.queues.get(provider);
      let release!:()=>void;
      this.queues.set(provider,new Promise(resolve=>{release=resolve;}));
      await previous;
      try {
        signal?.throwIfAborted();
        if (fallbackOn.includes("quota") && (this.until.get(provider) ?? 0) > this.now()) continue;
        let result: CallToolResult;
        try {
          result = await call(provider);
        } catch (error) {
          if (signal?.aborted) throw error;
          const action = transportFailure(error, fallbackOn);
          if (action==="stop") throw error;
          if (action==="quota") this.until.set(provider,this.now()+10000);
          lastError = error;
          continue;
        }
        if (!result.isError) {
          if (!fallbackOn.includes("empty") || !emptySearch(result, queries)) return result;
          empty ??= result;
          continue;
        }
        last = result;
        const action = failure(result,claim,fallbackOn,queries);
        if (action==="quota") this.until.set(provider,this.now()+10000);
        else if (action==="stop") return result;
      } finally { release(); }
    }
    if (empty) return empty;
    if (last) return last;
    if (lastError !== undefined) throw lastError;
    throw Error("Search providers cooling down. Retry in ten seconds.");
  }
}
