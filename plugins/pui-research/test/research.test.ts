import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import {existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync} from "node:fs";
import {tmpdir} from "node:os";
import {join, resolve} from "node:path";
import {syncBuiltinESMExports} from "node:module";
import {BACKGROUND_CONTEXT as ctx} from "@earendil-works/pi-roam/v1";
import { testHarness, testServer, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall } from "@earendil-works/pi-roam/v1/worker";
import {cloneDefaultWebSearchConfig, loadWebSearchConfig, parseWebSearchConfig, Server, Routing} from "../servers.ts";
import {webTools, webToolParams} from "../worker.ts";

process.env.PUI_ROAM_MODULES ??= resolve("node_modules");

test("queue providers separately and skip a quota error for 10 seconds",async()=>{
  let time=0;
  const r = new Routing(()=>time);
  const calls:string[]=[];
  const busy=new Set<string>();
  const call=async(provider:string)=>{
    assert(!busy.has(provider));
    busy.add(provider);
    calls.push(provider);
    await Promise.resolve();
    busy.delete(provider);
    return {isError:provider==="exa", content:[{type:"text" as const,text:"429"}]};
  };
  await Promise.all([r.search(call),r.search(call)]);
  assert.deepEqual(calls,["exa","duckduckgo","duckduckgo"]);
  time=10000;
  await r.search(call);
  assert.deepEqual(calls.slice(-2),["exa","duckduckgo"]);
});

test("network errors fall back, invalid arguments do not, cancellation blocks queued work",async()=>{
  const route = new Routing();
  const calls:string[]=[];
  const fail = (text:string)=>async(provider:string)=>{
    calls.push(provider);
    return {isError:true,content:[{type:"text" as const,text}]};
  };
  await route.search(fail("network error"));
  await route.search(fail("invalid argument"));
  await assert.rejects(route.search(fail("network error"),AbortSignal.abort()),/aborted/);
  assert.deepEqual(calls,["exa","duckduckgo","exa"]);
});

for (const [kind, reason] of [
  ["quota", "HTTP 429"],
  ["transient", "HTTP 503"],
  ["network", "network error"],
  ["invalid-response", "no parseable results"],
  ["unsupported", "web search is not supported over MCP"],
] as const) {
  test(`fallbackOn restricts ${kind} failures for both MCP results and exceptions`, async () => {
    for (const allowed of [false, true]) {
      const fallbackOn = [allowed ? kind : kind === "quota" ? "network" : "quota"];
      const config = parseWebSearchConfig({searchRouting: {fallbackOn}});
      for (const throws of [false, true]) {
        const route = new Routing(() => 0, () => config);
        const calls: string[] = [];
        const error = Error(reason);
        const failure = {isError: true, content: [{type: "text" as const, text: reason}]};
        const result = route.search(async provider => {
          calls.push(provider);
          if (provider !== "exa") return {content: []};
          if (throws) throw error;
          return failure;
        });
        if (allowed) assert.deepEqual(await result, {content: []});
        else if (throws) await assert.rejects(result, err => err === error);
        else assert.equal(await result, failure);
        assert.deepEqual(calls, allowed ? ["exa", "duckduckgo"] : ["exa"]);
      }
    }
  });
}

test("transport errors respect fallbackOn and never forward invalid or cancelled calls", async () => {
  for (const error of [Error("transport broke"), Error("invalid argument"), new DOMException("cancelled", "AbortError")]) {
    const fallbackOn = error.message === "transport broke" ? ["quota"] : ["network"];
    const route = new Routing(() => 0, () => parseWebSearchConfig({searchRouting: {fallbackOn}}));
    const calls: string[] = [];
    await assert.rejects(route.search(async provider => {
      calls.push(provider);
      throw error;
    }), err => err === error);
    assert.deepEqual(calls, ["exa"]);
  }
});

test("empty fallback keeps the first empty report on exhaustion and ignores answers", async () => {
  const route = new Routing(() => 0, () => parseWebSearchConfig({searchRouting: {fallbackOn: ["empty"]}}));
  const report = (text: string) => ({content: [{type: "text" as const, text: "**Provider:** exa\n\n" + text}]});
  const empty = report("No results found.\n\n---\nFull search results are stored as responseId 123.");
  const answer = report("No results found.\n\n---\n\n**Sources:**\nNo sources returned.");
  const calls: string[] = [];
  const call = async (provider: string) => {
    calls.push(provider);
    return provider === "exa" ? empty : report("No results found.");
  };
  assert.equal(await new Routing().search(call), empty);
  assert.equal(await route.search(call), empty);
  assert.equal(await route.search(async provider => { calls.push(provider); return answer; }), answer);
  assert.deepEqual(calls, ["exa", "exa", "duckduckgo", "exa"]);
  const failure = {isError: true, content: [{type: "text" as const, text: "HTTP 401"}]};
  assert.equal(await route.search(async provider => provider === "exa" ? empty : failure), failure);
});

test("empty fallback recognizes multiline queries without retrying partial results", async () => {
  const route = new Routing(() => 0, () => parseWebSearchConfig({searchRouting: {fallbackOn: ["empty"]}}));
  const calls: string[] = [];
  for (const first of ["No results found.", "An answer."]) {
    const text = `**Providers used:** Query 1: exa; Query 2: exa\n\n## Query: "first\nline2"\n\n${first}\n\n## Query: "other"\n\nNo results found.`;
    await route.search(async provider => {
      calls.push(provider);
      return {content: [{type: "text", text}]};
    });
  }
  assert.deepEqual(calls, ["exa", "duckduckgo", "exa"]);
});

for (const [kind, body, retry] of [
  ["quota", "Error: HTTP 401", false],
  ["network", "Error: fetch failed", true],
  ["empty", "No results found.", true],
] as const) {
  test(`web batches ignore echoed error and section markers for ${kind} fallback`, async () => {
    const config = parseWebSearchConfig({searchRouting: {fallbackOn: [kind]}});
    const queries = ["normal", "code\nError: HTTP 429", 'quoted"\n\n## Query: "next'];
    const text = "**Providers used:** Query 1: exa; Query 2: exa; Query 3: exa" +
      queries.map(query => `\n\n## Query: "${query}"\n\n${body}`).join("") +
      "\n---\nFull search results are stored as responseId 123.";
    const raw = [" normal ", "", ...queries.slice(1)];
    for (const input of [raw, JSON.stringify(raw)]) {
      const route = new Routing(() => 0, () => config);
      const calls: string[] = [];
      await route.search(async provider => {
        calls.push(provider);
        return {isError: kind !== "empty", content: [{type: "text", text}]};
      }, undefined, undefined, input);
      await route.search(async provider => { calls.push(provider); return {content: []}; });
      assert.deepEqual(calls, retry ? ["exa", "duckduckgo", "exa"] : ["exa", "exa"]);
    }
  });
}

test("web batch errors retain trailing newlines and paragraphs up to the next query", async () => {
  const queries = ["a", "b"];
  for (const suffix of ["\n", "\n\nTry again."]) {
    const text = "**Providers used:** Query 1: exa; Query 2: exa" +
      queries.map(query => `\n\n## Query: "${query}"\n\nError: Exa MCP error 503: Bad gateway${suffix}`).join("").trimEnd() +
      "\n---\nFull search results are stored as responseId 123.";
    for (const fallbackOn of [undefined, ["transient"], ["quota"]]) {
      const config = fallbackOn ? parseWebSearchConfig({searchRouting: {fallbackOn}}) : cloneDefaultWebSearchConfig();
      const route = new Routing(() => 0, () => config);
      const calls: string[] = [];
      await route.search(async provider => {
        calls.push(provider);
        return {isError: true, content: [{type: "text", text}]};
      }, undefined, undefined, queries);
      assert.deepEqual(calls, fallbackOn?.includes("quota") ? ["exa"] : ["exa", "duckduckgo"]);
    }
  }
});

test("source checks classify each provider error without matching echoed queries", async () => {
  const run = async (kind: string, queries: string[], errors: string) => {
    const route = new Routing(() => 0, () => parseWebSearchConfig({searchRouting: {fallbackOn: [kind]}}));
    const calls: string[] = [];
    const text = `# Source check: water\nSearch errors: ${errors}\nArtifact responseId: 429.`;
    await route.search(async provider => {
      calls.push(provider);
      return {isError: true, content: [{type: "text", text}]};
    }, undefined, "water", queries);
    return calls;
  };
  const queries = ["water", "quota"];
  const network = "water: fetch failed; quota: fetch failed";
  assert.deepEqual(await run("quota", queries, network), ["exa"]);
  assert.deepEqual(await run("network", queries, network), ["exa", "duckduckgo"]);
  assert.deepEqual(await run("quota", ["  ", " water quality "], "water quality: Exa MCP rate limit reached (429)."), ["exa", "duckduckgo"]);
  assert.deepEqual(await run("network", queries, "water: fetch failed; quota: HTTP 401"), ["exa"]);
  assert.deepEqual(await run("network", queries, "water: fetch failed"), ["exa"]);
});

test("classify the single provider error without echoed claims or artifact IDs",async()=>{
  for (const [reason,expected] of [
    ["Exa MCP error 402: payment required",["exa","duckduckgo","duckduckgo"]],
    ["HTTP 408",["exa","duckduckgo","exa"]],
    ["status 425",["exa","duckduckgo","exa"]],
    ["no parseable results",["exa","duckduckgo","exa"]],
    ["Exa MCP error 401: unauthorized",["exa","exa"]],
    ["invalid request",["exa","exa"]]
  ] as const) {
    const route = new Routing(()=>0);
    const calls:string[]=[];
    const claim="quota: example HTTP 429";
    const text="# Source check: "+claim+"\nSearch errors: "+claim+": "+reason+"\nArtifact responseId: 429.";
    await route.search(async provider=>{
      calls.push(provider);
      return {isError:provider==="exa",content:[{type:"text",text}]};
    },undefined,claim);
    await route.search(async provider=>{
      calls.push(provider);
      return {content:[]};
    });
    assert.deepEqual(calls,expected,reason);
  }
});

test("both pinned MCP servers answer and two browser clients have distinct transports",async()=>{
  const servers=[new Server(false),new Server(true),new Server(true)];
  try {
    const [web,a,b]=await Promise.all(servers.map(s=>s.client()));
    assert.notEqual(a,b);
    assert.deepEqual((await web.listTools()).map(t=>t.name).sort(),["fetch_content","get_search_content","source_check","web_search"]);
    for(const s of [a,b]) {
      const names = new Set((await s.listTools()).map(t=>t.name));
      for (const action of ["navigate", "snapshot", "click", "type", "wait_for", "take_screenshot"])
        assert(names.has("browser_" + action), action);
    }
  }finally{ await Promise.all(servers.map(s=>s.close())); }
});

async function fixture(plugins:string[]){
  const link=fs.symlink;
  try {
    if(process.platform==="win32"){
      fs.symlink=(target,path,type)=>link(target,path,type==="dir"?"junction":type);
      syncBuiltinESMExports();
    }
    return await testServer({plugins},ctx);
  }finally { fs.symlink=link; syncBuiltinESMExports(); }
}
test("Roam calls both namespaces via code mode",async()=>{
  const plugins=[resolve(import.meta.dirname,"..")];
  const server=await fixture([...plugins,TEST_MODEL_PROVIDER]);
  try{
    const h=await testHarness(server,{plugins,settings:"agent thing"},ctx);
    try {
      async function run(code:string){
        h.respond([fauxAssistantMessage(fauxToolCall("codemode",{code}),{stopReason:"toolUse"}),fauxAssistantMessage("done")]);
        await h.ask("test",ctx);
        return h.results().at(-1)?.text ?? "no result";
      }
      assert.match(await run('console.log(await tools.pui_web__get_search_content({responseId:"missing-test-id"}))'),/missing-test-id|not found|No stored/i);
      assert.match(await run('console.log(await tools.pui_web__get_search_content({responseId:"missing-test-id", offset:0, limit:10, findText:"needle", findMode:"exact"}))'),/missing-test-id|not found|No stored/i);
      assert.match(await run('console.log(await tools.pui_browser__list({}))'),/browser_navigate/);
    } finally {await h.close(ctx);}
  }finally{await server.close(ctx);}
});

test("web tool schemas expose supported optional params and never proxy or provider",()=>{
  const schemas = Object.fromEntries(webTools.map(([name, , schema]) => [name, schema.properties]));
  assert.deepEqual(Object.keys(schemas.web_search).sort(),
    ["category","domainFilter","includeContent","numResults","queries","query","recencyFilter"]);
  assert.deepEqual(Object.keys(schemas.source_check).sort(),
    ["claim","domainFilter","fetchContent","numResults","queries","recencyFilter"]);
  assert.deepEqual(Object.keys(schemas.fetch_content).sort(),
    ["forceClone","mode","url","urls"]);
  assert.deepEqual(Object.keys(schemas.get_search_content).sort(),
    ["findMode","findText","limit","offset","options","query","queryIndex","responseId","url","urlIndex"]);
  for (const props of Object.values(schemas)) {
    assert.equal("proxy" in props, false);
    assert.equal("provider" in props, false);
  }
});

test("webToolParams forwards allowed optional params, keeps provider controlled, and supports legacy options",()=>{
  assert.deepEqual(
    webToolParams("web_search", {
      query: "pi",
      queries: ["pi", "roam"],
      numResults: 7,
      includeContent: true,
      recencyFilter: "week",
      domainFilter: ["example.com", "-spam.test"],
      category: "news",
      proxy: "http://127.0.0.1:8080",
      provider: "evil",
    }, "exa"),
    {
      query: "pi",
      queries: ["pi", "roam"],
      numResults: 7,
      includeContent: true,
      recencyFilter: "week",
      domainFilter: ["example.com", "-spam.test"],
      category: "news",
      provider: "exa",
    },
  );
  assert.deepEqual(
    webToolParams("source_check", {
      claim: "water boils at 100C",
      queries: ["boiling point"],
      numResults: 3,
      fetchContent: true,
      recencyFilter: "year",
      domainFilter: ["nist.gov"],
      proxy: "http://127.0.0.1:8080",
      provider: "override",
    }, "duckduckgo"),
    {
      claim: "water boils at 100C",
      queries: ["boiling point"],
      numResults: 3,
      fetchContent: true,
      recencyFilter: "year",
      domainFilter: ["nist.gov"],
      provider: "duckduckgo",
    },
  );
  assert.deepEqual(
    webToolParams("fetch_content", {
      url: "https://example.com",
      urls: ["https://example.com/a"],
      mode: "raw",
      forceClone: true,
      proxy: "http://127.0.0.1:8080",
    }),
    {
      url: "https://example.com",
      urls: ["https://example.com/a"],
      mode: "raw",
      forceClone: true,
    },
  );
  assert.deepEqual(
    webToolParams("get_search_content", {
      responseId: "abc",
      offset: 20,
      findText: ["needle"],
      findMode: "fuzzy",
      options: { offset: 5, limit: 100, queryIndex: 1, urlIndex: 2, query: "q", url: "u", proxy: "ignored" },
    }),
    {
      responseId: "abc",
      offset: 20,
      limit: 100,
      queryIndex: 1,
      urlIndex: 2,
      query: "q",
      url: "u",
      findText: ["needle"],
      findMode: "fuzzy",
    },
  );
  assert.deepEqual(
    webToolParams("fetch_content", { url: "https://example.com", mode: undefined }),
    { url: "https://example.com" },
  );
});

test("fetch_content accepts HTTP(S) batches and rejects local paths even with a fallback URL", () => {
  const valid = {url: "http://example.com", urls: ["  HTTPS://example.com/test.pdf ", "https://example.com"]};
  assert.deepEqual(webToolParams("fetch_content", valid), valid);
  for (const url of [" file:///mock.pdf ", "/mock.pdf", "./movie.mp4", "C:\\mock.pdf", "ftp://example.com", "https://"]) {
    assert.throws(() => webToolParams("fetch_content", {url, urls: [" "]}), /HTTP\(S\)/);
    assert.throws(() => webToolParams("fetch_content", {url: valid.url, urls: [...valid.urls, url]}), /HTTP\(S\)/);
  }
});

test("web-search.json rejects providers unavailable in the pinned MCP and keeps Bright Data fetch", () => {
  for (const name of ["search1api", "serpdive", "brightdata", "serpbase", "serpapi", "serper", "serply",
    "xcrawl", "searchapi", "outcrawl", "sofya", "cloro", "autom", "specstream", "kimi"]) {
    assert.throws(() => parseWebSearchConfig({searchRouting: {providers: ["exa", name]}}), /searchRouting.providers contains invalid provider/);
  }
  for (const name of ["search1api", "specstream"]) {
    assert.throws(() => parseWebSearchConfig({fetchRouting: {providers: ["http", name]}}), /fetchRouting.providers contains invalid provider/);
  }
  const fetchRouting = {providers: ["http", "brightdata"], allowRemoteHostedProviders: true};
  assert.deepEqual(parseWebSearchConfig({fetchRouting}).fetchRouting, fetchRouting);
});

test("Server removes pui-research-* temp directories on close and on startup failure",async()=>{
  const saved = { TEMP: process.env.TEMP, TMP: process.env.TMP, TMPDIR: process.env.TMPDIR };
  const isolatedTmp = mkdtempSync(join(tmpdir(), "pui-research-test-tmp-"));
  const fakeModules = mkdtempSync(join(tmpdir(), "pui-research-test-mod-"));
  const fakePkg = join(fakeModules, "pi-web-access");
  mkdirSync(join(fakePkg, "dist"), { recursive: true });
  writeFileSync(join(fakePkg, "package.json"), JSON.stringify({ version: "0.49.0" }));
  writeFileSync(join(fakePkg, "dist", "mcp-cli.js"), "process.exit(1);\n");
  process.env.TEMP = process.env.TMP = process.env.TMPDIR = isolatedTmp;
  try {
    const failing = new Server(false, fakeModules);
    await assert.rejects(failing.client());
    assert.deepEqual(readdirSync(isolatedTmp).filter(name => name.startsWith("pui-research-")), []);

    const ok = new Server(false);
    try {
      await ok.client();
      assert.equal(readdirSync(isolatedTmp).filter(name => name.startsWith("pui-research-")).length, 1);
    } finally {
      await ok.close();
    }
    assert.deepEqual(readdirSync(isolatedTmp).filter(name => name.startsWith("pui-research-")), []);
  } finally {
    for (const key of ["TEMP", "TMP", "TMPDIR"] as const) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    rmSync(isolatedTmp, { recursive: true, force: true });
    rmSync(fakeModules, { recursive: true, force: true });
    assert.equal(existsSync(isolatedTmp), false);
    assert.equal(existsSync(fakeModules), false);
  }
});

test("web-search.json config preserves HTTP-only defaults, validates strictly, and never allows proxy", () => {
  const dir = mkdtempSync(join(tmpdir(), "pui-web-cfg-"));
  try {
    // Missing file returns safe defaults.
    assert.deepEqual(loadWebSearchConfig(dir), cloneDefaultWebSearchConfig());
    assert.deepEqual(loadWebSearchConfig(dir).fetchRouting, { providers: ["http"], allowRemoteHostedProviders: false });

    // Partial searchRouting preserves HTTP-only fetch defaults.
    const partial = parseWebSearchConfig({ searchRouting: { providers: ["duckduckgo"] } });
    assert.deepEqual(partial.searchRouting.providers, ["duckduckgo"]);
    assert.deepEqual(partial.fetchRouting, { providers: ["http"], allowRemoteHostedProviders: false });
    assert.equal(partial.workflow, "none");

    // Explicit fetchRouting still defaults allowRemoteHostedProviders to false.
    const explicitFetch = parseWebSearchConfig({ fetchRouting: { providers: ["http", "jina"] } });
    assert.deepEqual(explicitFetch.fetchRouting, { providers: ["http", "jina"], allowRemoteHostedProviders: false });

    // Valid full config accepted.
    const full = parseWebSearchConfig({
      searchRouting: {
        providers: ["exa", "duckduckgo"],
        useCurrentModel: false,
        fallbackOn: ["quota", "network", "off-topic"],
        timeoutMs: 5000,
        offTopicModel: "typesafe/jev-latest",
      },
      fetchRouting: { providers: ["http"], allowRemoteHostedProviders: false },
      workflow: "auto-summary",
    });
    assert.equal(full.workflow, "auto-summary");
    assert.equal(full.searchRouting.timeoutMs, 5000);

    // proxy rejected at root and nested levels, plus invalid shapes/values.
    for (const bad of [
      null,
      [],
      { proxy: "http://127.0.0.1:8080" },
      { searchRouting: { proxy: "http://127.0.0.1:8080" } },
      { fetchRouting: { proxy: "http://127.0.0.1:8080" } },
      { unknownKey: true },
      { searchRouting: { providers: [] } },
      { searchRouting: { providers: ["not-a-provider"] } },
      { searchRouting: { providers: ["exa", "exa"] } },
      { searchRouting: { fallbackOn: ["off-topic"] } },
      { searchRouting: { timeoutMs: 0 } },
      { searchRouting: { timeoutMs: 999999 } },
      { fetchRouting: { providers: ["bad"] } },
      { fetchRouting: { allowRemoteHostedProviders: "yes" } },
      { workflow: "invalid" },
    ]) {
      assert.throws(() => parseWebSearchConfig(bad), /Invalid web-search\.json/);
    }

    // Invalid JSON on disk fails clearly.
    writeFileSync(join(dir, "web-search.json"), "{");
    assert.throws(() => loadWebSearchConfig(dir), /Invalid web-search\.json/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("Routing honors searchRouting.providers from PUI_ROAM_CONFIG_DIR/web-search.json", async () => {
  const prev = process.env.PUI_ROAM_CONFIG_DIR;
  const dir = mkdtempSync(join(tmpdir(), "pui-web-route-"));
  process.env.PUI_ROAM_CONFIG_DIR = dir;
  try {
    writeFileSync(join(dir, "web-search.json"), JSON.stringify({
      searchRouting: { providers: ["duckduckgo"] },
    }));
    const route = new Routing();
    const calls: string[] = [];
    await route.search(async (provider) => {
      calls.push(provider);
      return { content: [] };
    });
    assert.deepEqual(calls, ["duckduckgo"]);
  } finally {
    if (prev === undefined) delete process.env.PUI_ROAM_CONFIG_DIR;
    else process.env.PUI_ROAM_CONFIG_DIR = prev;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("web-search.json uses explicit, environment, then managed config directories", async t => {
  const root = await fs.mkdtemp(join(tmpdir(), "pui-research-"));
  const previous = process.env.PUI_ROAM_CONFIG_DIR;
  t.after(async () => {
    if (previous === undefined) delete process.env.PUI_ROAM_CONFIG_DIR;
    else process.env.PUI_ROAM_CONFIG_DIR = previous;
    await fs.rm(root, { recursive: true, force: true });
  });
  delete process.env.PUI_ROAM_CONFIG_DIR;
  const dir = join(root, "config");
  const file = (path: string) => join(root, "plugins", "pui-research", path);
  const load = (dir?: string) => loadWebSearchConfig(dir, file).workflow;
  assert.equal(load(), "none");
  assert.equal(loadWebSearchConfig().workflow, "none");
  await fs.mkdir(dir);
  assert.deepEqual(load(), "none");
  const path = join(dir, "web-search.json");
  await fs.writeFile(path, JSON.stringify({ workflow: "auto-summary" }));
  assert.deepEqual(load(), "auto-summary");
  const outside = (path: string) => join(root, "other", "pui-research", path);
  assert.equal(loadWebSearchConfig(undefined, outside).workflow, "none");
  process.env.PUI_ROAM_CONFIG_DIR = root;
  assert.deepEqual(load(), "none");
  assert.deepEqual(load(dir), "auto-summary");
  process.env.PUI_ROAM_CONFIG_DIR = "";
  await fs.writeFile(path, "{");
  assert.throws(() => load(), /Invalid web-search\.json/);
});

test("MCP discovery validates managed and standalone runtimes and keeps both package pins", async t => {
  const root = await fs.mkdtemp(join(tmpdir(), "pui-runtime-"));
  const base = process.platform === "win32" ? "LOCALAPPDATA" : "XDG_DATA_HOME";
  const previous = process.env[base];
  const modules = process.env.PUI_ROAM_MODULES;
  t.after(async () => {
    if (previous === undefined) delete process.env[base];
    else process.env[base] = previous;
    if (modules === undefined) delete process.env.PUI_ROAM_MODULES;
    else process.env.PUI_ROAM_MODULES = modules;
    await fs.rm(root, { recursive: true, force: true });
  });
  delete process.env.PUI_ROAM_MODULES;
  process.env[base] = root;
  const file = (path: string) => join(root, "plugins", "pui-research", path);
  const server = (browser = false) => new Server(browser, undefined, file);
  const pointer = join(root, ".pui-runtime.json");
  const modulesDir = join(root, "modules");
  await assert.rejects(server().client(), /Cannot locate the MCP modules directory/);
  for (const raw of [
    "{",
    JSON.stringify({ schemaVersion: 2, modulesDir: root }),
    JSON.stringify({ schemaVersion: 1, modulesDir: "node_modules" }),
    JSON.stringify({ schemaVersion: 1, modulesDir: pointer }),
    JSON.stringify({ schemaVersion: 1, modulesDir }),
  ]) {
    await fs.writeFile(pointer, raw);
    await assert.rejects(server().client(), /Cannot locate the MCP modules directory/);
  }

  const app = join(root, "pui-roam", "app");
  const standalone = join(app, "node_modules");
  const marker = join(app, ".pui-roam-runtime");
  const owner = "pui-roam-standalone";
  await fs.mkdir(app, { recursive: true });
  await fs.writeFile(marker, JSON.stringify({ schemaVersion: 1, owner }));
  assert.equal(server().modules, undefined);
  await fs.mkdir(standalone);
  assert.equal(server().modules, standalone);
  for (const invalid of [{ schemaVersion: 2, owner }, { schemaVersion: 1, owner: "other" }]) {
    await fs.writeFile(marker, JSON.stringify(invalid));
    assert.equal(server().modules, undefined);
  }
  await fs.writeFile(marker, JSON.stringify({ schemaVersion: 1, owner }));
  await fs.mkdir(modulesDir);
  assert.equal(server().modules, modulesDir);
  for (const [pkg, version] of [["pi-web-access", "0.49.0"], ["@playwright/mcp", "0.0.88"]]) {
    await fs.mkdir(join(modulesDir, pkg), { recursive: true });
    await fs.writeFile(join(modulesDir, pkg, "package.json"), '{"version":"9.9.9"}');
    await assert.rejects(server(pkg === "@playwright/mcp").client(), { message: "Expected " + pkg + "@" + version });
  }
  process.env.PUI_ROAM_MODULES = root;
  assert.equal(server().modules, root);
  assert.equal(new Server(false, standalone, file).modules, standalone);
});
