import { spawn } from "node:child_process";
import { lstatSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative } from "node:path";

export const defaults = { autoUpdate: false, intervalHours: 24 };

export function automatic(settings: typeof defaults, available: boolean, busy: boolean) {
  return settings.autoUpdate && available && !busy;
}

export function managedRoot(manifest: string) {
  const plugins = dirname(dirname(manifest));
  if (!isAbsolute(manifest) || basename(plugins) !== "plugins") throw Error("Invalid plugin directory");
  return dirname(plugins);
}

function metadata(file: string) {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    // A missing or unreadable candidate cannot identify the runtime.
    return undefined;
  }
}

const stat = (path: string) => lstatSync(path, { throwIfNoEntry: false });
const windows = process.platform === "win32";
const version = /^\d+\.\d+\.\d+$/;

export function runtime(root: string, env = process.env, home = homedir()) {
  const pointer = metadata(join(root, ".pui-runtime.json"));
  const base = windows ? env.LOCALAPPDATA || join(home, "AppData", "Local")
    : env.XDG_DATA_HOME || join(home, ".local", "share");
  const fallback = join(base, "pui-roam", "app");
  const candidates = [env.PUI_ROAM_MODULES, pointer?.schemaVersion === 1 && pointer.modulesDir].filter(Boolean);
  for (const modules of [...candidates, undefined]) {
    if (modules !== undefined && (typeof modules !== "string" || !isAbsolute(modules) || basename(modules) !== "node_modules")) continue;
    const app = modules ? dirname(modules) : fallback;
    if (!isAbsolute(app)) continue;
    try {
      const marker = join(app, ".pui-roam-runtime");
      const standalone = stat(marker);
      if (standalone) {
        if (!standalone.isFile() || !stat(app)?.isDirectory()) continue;
        const data = metadata(marker);
        if (data?.schemaVersion !== 1 || data.owner !== "pui-roam-standalone") continue;
      } else if (!modules) continue;
      const pkg = metadata(join(app, "package.json"));
      const script = join(app, "scripts", "roam.js");
      if (pkg?.name !== "pui-roam" || typeof pkg.version !== "string" || !version.test(pkg.version) || !stat(script)?.isFile()) continue;
      const bundled = join(app, "node_modules", "node", "bin", windows ? "node.exe" : "node");
      const node = statSync(bundled, { throwIfNoEntry: false })?.isFile() ? bundled : process.execPath;
      return { app, node, script, currentVersion: pkg.version, installMode: standalone ? "standalone" as const : "checkout" as const };
    } catch {
      // Try the next source when this installation is inaccessible.
    }
  }
}

type Runtime = NonNullable<ReturnType<typeof runtime>>;

export function target(root: string, source = process.env, home = homedir()) {
  const env = { ...source };
  for (const key of Object.keys(env)) {
    const name = windows ? key.toUpperCase() : key;
    if (name === "PUI_ROAM_DIR" || name === "PUI_ROAM_PI") delete env[key];
  }
  const xdg = env.XDG_CONFIG_HOME;
  const base = !windows && process.platform !== "darwin" && xdg && isAbsolute(xdg) ? xdg : join(home, ".config");
  const name = relative(join(base, "pi", "server"), root);
  if (/^[a-z0-9][a-z0-9_-]{0,31}$/.test(name)) return { args: ["--pi", name], env };
  env.PUI_ROAM_DIR = root;
  return { args: [], env };
}

export function maintenance(root: string) {
  // The directory itself reserves the lock before owner.json is written.
  const busy = !!stat(join(root, ".pui-busy"));
  const file = join(root, ".pui-releases", "last.log");
  let lastUpdate: "ok" | "error" | "none" = "none";
  if (stat(file)?.isFile()) {
    const log = readFileSync(file, "utf8");
    const status = /^status=(ok|error)$/m.exec(log)?.[1];
    if (/^command=(self-update|update)$/m.test(log) && (status === "ok" || status === "error")) lastUpdate = status;
  }
  return { busy, lastUpdate };
}

export async function launch(root: string, tools: Runtime, run = spawn, exited?: (failed: boolean) => void) {
  if (maintenance(root).busy) throw Error("busy");
  const { env, args } = target(root);
  await new Promise<void>((resolve, reject) => {
    const child = run(tools.node, [tools.script, "self-update", "--json", ...args], {
      cwd: tools.app, env, detached: true, stdio: "ignore", windowsHide: true,
    });
    child.once("error", () => reject(Error("launchFailed")));
    child.once("exit", code => exited?.(code !== 0));
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
  });
}

export function checkRelease(root: string, tools: Runtime) {
  const { env, args } = target(root);
  return new Promise<{ latestVersion: string; updateAvailable: boolean }>((resolve, reject) => {
    const child = spawn(tools.node, [tools.script, "self-update", "--check", "--json", ...args], {
      cwd: tools.app, env, windowsHide: true, stdio: ["ignore", "pipe", "ignore"],
    });
    const fail = () => reject(Error("checkFailed"));
    const stop = () => {
      child.kill("SIGKILL");
      fail();
    };
    const timeout = setTimeout(stop, 60_000);
    timeout.unref();
    let output = "";
    child.stdout.setEncoding("utf8").on("data", chunk => {
      if (output.length + chunk.length > 65536) return stop();
      output += chunk;
    });
    child.stdout.on("error", stop);
    child.once("error", fail);
    child.once("close", code => {
      clearTimeout(timeout);
      if (code !== 0) return fail();
      try {
        const data = JSON.parse(output);
        if (data?.ok !== true || typeof data.targetVersion !== "string" || !version.test(data.targetVersion)
          || typeof data.updateAvailable !== "boolean") return fail();
        resolve({ latestVersion: data.targetVersion, updateAvailable: data.updateAvailable });
      } catch {
        fail();
      }
    });
  });
}
