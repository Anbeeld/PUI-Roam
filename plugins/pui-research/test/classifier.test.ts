import test from "node:test";
import assert from "node:assert/strict";
import { failure } from "../classifier.ts";
import { Routing, Server } from "../servers.ts";

for (const message of ["Exa MCP returned an empty response", "Exa MCP returned empty content",
                       "Exa MCP returned no parseable results: sample"]) {
  test(message + " retries without cooldown", async () => {
    const claim = "quota";
    const route = new Routing(() => 0);
    const calls: string[] = [];
    for (const text of [
      `**Provider:** exa\n\nError: ${message}\n\n`,
      `# Source check: ${claim}\nSearch errors: ${claim}: ${message}\nArtifact responseId: 429.`
    ]) {
      await route.search(async provider => {
        calls.push(provider);
        return { isError: provider === "exa", content: [{ type: "text", text }] };
      }, undefined, claim);
    }
    assert.deepEqual(calls, ["exa", "duckduckgo", "exa", "duckduckgo"]);
  });
}

test("DuckDuckGo HTTP 403 bot check cools down; plain 403 stops", () => {
  assert.equal(failure({
    isError: true,
    content: [{ type: "text", text: "DuckDuckGo blocked the request with a bot check (HTTP 403, rate limited); use another search provider" }]
  }), "quota");
  assert.equal(failure({
    isError: true,
    content: [{ type: "text", text: "HTTP 403 Forbidden" }]
  }), "stop");
});

test("**Providers used:** classifies error blocks and ignores echoed query text", () => {
  const echo = `**Providers used:** Query 1: exa; Query 2: exa\n\n## Query: "quota 429"\n\nError: Exa MCP error 401: unauthorized\n\n## Query: "second"\n\nError: Exa MCP error 401: unauthorized\n\n`;
  assert.equal(failure({ isError: true, content: [{ type: "text", text: echo }] }), "stop");
  const retry = `**Providers used:** Query 1: exa; Query 2: exa\n\n## Query: "a"\n\nError: Exa MCP returned an empty response\n\n`;
  assert.equal(failure({ isError: true, content: [{ type: "text", text: retry }] }), "retry");
  const quota = `**Providers used:** Query 1: exa; Query 2: exa\n\n## Query: "a"\n\nError: Exa MCP error 401: unauthorized\n\n## Query: "b"\n\nError: DuckDuckGo blocked the request with a bot check (HTTP 403, rate limited)\n\n`;
  assert.equal(failure({ isError: true, content: [{ type: "text", text: quota }] }), "quota");
});

test("Server.close swallows startup rejection so sibling shutdown finishes", async () => {
  const failing = new Server(false, "");
  await assert.rejects(failing.client());
  const sibling = new Server(false, undefined);
  await Promise.all([failing.close(), sibling.close()]);
});

test("Routing.search catches thrown transport errors and falls back to duckduckgo", async () => {
  const route = new Routing(() => 0);
  const calls: string[] = [];
  const res = await route.search(async provider => {
    calls.push(provider);
    if (provider === "exa") throw new Error("transport broke");
    return { content: [{ type: "text", text: "ok" }] };
  });
  assert.deepEqual(calls, ["exa", "duckduckgo"]);
  assert.equal(res.content[0].type === "text" && res.content[0].text, "ok");
  const controller = new AbortController();
  await assert.rejects(route.search(async provider => {
    calls.push(provider);
    controller.abort(new Error("aborted"));
    throw new Error("aborted");
  }, controller.signal), /aborted/);
});
