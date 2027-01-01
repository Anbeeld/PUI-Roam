import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { constants, copyFileSync, lstatSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  checkPluginUpdate, instanceArgs, lockSelfUpdate, parseStatusOutput, redactCliOutput,
  transferSelfUpdateLock, unlockSelfUpdate, validateGitRef, verifySelfUpdateLock, waitForIdle, writeLastLog,
} from './lifecycle.js';
import { assertNonOverlapping, bundledNodePath, isOwnedStandaloneDir, STANDALONE_MARKER, validateRepo } from './standalone.js';

export { validateRepo };
const fallbackRepo = 'https://github.com/Anbeeld/PUI-Roam.git';
const stat = path => lstatSync(path, { throwIfNoEntry: false });
const read = path => readFileSync(path, 'utf8');
const version = root => JSON.parse(read(join(root, 'package.json'))).version;
const stable = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
const windows = process.platform === 'win32';

function compare(a, b) {
  if (!stable.test('v' + a) || !stable.test('v' + b)) throw Error('Expected stable package version');
  const right = b.split('.');
  for (const [i, part] of a.split('.').entries()) {
    const diff = BigInt(part) - BigInt(right[i]);
    if (diff !== 0n) return diff > 0n ? 1 : -1;
  }
  return 0;
}

function execute(name, args, cwd, input) {
  const opts = { cwd, input, windowsHide: true, encoding: 'utf8', env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } };
  // cmd only receives fixed npm commands, never refs, paths or other user input.
  if (windows && name === 'npm') {
    return spawnSync('cmd.exe', ['/d', '/c', 'npm.cmd', ...args], opts);
  }
  return spawnSync(name, args, opts);
}

export function checkTools(run = execute) {
  for (const name of ['git', 'npm']) {
    if (run(name, ['--version']).status !== 0) throw Error('Install ' + name + ' and ensure it is on PATH before running self-update.');
  }
}

function checked(result, label) {
  if (result.error || result.status !== 0) {
    const reason = redactCliOutput(result.error?.message || result.stderr || result.stdout);
    throw Error(label + ' failed: ' + (reason || result.signal || result.status));
  }
  return result.stdout.trim();
}

function git(root, ...args) {
  return checked(execute('git', args, root), 'git ' + args[0]);
}

function discover(root, repo, requested) {
  if (requested !== undefined) validateGitRef(requested);
  const output = requested
    ? git(root, 'ls-remote', '--refs', repo, 'refs/tags/' + requested, 'refs/heads/' + requested)
    : git(root, 'ls-remote', '--tags', '--refs', repo);
  const refs = output.split(/\r?\n/).map(line => line.split('\t')).filter(([, ref]) => ref);
  if (requested && refs.length !== 1) throw Error('Missing or ambiguous git ref: ' + requested);
  const candidates = refs.map(([oid, full]) => ({ oid, full, ref: full.replace(/^refs\/(tags|heads)\//, '') }))
    .filter(entry => requested || stable.test(entry.ref));
  if (!candidates.length) throw Error('No stable vX.Y.Z release tags found');
  const release = candidates.sort((a, b) => compare(b.ref.slice(1), a.ref.slice(1)))[0];
  validateGitRef(release.ref);
  return release;
}

function checkoutState(root) {
  if (!stat(join(root, '.git')) || relative(realpathSync(root), realpathSync(git(root, 'rev-parse', '--show-toplevel')))) {
    throw Error('Expected a Git checkout or owned standalone runtime');
  }
  if (git(root, 'status', '--porcelain', '--untracked-files=all')) throw Error('Refusing self-update: working tree is dirty');
  return { head: git(root, 'rev-parse', 'HEAD'), branch: git(root, 'branch', '--show-current') };
}

function inside(parent, child) {
  const path = relative(parent, child);
  return path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
}

function protectPaths(state) {
  const { root, target, standalone, stage } = state;
  for (const path of [target.dir, target.data].filter(Boolean)) {
    if (standalone) assertNonOverlapping(path, root);
    else {
      assertNonOverlapping(path, join(root, 'node_modules'));
      if (inside(root, path)) {
        const rel = relative(root, path);
        if ([root, stage].some(cwd => git(cwd, '--literal-pathspecs', 'ls-files', '--', rel))) {
          throw Error('Git checkout overlaps managed files');
        }
      }
    }
  }
}

function build(state, repo, release, install) {
  const { stage, standalone, temp, target } = state;
  git(temp, 'init', '--quiet', stage);
  git(stage, 'fetch', '--no-tags', repo, release.full);
  if (git(stage, 'rev-parse', 'FETCH_HEAD') !== release.oid) throw Error('Remote ref changed during staging');
  git(stage, 'checkout', '--detach', 'FETCH_HEAD');
  if (stat(join(stage, 'node_modules'))) throw Error('Release contains tracked node_modules');
  protectPaths(state);
  const next = version(stage);
  if (state.info.targetVersion && next !== state.info.targetVersion) throw Error('Release tag and package version disagree');
  state.info.targetVersion = next;
  state.info.updateAvailable = compare(next, state.info.currentVersion) > 0;
  if (!state.info.updateAvailable && !state.force) return false;
  checkPluginUpdate(target.dir, join(stage, 'plugins'));
  install(stage);
  const script = [
    "import { verifyBuild } from './scripts/roam.js';",
    "import { installStandalone } from './scripts/standalone.js';",
    'verifyBuild();',
    'if (process.argv[1]) installStandalone(process.cwd(), process.argv[1], { repoUrl: process.argv[2] });',
  ].join('\n');
  const args = ['--input-type=module', '--eval', script];
  if (standalone) args.push(join(temp, 'app'), repo);
  checked(execute(bundledNodePath(stage), args, stage), 'Staged runtime verification');
  if (!standalone) {
    state.commit = git(stage, 'rev-parse', 'HEAD');
    git(state.root, 'fetch', '--no-tags', '--no-write-fetch-head', stage, 'HEAD');
  }
  return true;
}

function roam(state, command) {
  const { root, target: { dir, piName } } = state;
  const args = [join(root, 'node_modules/@earendil-works/pi-roam/dist/pi-roam.js'), command, ...instanceArgs(dir, piName)];
  const result = spawnSync(bundledNodePath(root), args, {
    cwd: root, windowsHide: true, encoding: 'utf8', timeout: command === 'status' ? 15000 : undefined,
    env: { ...process.env, PUI_ROAM_CONFIG_DIR: join(dir, 'config'), PUI_ROAM_MODULES: join(root, 'node_modules') },
  });
  if (command === 'status') return parseStatusOutput(result.status, result.stdout);
  checked(result, 'Roam ' + command);
}

function phase({ root, target, token, wasRunning }, action) {
  const args = [join(root, 'scripts/roam.js'), 'self-update', '--apply-phase'];
  const input = JSON.stringify({ target, token, action, wasRunning });
  checked(execute(bundledNodePath(root), args, root, input), action);
}

function snapshot(path) {
  if (!stat(path)) return null;
  if (!stat(path).isFile()) throw Error('Expected regular file: ' + path);
  return readFileSync(path);
}

function restore(path, bytes) {
  if (bytes === null) return rmSync(path, { force: true });
  const temp = join(dirname(path), '.restore-' + crypto.randomUUID());
  try {
    writeFileSync(temp, bytes, { flag: 'wx', mode: 0o600 });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

async function cutover(state) {
  const { root, target, stage, standalone, temp, previous, timeoutMs, log } = state;
  const live = standalone ? root : join(root, 'node_modules');
  const incoming = standalone ? join(temp, 'app') : join(stage, 'node_modules');
  const backup = join(temp, 'previous');
  const active = join(target.dir, '.pui-releases/active.json');
  const pointer = join(target.dir, '.pui-runtime.json');
  const idle = await waitForIdle({ getStatus: () => roam(state, 'status'), timeoutMs });
  if (!idle.idle) throw Error('Timed out waiting for idle workers');
  if (standalone) {
    if (!isOwnedStandaloneDir(root)) throw Error('Standalone ownership changed');
  } else {
    const current = checkoutState(root);
    if (current.head !== previous.head || current.branch !== previous.branch) throw Error('Checkout changed while staging');
  }
  checkPluginUpdate(target.dir, join(stage, 'plugins'));
  const receipt = snapshot(active);
  const runtime = snapshot(pointer);
  state.wasRunning = log.wasRunning = idle.running;
  let saved = false;
  let switched = false;
  let published = false;
  try {
    if (idle.running) {
      roam(state, 'stop');
      if (roam(state, 'status').state !== 'stopped') throw Error('Cannot confirm offline status');
    }
    renameSync(live, backup);
    saved = true;
    if (!standalone) {
      git(root, 'checkout', '--no-overwrite-ignore', '--detach', state.commit);
      switched = true;
    }
    renameSync(incoming, live);
    published = true;
    phase(state, 'apply');
    log.restarted = idle.running;
    return { ...state.info, updated: true, message: 'Updated PUI Roam to ' + state.info.targetVersion };
  } catch (error) {
    try {
      let running = false;
      if (published || !saved) {
        const status = roam(state, 'status');
        if (status.state === 'unknown') throw Error('Cannot confirm server state');
        running = status.running;
        if (published && running) {
          roam(state, 'stop');
          if (roam(state, 'status').state !== 'stopped') throw Error('Cannot confirm new server stopped');
          running = false;
        }
      }
      if (published) renameSync(live, incoming);
      if (switched) git(root, 'checkout', '--no-overwrite-ignore', ...(previous.branch ? [previous.branch] : ['--detach', previous.head]));
      if (saved) renameSync(backup, live);
      if (published && !receipt.equals(snapshot(active))) {
        phase(state, 'rollback');
        restore(active, receipt);
      }
      if (published) restore(pointer, runtime);
      if (idle.running && !running) {
        phase(state, 'restart');
        log.restarted = true;
      }
      log.rolledBack = true;
    } catch (recovery) {
      log.manualRecovery = true;
      throw Error(error.message + ' | Manual recovery needed at ' + temp + ': ' + recovery.message);
    }
    throw Error(error.message + ' (rolled back)');
  }
}

function finish(state, error) {
  const { target: { dir }, temp, token, log, startedAt } = state;
  try {
    if (temp && !log.manualRecovery) {
      try {
        rmSync(temp, { recursive: true, force: true, maxRetries: 4 });
      } catch (cleanup) {
        log.cleanup = redactCliOutput(cleanup.message);
        console.warn(log.cleanup);
      }
    }
    writeLastLog(dir, 'self-update', startedAt, error, log);
  } finally {
    unlockSelfUpdate(dir, token);
  }
}

// The staged executable must also move with node_modules. Run an independent
// copy so neither side of the rename has a mapped executable on Windows.
async function handoff(state) {
  const runner = state.temp + '.exe';
  copyFileSync(bundledNodePath(state.stage), runner, constants.COPYFILE_EXCL);
  const args = [join(state.stage, 'scripts/roam.js'), 'self-update', '--swap-phase'];
  if (state.json) args.push('--json');
  const child = spawn(runner, args, {
    cwd: dirname(state.temp), windowsHide: true, detached: true, stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  let timer;
  try {
    const ready = once(child, 'message');
    const exited = once(child, 'exit').then(() => { throw Error('Swap helper exited before handoff'); });
    const timeout = new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error('Timed out starting swap helper')), 30000);
    });
    const sent = new Promise((resolve, reject) => {
      child.send({ ...state, parent: process.pid }, error => error ? reject(error) : resolve());
    });
    const [message] = await Promise.race([sent.then(() => ready), exited, timeout]);
    if (message !== 'ready') throw Error('Swap helper rejected handoff');
    transferSelfUpdateLock(state.target.dir, state.token, child.pid);
    child.send('commit');
    child.disconnect();
    child.unref();
  } catch (error) {
    if (child.connected) child.disconnect();
    removeRunner(state.root, runner);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function removeRunner(root, runner) {
  const cleanup = spawn(bundledNodePath(root), ['-e', [
    "const { unlink } = require('node:fs');",
    'let attempts = 50;',
    'function remove() { unlink(process.argv[1], error => {',
    "  if (error && error.code !== 'ENOENT' && --attempts) setTimeout(remove, 100);",
    '}); }',
    'remove();',
  ].join('\n'), runner], { windowsHide: true, stdio: 'ignore', detached: true });
  cleanup.on('error', () => console.warn('Could not remove swap helper'));
  cleanup.unref();
}

async function waitForParent(pid) {
  for (let i = 0; i < 200; i++) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error.code === 'ESRCH') return;
      throw error;
    }
    await sleep(50);
  }
  throw Error('Timed out waiting for previous Node process to exit');
}

export async function internalPhase(phaseName, root, apply) {
  if (phaseName === 'apply-phase') {
    let input = '';
    process.stdin.setEncoding('utf8');
    for await (const chunk of process.stdin) input += chunk;
    const state = JSON.parse(input);
    verifySelfUpdateLock(state.target.dir, state.token);
    return apply(state);
  }
  if (!process.send) throw Error('Missing swap handoff');
  const [state] = await once(process, 'message');
  const { target: { dir }, token, parent } = state;
  if (root !== state.stage || verifySelfUpdateLock(dir, token).pid !== parent) throw Error('Invalid swap handoff');
  const committed = once(process, 'message');
  process.send('ready');
  const [message] = await committed;
  if (message !== 'commit') throw Error('Swap cancelled');
  if (verifySelfUpdateLock(dir, token).pid !== process.pid) throw Error('Lock transfer failed');
  let failure;
  try {
    await waitForParent(parent);
    return await cutover(state);
  } catch (error) {
    failure = error;
    throw error;
  } finally {
    finish(state, failure);
    removeRunner(state.root, process.execPath);
  }
}

export async function selfUpdate({
  root, target, repo, ref, check = false, force = false, json = false, timeoutMs = 120_000,
  install = cwd => checked(execute('npm', ['ci'], cwd), 'npm ci'),
}) {
  checkTools();
  const standalone = isOwnedStandaloneDir(root);
  const marker = join(root, STANDALONE_MARKER);
  if (stat(marker) && !standalone) throw Error('Invalid standalone marker');
  const remote = validateRepo(repo ?? (standalone
    ? JSON.parse(read(marker)).repoUrl ?? fallbackRepo
    : git(root, 'remote', 'get-url', 'origin')));
  const currentVersion = version(root);
  const release = discover(root, remote, ref);
  const tag = release.full.startsWith('refs/tags/') && stable.test(release.ref);
  const targetVersion = tag ? release.ref.slice(1) : null;
  const updateAvailable = tag ? compare(targetVersion, currentVersion) > 0 : null;
  const message = !tag ? 'Selected ref ' + ref + ' (package version checked during staging)'
    : updateAvailable ? 'PUI Roam ' + targetVersion + ' available (installed ' + currentVersion + ')'
      : 'PUI Roam ' + currentVersion + ' is up to date';
  const info = { ok: true, currentVersion, targetVersion, ref: release.ref, updateAvailable, updated: false, message };
  if (check || (!force && updateAvailable === false)) return info;
  if (standalone) {
    assertNonOverlapping(target.dir, root);
    if (target.data) assertNonOverlapping(target.data, root);
  }
  const state = {
    root, target, info, standalone, timeoutMs, force, json, startedAt: new Date().toISOString(),
    log: { ref: release.ref, rolledBack: false }, token: lockSelfUpdate(target.dir),
  };
  let failure;
  let transferred = false;
  try {
    if (version(root) !== currentVersion) throw Error('Installed release changed during discovery. Retry self-update.');
    if (!standalone) state.previous = checkoutState(root);
    state.temp = mkdtempSync(join(dirname(root), '.pui-update-'));
    state.stage = join(state.temp, 'stage');
    if (!build(state, remote, release, install)) return { ...info, message: 'No newer package version at ' + release.ref };
    if (windows && inside(standalone ? root : join(root, 'node_modules'), process.execPath)) {
      await handoff(state);
      transferred = true;
      return;
    }
    return await cutover(state);
  } catch (error) {
    failure = Error(redactCliOutput(error.message));
    throw failure;
  } finally {
    if (!transferred) finish(state, failure);
  }
}
