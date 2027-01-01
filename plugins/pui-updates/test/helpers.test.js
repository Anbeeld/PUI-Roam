import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { mkdirSync, mkdtempDisposableSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { catalogs } from "../messages.ts";
import { pluginTexts } from "../../pui-translations/plugin-texts.ts";
import {
  managedRoot, runtime, target, maintenance, launch, checkRelease, defaults, automatic,
} from "../helpers.ts";

function fixture(t) {
  const { path: root, remove } = mkdtempDisposableSync(join(tmpdir(), "updates-"));
  t.after(remove);
  const app = join(root, "app");
  const modulesDir = join(app, "node_modules");
  mkdirSync(join(modulesDir, "node", "bin"), { recursive: true });
  mkdirSync(join(app, "scripts"));
  const script = join(app, "scripts", "roam.js");
  writeFileSync(script, "");
  writeFileSync(join(app, "package.json"), JSON.stringify({ name: "pui-roam", version: "1.0.3" }));
  return { root, app, modulesDir, script };
}

test("installed manifest, explicit modules, runtime pointer and bundled Node", t => {
  const { root, app, modulesDir } = fixture(t);
  assert.equal(managedRoot(join(root, "plugins", "pui-updates", "plugin.json")), root);
  assert.throws(() => managedRoot(join(root, "other", "plugin.json")));
  assert.equal(runtime(root, { PUI_ROAM_MODULES: modulesDir }, root).node, process.execPath);
  writeFileSync(join(root, ".pui-runtime.json"), JSON.stringify({ schemaVersion: 1, modulesDir }));
  const node = join(modulesDir, "node", "bin", process.platform === "win32" ? "node.exe" : "node");
  writeFileSync(node, "");
  const found = runtime(root, { PUI_ROAM_MODULES: "relative" }, root);
  assert.equal(found.node, node);
  assert.equal(found.app, app);
  assert.equal(found.currentVersion, "1.0.3");
});

test("default standalone requires ownership, including home fallback", t => {
  const { root } = fixture(t);
  const app = join(root, ...(process.platform === "win32" ? ["AppData", "Local"] : [".local", "share"]), "pui-roam", "app");
  mkdirSync(join(app, "scripts"), { recursive: true });
  writeFileSync(join(app, "package.json"), '{"name":"pui-roam","version":"1.2.3"}');
  writeFileSync(join(app, "scripts", "roam.js"), "");
  assert.equal(runtime(root, {}, root), undefined);
  writeFileSync(join(app, ".pui-roam-runtime"), '{"owner":"pui-roam-standalone","schemaVersion":1}');
  assert.equal(runtime(root, {}, root).installMode, "standalone");
});

test("explicit modules take precedence over a pointer, then an owned standalone", t => {
  const { root, app, modulesDir } = fixture(t);
  const other = fixture(t);
  const third = fixture(t);
  const base = join(third.root, "data");
  const standalone = join(base, "pui-roam", "app");
  mkdirSync(join(standalone, "scripts"), { recursive: true });
  writeFileSync(join(standalone, "package.json"), '{"name":"pui-roam","version":"1.0.4"}');
  writeFileSync(join(standalone, "scripts", "roam.js"), "");
  writeFileSync(join(standalone, ".pui-roam-runtime"), '{"owner":"pui-roam-standalone","schemaVersion":1}');
  const env = { LOCALAPPDATA: base, XDG_DATA_HOME: base };
  writeFileSync(join(root, ".pui-runtime.json"), JSON.stringify({ schemaVersion: 1, modulesDir: other.modulesDir }));
  assert.equal(runtime(root, { ...env, PUI_ROAM_MODULES: modulesDir }).app, app);
  assert.equal(runtime(root, env).app, other.app);
  writeFileSync(join(other.app, ".pui-roam-runtime"), '{"owner":"foreign","schemaVersion":1}');
  assert.equal(runtime(root, env).app, standalone);
});

test("infer only exact named roots and remove conflicting environment", () => {
  const home = tmpdir();
  const env = { PUI_ROAM_PI: "wrong", PUI_ROAM_DIR: "wrong" };
  const root = join(home, ".config", "pi", "server", "main");
  assert.deepEqual(target(root, env, home), { args: ["--pi", "main"], env: {} });
  assert.deepEqual(target(home, env, home), { args: [], env: { PUI_ROAM_DIR: home } });
});

test("maintenance includes a lock being created and excludes raw error text", t => {
  const { root } = fixture(t);
  assert.equal(maintenance(root).busy, false);
  mkdirSync(join(root, ".pui-busy"));
  assert.equal(maintenance(root).busy, true);
  writeFileSync(join(root, ".pui-busy", "owner.json"), "{}");
  mkdirSync(join(root, ".pui-releases"));
  writeFileSync(join(root, ".pui-releases", "last.log"), "command=self-update\r\nstatus=error\r\nerror=private detail\r\n");
  assert.deepEqual(maintenance(root), { busy: true, lastUpdate: "error" });
});

test("handoff waits for spawn, detaches, ignores streams and unrefs", async t => {
  const { root, app, modulesDir, script } = fixture(t);
  const tools = runtime(root, { PUI_ROAM_MODULES: modulesDir }, root);
  let unref = false;
  await launch(root, tools, (node, args, options) => {
    assert.equal(node, process.execPath);
    assert.deepEqual(args, [script, "self-update", "--json"]);
    assert.equal(options.env.PUI_ROAM_DIR, root);
    assert.equal(options.cwd, app);
    assert.equal(options.detached, true);
    assert.equal(options.windowsHide, true);
    assert.equal(options.stdio, "ignore");
    const child = new EventEmitter();
    child.unref = () => { unref = true; };
    queueMicrotask(() => child.emit("spawn"));
    return child;
  });
  assert.ok(unref);
  await assert.rejects(launch(root, tools, () => {
    const child = new EventEmitter();
    queueMicrotask(() => child.emit("error", Error("private detail")));
    return child;
  }), { message: "launchFailed" });
  mkdirSync(join(root, ".pui-busy"));
  await assert.rejects(launch(root, tools, assert.fail), /busy/);
});

test("check accepts CLI JSON and suppresses private diagnostics", async t => {
  const { root, modulesDir, script } = fixture(t);
  const tools = runtime(root, { PUI_ROAM_MODULES: modulesDir }, root);
  writeFileSync(script, `if (process.argv.slice(2).join(" ") !== "self-update --check --json") process.exit(1);
    console.log(JSON.stringify({ ok: true, targetVersion: "1.0.4", updateAvailable: true }));`);
  assert.deepEqual(await checkRelease(root, tools), { latestVersion: "1.0.4", updateAvailable: true });
  writeFileSync(script, 'console.error("private detail"); process.exit(1)');
  await assert.rejects(checkRelease(root, tools), { message: "checkFailed" });
});

test("automatic handoff requires opt-in, availability and idle maintenance", () => {
  assert.deepEqual(defaults, { autoUpdate: false, intervalHours: 24 });
  assert.equal(automatic(defaults, true, false), false);
  const on = { ...defaults, autoUpdate: true };
  assert.equal(automatic(on, true, false), true);
  assert.equal(automatic(on, false, false), false);
  assert.equal(automatic(on, true, true), false);
});

test("all nine catalogs and eight translated plugin entries are complete", () => {
  const locales = ["de", "en", "es", "fr", "ja", "ko", "ru", "zh-Hans", "zh-Hant"];
  assert.deepEqual(Object.keys(catalogs).sort(), locales);
  assert.deepEqual(pluginTexts.map(row => row.locale).sort(), locales.filter(locale => locale !== "en"));
  for (const { locale, plugins } of pluginTexts) {
    assert.equal(plugins["pui.updates"].title, catalogs[locale].title);
    assert.ok(plugins["pui.updates"].description.trim());
  }
  for (const catalog of Object.values(catalogs)) {
    assert.ok(catalog.autoNote(1).trim());
    assert.match(catalog.autoNote(24), /24/);
    assert.deepEqual(Object.keys(catalog).sort(), Object.keys(catalogs.en).sort());
    for (const [key, entry] of Object.entries(catalog)) {
      assert.equal(typeof entry, typeof catalogs.en[key]);
      if (typeof entry === "function") assert.equal(entry.length, catalogs.en[key].length);
      else assert.ok(entry.trim());
    }
  }
});
