import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { constants, copyFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { isAbsolute, join, resolve } from 'node:path';
import { autostartStatus, disableAutostart, enableAutostart } from './autostart.js';
import { applyBranding, restoreBranding, verifyBranding } from './branding.js';
import { validateConfigSchema } from './config-schemas.js';
import { autoUpdate, cliFailureReason, findPartialRecoveryDirs, instanceArgs, manage, parseStatusOutput, redactCliOutput, validateGitRef } from './lifecycle.js';
import { defaultStandaloneDir, installStandalone, uninstallStandalone, validateRepo } from './standalone.js';
import { cliTarget, namedPaths, validatePiName } from './target.js';

const root = resolve(import.meta.dirname, '..');
const loadAutoupdate = () => createRequire(import.meta.url)('./autoupdate.js');
const upstream = join(root, 'node_modules/@earendil-works/pi-roam');
const OPTIONAL_CONFIG_FILES = [
  'model-policy.json',
  'reasoning-summaries.json',
  'session-titles.json',
  'subagents.json',
  'pi-goal.json',
  'web-search.json',
];
const readJSON = file => JSON.parse(readFileSync(file, 'utf8'));
const stat = path => lstatSync(path, { throwIfNoEntry: false });

function writeRuntime(dir) {
  const path = join(dir, '.pui-runtime.json');
  const temp = path + '.' + randomUUID();
  const runtime = { schemaVersion: 1, modulesDir: join(root, 'node_modules') };
  try {
    writeFileSync(temp, JSON.stringify(runtime) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

function checkRuntime(dir) {
  const path = join(dir, '.pui-runtime.json');
  try {
    const runtime = stat(path)?.isFile() && readJSON(path);
    if (runtime?.schemaVersion === 1 && typeof runtime.modulesDir === 'string'
        && isAbsolute(runtime.modulesDir) && statSync(runtime.modulesDir).isDirectory()) return;
  } catch {
    // Keep doctor read-only even if the pointer or its destination is unreadable.
  }
  console.warn('Warning: missing or invalid .pui-runtime.json or unavailable modulesDir. Run setup to refresh it.');
}

export function isCompatibleRoamVersion(running, pinned) {
  const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/;
  const parse = v => typeof v === 'string' && v.match(stable)?.slice(1).map(Number);
  const a = parse(running);
  const b = parse(pinned);
  if (!a || !b || ![...a, ...b].every(Number.isSafeInteger) || a[0] !== b[0]) return false;
  return a[1] > b[1] || (a[1] === b[1] && a[2] >= b[2]);
}

export function childEnv(dir, baseEnv = process.env, platform = process.platform) {
  const env = {
    ...baseEnv,
    PUI_ROAM_CONFIG_DIR: join(dir, 'config'),
    PUI_ROAM_MODULES: join(root, 'node_modules'),
  };
  if (platform === 'win32' && !env.PYTHONIOENCODING && !env.PYTHONUTF8) {
    env.PYTHONIOENCODING = 'utf-8';
  }
  return env;
}

export function validateConfigFiles(configDir) {
  const checked = [];
  if (!stat(configDir)?.isDirectory()) return checked;
  for (const name of OPTIONAL_CONFIG_FILES) {
    const filePath = join(configDir, name);
    const info = stat(filePath);
    if (!info) continue;
    if (!info.isFile()) throw Error('Invalid config entry (expected regular file): ' + filePath);
    let parsed;
    try {
      parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    } catch (error) {
      throw Error(`Invalid JSON in config file ${filePath}: ${error.message}`);
    }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw Error('Invalid config JSON (expected object): ' + filePath);
    }
    try {
      validateConfigSchema(name, parsed);
    } catch (error) {
      throw Error(`Invalid config schema in ${filePath}: ${error.message}`);
    }
    checked.push(name);
  }
  return checked;
}

function directory(path, install) {
  if (!stat(path) && install) mkdirSync(path, { mode: 0o700 });
  if (!stat(path)?.isDirectory()) throw Error('Missing or linked directory: ' + path);
}

// Never overwrite a local edit, follow a link, or merge into a partial install.
function mirror(source, destination, install) {
  const entries = readdirSync(source);
  if (!install && readdirSync(destination).some(name => !entries.includes(name))) {
    throw Error('Unexpected file in ' + destination);
  }
  for (const name of entries) {
    const from = join(source, name);
    const to = join(destination, name);
    if (stat(from).isDirectory()) {
      directory(to, install);
      mirror(from, to, install);
    } else if (!stat(from).isFile()) {
      throw Error('Unsupported plugin entry: ' + from);
    } else if (install) {
      copyFileSync(from, to, constants.COPYFILE_EXCL);
    } else if (!stat(to)?.isFile() || !readFileSync(from).equals(readFileSync(to))) {
      throw Error('Plugin drift, update required: ' + to);
    }
  }
}

function checkInstance(dir, install) {
  if (!isAbsolute(dir)) throw Error('PUI_ROAM_DIR must be absolute');
  directory(dir, install);
  const marker = join(dir, '.pui-roam');
  if (install && !readdirSync(dir).length) writeFileSync(marker, '1\n', { flag: 'wx' });
  if (!stat(marker)?.isFile() || readFileSync(marker, 'utf8') !== '1\n') {
    throw Error('Expected a dedicated PUI Roam directory. Run npm run setup with an empty directory.');
  }
}

export function prepare(dir, source, install) {
  checkInstance(dir, install);
  directory(join(dir, 'config'), install);
  directory(join(dir, 'plugins'), install);
  return readdirSync(source).map(name => {
    const from = join(source, name);
    const to = join(dir, 'plugins', name);
    directory(from, false);
    const fresh = install && !stat(to);
    directory(to, fresh);
    mirror(from, to, fresh);
    return readJSON(join(to, 'plugin.json')).name;
  });
}

export { redactCliOutput };

export function formatCliFailure(command, result) {
  const reason = cliFailureReason(result);
  const detail = redactCliOutput(result?.stderr) || redactCliOutput(result?.stdout);
  return `Roam ${command} failed (${reason})${detail ? ': ' + detail : ''}. Check the instance logs locally.`;
}

function execCli({ dir, piName }, ...args) {
  return spawnSync(process.execPath, [join(upstream, 'dist/pi-roam.js'), ...args, ...instanceArgs(dir, piName)], {
    env: childEnv(dir),
    windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function cli(target, ...args) {
  const result = execCli(target, ...args);
  // Upstream startup output can contain a one-time owner link; redact before surfacing diagnostics.
  if (result.error || result.status !== 0) throw Error(formatCliFailure(args[0], result));
  return result.stdout;
}

function login(output, port) {
  const url = new URL(output.match(/http:\/\/127\.0\.0\.1:\d+\/\S+/)?.[0] ?? 'about:blank');
  if (url.origin !== 'http://127.0.0.1:' + port || !url.pathname.startsWith('/_pi-roam/sign-in/owner/')) {
    throw Error('Missing local owner link');
  }
  const result = process.platform === 'win32'
    ? spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', 'Start-Process -FilePath ([Console]::In.ReadToEnd())'],
        { input: url.href, windowsHide: true })
    : spawnSync(process.platform === 'darwin' ? 'open' : 'xdg-open', [url.href], { stdio: 'ignore' });
  if (result.status !== 0) throw Error('Could not open the default browser');
}

function probeGit() {
  const result = spawnSync('git', ['--version'], { windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  return result.status === 0;
}

export function getStatus(dir, piName) {
  const result = spawnSync(process.execPath, [join(upstream, 'dist/pi-roam.js'), 'status', ...instanceArgs(dir, piName)], {
    env: childEnv(dir),
    windowsHide: true, encoding: 'utf8', timeout: 15000, stdio: ['ignore', 'pipe', 'pipe'],
  });
  return parseStatusOutput(result.status, result.stdout);
}

export function verifyBuild() {
  loadAndVerifyPins(true);
  applyBranding(root);
  const result = verifyBranding(root);
  if (!result.ok) throw Error('Branding check failed: ' + result.problems.join('; '));
}

function loadAndVerifyPins(checkDeps) {
  const pins = readJSON(join(root, 'package.json')).dependencies;
  if (process.versions.node !== pins.node || readJSON(join(upstream, 'package.json')).version !== pins['@earendil-works/pi-roam']) {
    throw Error('Unexpected Node or Roam version. Run npm ci and use npm scripts.');
  }
  if (checkDeps) {
    for (const name of ['pi-web-access', '@playwright/mcp']) {
      if (readJSON(join(root, 'node_modules', name, 'package.json')).version !== pins[name]) {
        throw Error('Unexpected ' + name + ' version. Run npm ci.');
      }
    }
  }
  return pins;
}

export function formatAutostartStatus(opts = {}) {
  try {
    const st = autostartStatus(opts);
    if (!st.enabled) return `Autostart: disabled (${st.path})`;
    if (st.owned) return `Autostart: enabled (managed) (${st.path})`;
    return `Autostart: present (${st.reason}) (${st.path})`;
  } catch (error) {
    return `Autostart: unsupported (${error.message})`;
  }
}

export function formatAutoupdateStatus(opts = {}) {
  try {
    const st = loadAutoupdate().autoupdateStatus(opts);
    if (!st.enabled) return `Autoupdate: disabled (${st.path})`;
    if (st.owned) return `Autoupdate: enabled (managed) (${st.path})`;
    return `Autoupdate: present (${st.reason}) (${st.path})`;
  } catch (error) {
    return `Autoupdate: unsupported (${error.message})`;
  }
}

export function parseCliArgs(argv) {
  const command = argv[0];
  const scheduling = command === 'autoupdate:enable';
  const options = scheduling ? { intervalHours: 24 } : {};
  for (let i = 1; i < argv.length; i += 1) {
    const arg = argv[i];
    if (command === 'autoupdate:disable' || (scheduling && !/^--(?:interval|repo|timeout|app-dir|pi)(?:=|$)/.test(arg))) {
      throw Error(`Unknown option: ${arg}`);
    }
    if (scheduling && (arg === '--interval' || arg.startsWith('--interval='))) {
      options.intervalHours = loadAutoupdate().validateInterval(arg === '--interval' ? argv[++i] : arg.slice(11));
    } else if (command === 'self-update' && ['--check', '--json', '--force'].includes(arg)) {
      options[arg.slice(2)] = true;
    } else if (command === 'self-update' && ['--apply-phase', '--swap-phase'].includes(arg)) {
      options.phase = arg.slice(2);
    } else if (['self-update', 'install:standalone', 'autoupdate:enable'].includes(command) && (arg === '--repo' || arg.startsWith('--repo='))) {
      options.repo = validateRepo(arg === '--repo' ? argv[++i] : arg.slice(7));
    } else if (command !== 'self-update' && (arg === '--auto' || arg === '--wait-idle')) {
      options.auto = true;
    } else if (arg === '--timeout' || arg.startsWith('--timeout=')) {
      const raw = arg === '--timeout' ? argv[++i] : arg.slice('--timeout='.length);
      const seconds = Number(raw);
      if (!raw || !Number.isFinite(seconds * 1000) || seconds <= 0) {
        throw Error(`Invalid --timeout value: ${raw ?? '(missing)'}`);
      }
      options.timeoutMs = seconds * 1000;
    } else if (arg === '--ref' || arg.startsWith('--ref=')) {
      const raw = arg === '--ref' ? argv[++i] : arg.slice('--ref='.length);
      options.ref = validateGitRef(raw);
    } else if (arg === '--pi' || arg.startsWith('--pi=')) {
      options.pi = validatePiName(arg === '--pi' ? argv[++i] : arg.slice('--pi='.length));
    } else if (command !== 'self-update' && (arg === '--dir' || arg.startsWith('--dir='))) {
      const raw = arg === '--dir' ? argv[++i] : arg.slice('--dir='.length);
      if (!raw) throw Error('Missing value for --dir');
      options.targetDir = raw;
    } else if (command !== 'self-update' && (arg === '--app-dir' || arg.startsWith('--app-dir='))) {
      const raw = arg === '--app-dir' ? argv[++i] : arg.slice('--app-dir='.length);
      if (!raw || (scheduling && raw.startsWith('--'))) throw Error('Missing value for --app-dir');
      options.appDir = raw;
    } else {
      throw Error(`Unknown option: ${arg}`);
    }
  }
  if (!scheduling && command !== 'self-update' && (options.timeoutMs !== undefined || options.ref !== undefined) && !options.auto) {
    throw Error('--timeout and --ref require --auto or --wait-idle');
  }
  return { command, options };
}

const KNOWN_COMMANDS = [
  'setup', 'start', 'restart', 'login', 'doctor', 'stop', 'update', 'rollback', 'remove', 'self-update',
  'install:standalone', 'uninstall:standalone', 'autostart:enable', 'autostart:disable',
  'autoupdate:enable', 'autoupdate:disable',
];

export function run(command, dirOrTarget, source = join(root, 'plugins'), options = {}) {
  const { pi, brand = true, auto = false, timeoutMs = 120_000, ref, targetDir, appDir, autostart, repo } = options;
  if (!KNOWN_COMMANDS.includes(command)) {
    throw Error('Unknown command');
  }
  if (command === 'install:standalone') {
    loadAndVerifyPins(true);
    const dst = targetDir ?? defaultStandaloneDir();
    const paths = typeof dirOrTarget === 'string' ? { dir: dirOrTarget } : namedPaths(dirOrTarget?.pi ?? pi ?? 'pui-roam');
    const result = installStandalone(root, dst, { managedRoot: paths.dir, dataDir: paths.data, repoUrl: repo });
    console.log(`PUI Roam standalone runtime installed at ${result.targetDir} (shim: ${result.shimPath})`);
    return result;
  }
  if (command === 'uninstall:standalone') {
    const dst = targetDir ?? defaultStandaloneDir();
    const result = uninstallStandalone(dst);
    if (result.removed) console.log(`Removed standalone runtime at ${result.targetDir}`);
    else console.log(`Standalone runtime not found at ${result.targetDir}`);
    return result;
  }
  if (command === 'autoupdate:disable') {
    const result = loadAutoupdate().disableAutoupdate(options.autoupdate);
    if (result.preserved) console.warn(`Autoupdate entry preserved (${result.reason}): ${result.path}`);
    else console.log(`Autoupdate ${result.removed ? 'disabled' : 'not installed'} (${result.path})`);
    return result;
  }
  if (command === 'autostart:disable') {
    const result = disableAutostart(autostart);
    if (result.removed) console.log(`Autostart disabled (removed ${result.path})`);
    else if (result.preserved) console.warn(`Autostart entry preserved (${result.reason}): ${result.path}`);
    else console.log(`Autostart not installed (${result.path})`);
    return result;
  }

  const directoryMode = typeof dirOrTarget === 'string';
  const piName = directoryMode ? undefined : dirOrTarget?.pi ?? pi;
  const target = directoryMode ? { dir: dirOrTarget } : { piName, ...namedPaths(piName) };
  const { dir } = target;
  if (command === 'self-update') {
    return import('./self-update.js').then(({ internalPhase, selfUpdate }) => options.phase
      ? internalPhase(options.phase, root, applyRelease)
      : selfUpdate({ ...options, root, target }));
  }
  if (command === 'autoupdate:enable') {
    const result = loadAutoupdate().enableAutoupdate({
      ...options.autoupdate, appDir: appDir ?? root, piName, instanceDir: directoryMode ? dir : undefined,
      intervalHours: options.intervalHours, repo, timeoutMs: options.timeoutMs,
    });
    console.log(`Autoupdate enabled at ${result.path}`);
    return result;
  }
  if (command === 'autostart:enable') {
    const selection = directoryMode ? { instanceDir: dir } : { piName };
    const result = enableAutostart({ ...autostart, appDir: appDir ?? root, ...selection });
    console.log(`Autostart enabled at ${result.path}`);
    return result;
  }

  const checkDeps = ['setup', 'start', 'restart', 'login', 'doctor', 'update'].includes(command);
  let pins = loadAndVerifyPins(checkDeps);
  if (command === 'stop') {
    checkInstance(dir, false);
    cli(target, 'stop');
    return;
  }
  if (piName && ['setup', 'start', 'restart', 'login'].includes(command) && !stat(join(dir, '.pui-roam'))) {
    for (const path of [dir, target.data]) {
      const info = stat(path);
      if (info && (!info.isDirectory() || readdirSync(path).length)) {
        throw Error('Refusing to adopt an existing named Pi: ' + path);
      }
    }
  }
  function afterChange(op) {
    if (op === 'doctor') return;
    if (op === 'remove') {
      rmSync(join(dir, '.pui-runtime.json'), { force: true });
      if (brand) restoreBranding(root);
    } else {
      writeRuntime(dir);
      if (brand && (op === 'setup' || op === 'update')) applyBranding(root);
    }
  }
  if (command === 'update' && auto) {
    return autoUpdate({
      dir,
      piName,
      source,
      prepare,
      launch: names => launch('start', target, pins, names, brand, autostart),
      afterChange,
      afterRollbackChange: () => {
        writeRuntime(dir);
        if (brand) applyBranding(root);
      },
      ref,
      repoRoot: root,
      timeoutMs,
      getStatus: () => getStatus(dir, piName),
      stopServer: () => cli(target, 'stop'),
      startServer: () => {
        const active = readJSON(join(dir, '.pui-releases', 'active.json'));
        const names = Object.keys(active.plugins).map(name => readJSON(join(dir, 'plugins', name, 'plugin.json')).name);
        return launch('start', target, pins, names, brand, autostart);
      },
      checkPins: () => { pins = loadAndVerifyPins(true); },
    });
  }
  return manage(
    command,
    dir,
    source,
    prepare,
    names => launch(command, target, pins, names, brand, autostart, false, options.autoupdate),
    afterChange,
    piName,
  );
}

function applyRelease({ target, token, action, wasRunning }) {
  const { dir, piName } = target;
  const source = join(root, 'plugins');
  const pins = loadAndVerifyPins(true);
  const locked = (command, callback, afterChange) =>
    manage(command, dir, source, prepare, callback, afterChange, piName, token);
  if (action === 'rollback') return locked('rollback');
  if (action === 'restart') return locked('start', names => launch('start', target, pins, names));
  if (action !== 'apply') throw Error('Unknown self-update action');
  locked('update', undefined, () => writeRuntime(dir));
  if (wasRunning) locked('start', names => launch('start', target, pins, names));
  locked('doctor', names => launch('doctor', target, pins, names, true, {}, !wasRunning));
}

function launch(command, target, pins, names, brand = true, autostart = {}, offline = false, autoupdate = {}) {
  const { dir } = target;
  if (command === 'setup') {
    console.log(`PUI Roam prepared at ${dir}`);
    return;
  }
  if (command === 'doctor') {
    checkRuntime(dir);
    validateConfigFiles(join(dir, 'config'));
    const partials = findPartialRecoveryDirs(dir);
    if (partials.length) {
      console.warn('Warning: partial recovery directory(ies) found: ' + partials.join(', '));
    }
    if (brand) {
      const branding = verifyBranding(root);
      if (!branding.ok) {
        throw Error('Branding check failed: ' + branding.problems.join('; '));
      }
    }
    if (!probeGit()) {
      console.warn('Warning: git is not available in PATH.');
    }
    console.log(formatAutostartStatus(autostart));
    console.log(formatAutoupdateStatus(autoupdate));
    if (offline) return;
  }
  const output = command === 'doctor' ? '' : cli(target, command === 'restart' ? 'restart' : 'start');
  let status;
  if (command === 'doctor') {
    const statusResult = execCli(target, 'status');
    if (!statusResult.error && statusResult.status === 1 && /^not running(?:\r?\n|$)/.test(statusResult.stdout ?? '')) {
      throw Error('PUI Roam server is not running. Start it with npm start and rerun doctor.');
    }
    if (statusResult.error || statusResult.status !== 0) {
      throw Error(formatCliFailure('status', statusResult));
    }
    status = statusResult.stdout;
  } else {
    status = cli(target, 'status');
  }
  const port = status.match(/^\s*port\s+(\d+)\s*$/m)?.[1];
  const running = status.match(/^[ \t]*version[ \t]+(\S+)[ \t]*$/m)?.[1];
  const pinned = pins['@earendil-works/pi-roam'];
  if (!port || !isCompatibleRoamVersion(running, pinned)) throw Error('Unexpected running Roam server or incompatible version');
  if (running !== pinned) {
    console.warn(`Running Roam ${running} differs from PUI Roam's pin ${pinned}. Local branding patches apply only when PUI Roam starts the server.`);
  }
  const { plugins } = JSON.parse(cli(target, 'plugin', 'list', '--json'));
  for (const name of ['pi.coding', 'pi.subagents', 'pi.terminals', 'pi.providers', 'pi.prompt', 'pi.context', 'pi.agent-to-agent', ...names]) {
    if (!plugins.some(plugin => plugin.name === name && plugin.state === 'loaded')) {
      throw Error('Plugin not loaded: ' + name);
    }
  }
  console.log(`PUI Roam ready at http://127.0.0.1:${port} (npm run login to sign in)`);
  if (command === 'login') login(output, port);
  return port;
}

if (import.meta.main) {
  (async () => {
    try {
      const { command, options } = parseCliArgs(process.argv.slice(2));
      const result = await run(command, cliTarget(options), undefined, options);
      if (command === 'self-update' && result) {
        console.log(options.json ? JSON.stringify(result) : result.message);
      }
    } catch (error) {
      if (process.argv[2] === 'self-update') {
        const message = redactCliOutput(error.message);
        if (process.argv.includes('--json')) console.log(JSON.stringify({ ok: false, error: message }));
        else console.error(message);
      } else console.error(error.message);
      process.exitCode = 1;
    }
  })();
}
