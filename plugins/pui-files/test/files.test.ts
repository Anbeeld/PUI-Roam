import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { testHarness, testServer, TEST_MODEL_PROVIDER } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxToolCall, NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { search } from "../worker.ts";

async function fixture(plugins: string[]) {
  if (process.platform !== "win32") return testServer({ plugins }, ctx);
  // The Roam fixture links plugin directories. Junctions work without Developer Mode.
  const link = fs.symlink;
  try {
    fs.symlink = (target, path, type) => link(target, path, type === "dir" ? "junction" : type);
    syncBuiltinESMExports();
    return await testServer({ plugins }, ctx);
  } finally {
    fs.symlink = link;
    syncBuiltinESMExports();
  }
}

test("bounded literal search and workspace boundary", async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), "pui-files-"));
  const cwd = join(dir, "workspace");
  const env = new NodeExecutionEnv({cwd});
  await fs.mkdir(cwd);
  await fs.mkdir(join(cwd, "source"));
  const file = join(cwd, "source", "index.ts");
  await fs.writeFile(file, "hello\nworld\n");
  await fs.symlink(dir, join(cwd, "link"), "junction");
  t.after(async () => {
    await fs.unlink(join(cwd, "link"));
    await fs.unlink(file);
    await fs.rmdir(join(cwd, "source"));
    await fs.rmdir(cwd);
    await fs.rmdir(dir);
  });
  assert.deepEqual((await search(env, ctx, "ls")).matches, ["source/"]);
  assert.deepEqual((await search(env, ctx, "find", ".", ".ts")).matches, ["source/index.ts"]);
  assert.deepEqual((await search(env, ctx, "grep", "source", "world")).matches, ["source/index.ts:2:world"]);
  for (const path of ["link", "../", "/absolute", "C:\\test", "source/../..", ".env"]) {
    await assert.rejects(search(env, ctx, "ls", path), /relative|Linked/);
  }
  await fs.writeFile(file, "hello\n".repeat(105));
  const hits = await search(env, ctx, "grep", ".", "hello");
  assert.equal(hits.truncated, true);
  assert.equal(hits.matches.length, 100);
});

test("grep strips CRLF, windows long lines, and handles omitted item.size", async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), "pui-files-edge-"));
  const env = new NodeExecutionEnv({ cwd: dir });
  const needle = "TARGET_NEEDLE";
  const longLine = "a".repeat(600) + needle + "b".repeat(400);
  await fs.writeFile(join(dir, "crlf.txt"), "first\r\n" + longLine + "\r\n");
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  const res = await search(env, ctx, "grep", ".", needle);
  assert.equal(res.matches.length, 1);
  const match = res.matches[0];
  assert.ok(match.startsWith("crlf.txt:2:…"));
  assert.ok(match.includes(needle));
  assert.ok(match.endsWith("…"));
  assert.ok(!match.includes("\r"));

  // Simulate an ExecutionEnv that omits size from both dir entry and reader.info().
  const wrapped: typeof env = Object.create(env);
  wrapped.openDirReader = async (p, c) => {
    const r = await env.openDirReader(p, c);
    if (!r.ok) return r;
    const reader = r.value;
    return {
      ok: true,
      value: {
        close: (cx) => reader.close(cx),
        async next(max, cx) {
          const page = await reader.next(max, cx);
          if (!page.ok) return page;
          return { ok: true, value: { done: page.value.done, entries: page.value.entries.map(({ size: _, ...rest }) => rest) } };
        }
      }
    };
  };
  wrapped.openBinaryReader = async (p, opts, c) => {
    const r = await env.openBinaryReader(p, opts, c);
    if (!r.ok) return r;
    const reader = r.value;
    return {
      ok: true,
      value: {
        ...reader,
        close: (cx) => reader.close(cx),
        read: (off, len, cx) => reader.read(off, len, cx),
        async info(cx) {
          const info = await reader.info(cx);
          if (!info.ok) return info;
          const { size: _, ...rest } = info.value;
          return { ok: true, value: rest };
        }
      }
    };
  };
  const omittedSizeRes = await search(wrapped, ctx, "grep", ".", needle);
  assert.deepEqual(omittedSizeRes.matches, res.matches);
});

test("regex grep matches patterns and rejects invalid regex", async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), "pui-files-regex-"));
  const env = new NodeExecutionEnv({ cwd: dir });
  await fs.writeFile(join(dir, "code.ts"), "const foo1 = 10;\nconst bar22 = 20;\nconst baz = 30;\n");
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  const hits = await search(env, ctx, "grep", ".", "(foo|bar)\\d+", { regex: true });
  assert.deepEqual(hits.matches, ["code.ts:1:const foo1 = 10;", "code.ts:2:const bar22 = 20;"]);
  await assert.rejects(search(env, ctx, "grep", ".", "[unclosed", { regex: true }), /Invalid regular expression/);
  await assert.rejects(search(env, ctx, "grep", ".", "a".repeat(257), { regex: true }), /1–256/);
});

test("glob filters find and grep across relative paths", async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), "pui-files-glob-"));
  const env = new NodeExecutionEnv({ cwd: dir });
  await fs.mkdir(join(dir, "src", "sub"), { recursive: true });
  await fs.mkdir(join(dir, "docs"), { recursive: true });
  await fs.writeFile(join(dir, "src", "app.ts"), "token match\n");
  await fs.writeFile(join(dir, "src", "app.js"), "token match\n");
  await fs.writeFile(join(dir, "src", "sub", "util.ts"), "token match\n");
  await fs.writeFile(join(dir, "docs", "note.ts"), "token match\n");
  await fs.writeFile(join(dir, "src", "a1.txt"), "token match\n");
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });
  assert.deepEqual((await search(env, ctx, "find", ".", "a", { glob: "*.ts" })).matches, ["src/app.ts"]);
  assert.deepEqual((await search(env, ctx, "find", ".", ".", { glob: "src/**/*.ts" })).matches.sort(), ["src/app.ts", "src/sub/util.ts"]);
  assert.deepEqual((await search(env, ctx, "grep", ".", "token match", { glob: "src/**/*.ts" })).matches.sort(), [
    "src/app.ts:1:token match",
    "src/sub/util.ts:1:token match",
  ]);
  assert.deepEqual((await search(env, ctx, "grep", ".", "token match", { glob: "a?.txt" })).matches, [
    "src/a1.txt:1:token match",
  ]);
  await assert.rejects(search(env, ctx, "find", ".", "a", { glob: "" }), /glob pattern/);
});

test(".gitignore filtering supports comments, negation, dir rules, anchoring, nested files, ignored:true, and always skips secrets", async t => {
  const dir = await fs.mkdtemp(join(tmpdir(), "pui-files-gi-"));
  const env = new NodeExecutionEnv({ cwd: dir });
  await fs.mkdir(join(dir, "dist"), { recursive: true });
  await fs.mkdir(join(dir, "nested", "sub"), { recursive: true });
  await fs.mkdir(join(dir, "node_modules", "pkg"), { recursive: true });
  await fs.mkdir(join(dir, ".git"), { recursive: true });
  await fs.writeFile(join(dir, ".gitignore"), [
    "# comment line",
    "*.log",
    "!keep.log",
    "dist/",
    "/root-only.txt",
    "nested/**/*.tmp",
    "",
  ].join("\n"));
  await fs.writeFile(join(dir, "drop.log"), "secret-needle\n");
  await fs.writeFile(join(dir, "keep.log"), "secret-needle\n");
  await fs.writeFile(join(dir, "dist", "bundle.js"), "secret-needle\n");
  await fs.writeFile(join(dir, "root-only.txt"), "secret-needle\n");
  await fs.writeFile(join(dir, "nested", "root-only.txt"), "secret-needle\n");
  await fs.writeFile(join(dir, "nested", ".gitignore"), "local.ign\n");
  await fs.writeFile(join(dir, "nested", "local.ign"), "secret-needle\n");
  await fs.writeFile(join(dir, "nested", "sub", "cache.tmp"), "secret-needle\n");
  await fs.writeFile(join(dir, ".env"), "secret-needle\n");
  await fs.writeFile(join(dir, ".env.local"), "secret-needle\n");
  await fs.writeFile(join(dir, ".envrc"), "secret-needle\n");
  await fs.writeFile(join(dir, "nested", ".env-test"), "secret-needle\n");
  await fs.mkdir(join(dir, "nested", ".ENVdir"));
  await fs.writeFile(join(dir, "nested", ".ENVdir", "env.ts"), "secret-needle\n");
  await fs.writeFile(join(dir, "env.ts"), "public example\n");
  await fs.writeFile(join(dir, "cert.pem"), "secret-needle\n");
  await fs.writeFile(join(dir, "private.key"), "secret-needle\n");
  await fs.writeFile(join(dir, "store.pfx"), "secret-needle\n");
  await fs.writeFile(join(dir, ".npmrc"), "secret-needle\n");
  await fs.writeFile(join(dir, "node_modules", "pkg", "index.js"), "secret-needle\n");
  await fs.writeFile(join(dir, ".git", "config"), "secret-needle\n");
  t.after(async () => {
    await fs.rm(dir, { recursive: true, force: true });
  });

  const filtered = await search(env, ctx, "grep", ".", "secret-needle");
  assert.deepEqual(filtered.matches.sort(), [
    "keep.log:1:secret-needle",
    "nested/root-only.txt:1:secret-needle",
  ]);
  assert.ok(filtered.omitted > 0);

  // Explicitly targeting an ignored directory still respects .gitignore unless ignored:true.
  const ignoredDir = await search(env, ctx, "grep", "dist", "secret-needle");
  assert.deepEqual(ignoredDir.matches, []);
  const ignoredDirShown = await search(env, ctx, "grep", "dist", "secret-needle", { ignored: true });
  assert.deepEqual(ignoredDirShown.matches, ["dist/bundle.js:1:secret-needle"]);

  // ignored:true returns gitignored files but NEVER secrets, .git, or node_modules.
  const withIgnored = await search(env, ctx, "grep", ".", "secret-needle", { ignored: true });
  assert.deepEqual(withIgnored.matches.sort(), [
    "dist/bundle.js:1:secret-needle",
    "drop.log:1:secret-needle",
    "keep.log:1:secret-needle",
    "nested/local.ign:1:secret-needle",
    "nested/root-only.txt:1:secret-needle",
    "nested/sub/cache.tmp:1:secret-needle",
    "root-only.txt:1:secret-needle",
  ]);
  const lsIgnored = await search(env, ctx, "ls", ".", "", { ignored: true });
  for (const forbidden of [".env", ".env.local", ".envrc", "cert.pem", "private.key", "store.pfx", ".npmrc", "node_modules/", ".git/"]) {
    assert.ok(!lsIgnored.matches.includes(forbidden), `expected ${forbidden} to remain skipped`);
  }
  assert.deepEqual((await search(env, ctx, "find", ".", "env", { ignored: true })).matches, ["env.ts"]);
  await assert.rejects(search(env, ctx, "ls", "nested/.ENVdir", "", { ignored: true }), /workspace-relative/);
});

test("Roam code-mode exposes pui_files and fails closed without a workspace", async () => {
  const plugins = [resolve(import.meta.dirname, "..")];
  const server = await fixture([...plugins, TEST_MODEL_PROVIDER]);
  try {
    const h = await testHarness(server, { plugins }, ctx);
    try {
      for (const name of ["grep", "find", "ls"]) {
        const code = 'console.log(await tools.pui_files__' + name + '({query:"test"}))';
        h.respond([fauxAssistantMessage(fauxToolCall("codemode", {code}), {stopReason:"toolUse"}), fauxAssistantMessage("done")]);
        await h.ask("test", ctx);
        assert.match(h.results().at(-1)!.text, /No workspace location selected/);
      }
    } finally { await h.close(ctx); }
  } finally { await server.close(ctx); }
});
