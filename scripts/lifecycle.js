import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, isAbsolute, join } from 'node:path';
import { verifyArchiveMembership } from './archive.js';

const stat = path => lstatSync(path, { throwIfNoEntry: false });
const directory = path => {
  if (!stat(path)?.isDirectory()) throw Error('Missing or linked directory: ' + path);
};
function json(path) {
  if (!stat(path)?.isFile()) throw Error('Missing or linked file: ' + path);
  return JSON.parse(readFileSync(path, 'utf8'));
}

export function instanceArgs(dir, piName) {
  return piName === undefined ? ['--dir', dir] : ['--pi', piName];
}

export function redactCliOutput(text, limit = 600) {
  const cleaned = String(text ?? '')
    .replace(/([a-z][\w+.-]*:\/\/)[^\s/"'<>]+@/gi, '$1[redacted]@')
    .replace(/(?:https?:\/\/[^\s"'<>]*)?\/(?:_pi-roam|_p4)\/sign-in\/owner\/[^\s"'<>]*/gi, '[redacted owner link]')
    .replace(/\r\n/g, '\n')
    .trim();
  return cleaned.length > limit ? cleaned.slice(0, limit).trimEnd() + '…' : cleaned;
}

export function cliFailureReason(result) {
  if (result?.error) return 'spawn error: ' + redactCliOutput(result.error.message);
  if (typeof result?.status === 'number') return 'exit code ' + result.status;
  if (result?.signal) return 'signal ' + result.signal;
  return 'unknown error';
}

function offline(dir, piName) {
  const result = spawnSync(process.execPath, [
    join(import.meta.dirname, '../node_modules/@earendil-works/pi-roam/dist/pi-roam.js'), 'status', ...instanceArgs(dir, piName),
  ], { windowsHide: true, encoding: 'utf8', timeout: 15000 });
  if (!result.error && result.status === 1 && /^not running(?:\r?\n|$)/.test(result.stdout ?? '')) {
    return;
  }
  if (!result.error && result.status === 0 && /^running(?:\r?\n|$)/.test(result.stdout ?? '')) {
    throw Error('Cannot confirm offline status: server is running. Stop PUI Roam first.');
  }
  const reason = cliFailureReason(result);
  const detail = redactCliOutput(result.stderr, 400) || redactCliOutput(result.stdout, 400);
  throw Error(`Cannot confirm offline status (${reason}${detail ? ': ' + detail : ''}). Stop PUI Roam first.`);
}

function hashTree(path) {
  const hash = createHash('sha256');
  directory(path);
  for (const name of readdirSync(path).sort()) {
    const child = join(path, name);
    const type = stat(child);
    if (!type.isDirectory() && !type.isFile()) throw Error('Unsupported plugin entry: ' + child);
    const digest = type.isDirectory() ? hashTree(child) : createHash('sha256').update(readFileSync(child)).digest('hex');
    hash.update(JSON.stringify([name, type.isDirectory(), digest]));
  }
  return hash.digest('hex');
}

function inspect(root, expected) {
  directory(root);
  const names = expected ? Object.keys(expected) : readdirSync(root);
  return Object.fromEntries(names.map(name => {
    if (!/^[a-z0-9][a-z0-9._-]*$/i.test(name)) throw Error('Invalid managed plugin name');
    const path = join(root, name);
    const hash = hashTree(path);
    if (expected && hash !== expected[name]) throw Error('Plugin drift: ' + name);
    if (!json(join(path, 'plugin.json')).name) throw Error('Invalid plugin: ' + name);
    return [name, hash];
  }));
}

function readReceipt(path) {
  const value = json(path);
  const plugins = value?.plugins;
  if (!plugins || typeof plugins !== 'object' || Array.isArray(plugins) ||
      Object.values(plugins).some(hash => typeof hash !== 'string' || !/^[a-f0-9]{64}$/.test(hash))) {
    throw Error('Invalid plugin receipt');
  }
  return value;
}

/**
 * Returns leftover partial staging/release recovery directories in `dir`.
 * Completed archived releases have `receipt.json` and no `pending.json`.
 */
export function findPartialRecoveryDirs(dir) {
  const found = [];
  if (stat(dir)?.isDirectory()) {
    for (const name of readdirSync(dir)) {
      if (name.startsWith('.pui-install-')) found.push(join(dir, name));
    }
  }
  const state = join(dir, '.pui-releases');
  if (stat(state)?.isDirectory()) {
    for (const name of readdirSync(state)) {
      if (!name.startsWith('release-')) continue;
      const entry = join(state, name);
      if (!stat(entry)?.isDirectory()) continue;
      if (stat(join(entry, 'pending.json')) || !stat(join(entry, 'receipt.json'))) {
        found.push(entry);
      }
    }
  }
  return found;
}

function readLockOwner(lock) {
  const ownerPath = join(lock, 'owner.json');
  if (!stat(ownerPath)?.isFile()) return null;
  try {
    const parsed = JSON.parse(readFileSync(ownerPath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    if (!Number.isInteger(parsed.pid) || parsed.pid <= 0) return null;
    return parsed;
  } catch {
    return null;
  }
}

function isPidProvablyDead(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return error?.code === 'ESRCH';
  }
}

function formatOwner(owner) {
  if (!owner) return 'unknown owner';
  const command = typeof owner.command === 'string' ? owner.command : 'unknown';
  const startedAt = typeof owner.startedAt === 'string' ? owner.startedAt : 'unknown time';
  return `PID ${owner.pid} (${command}, started ${startedAt})`;
}

function acquireLock(dir, lock, command, handoff) {
  const writeOwner = () => {
    const owner = { pid: process.pid, command, startedAt: new Date().toISOString(), handoff };
    writeFileSync(join(lock, 'owner.json'), JSON.stringify(owner) + '\n', { flag: 'wx', mode: 0o600 });
  };
  try {
    mkdirSync(lock, { mode: 0o700 });
    writeOwner();
    return;
  } catch (error) {
    if (error?.code !== 'EEXIST') throw error;
  }
  const owner = readLockOwner(lock);
  const partials = findPartialRecoveryDirs(dir);
  if (owner && isPidProvablyDead(owner.pid) && partials.length === 0) {
    const ownerPath = join(lock, 'owner.json');
    if (stat(ownerPath)?.isFile()) rmSync(ownerPath);
    rmdirSync(lock);
    mkdirSync(lock, { mode: 0o700 });
    writeOwner();
    console.warn(`Reclaimed stale .pui-busy lock from dead ${formatOwner(owner)}`);
    return;
  }
  const reason = partials.length
    ? `; partial recovery dir(s) present: ${partials.join(', ')}`
    : '';
  throw Error(`Instance is busy: ${lock} held by ${formatOwner(owner)}${reason}`);
}

function releaseLock(lock) {
  const ownerPath = join(lock, 'owner.json');
  if (stat(ownerPath)?.isFile()) rmSync(ownerPath);
  if (stat(lock)?.isDirectory()) rmdirSync(lock);
}

const digest = token => createHash('sha256').update(token).digest('hex');

export function lockSelfUpdate(dir) {
  if (!isAbsolute(dir)) throw Error('PUI_ROAM_DIR must be absolute');
  directory(dir);
  const marker = join(dir, '.pui-roam');
  if (!stat(marker)?.isFile() || readFileSync(marker, 'utf8') !== '1\n') throw Error('Expected dedicated PUI Roam directory');
  directory(join(dir, '.pui-releases'));
  const token = randomUUID();
  acquireLock(dir, join(dir, '.pui-busy'), 'self-update', digest(token));
  return token;
}

export function verifySelfUpdateLock(dir, token) {
  const owner = readLockOwner(join(dir, '.pui-busy'));
  if (!token || owner?.command !== 'self-update' || owner.handoff !== digest(token) || isPidProvablyDead(owner.pid)) {
    throw Error('Invalid self-update lock handoff');
  }
  return owner;
}

export function transferSelfUpdateLock(dir, token, pid) {
  const owner = verifySelfUpdateLock(dir, token);
  if (owner.pid !== process.pid) throw Error('Not the lock owner');
  const file = join(dir, '.pui-busy/owner.json');
  const temp = file + '.' + randomUUID();
  try {
    writeFileSync(temp, JSON.stringify({ ...owner, pid }), { flag: 'wx', mode: 0o600 });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function unlockSelfUpdate(dir, token) {
  if (verifySelfUpdateLock(dir, token).pid !== process.pid) throw Error('Not the lock owner');
  releaseLock(join(dir, '.pui-busy'));
}

export function checkPluginUpdate(dir, source) {
  const live = join(dir, 'plugins');
  const current = readReceipt(join(dir, '.pui-releases/active.json'));
  inspect(live, current.plugins);
  directory(join(dir, 'config'));
  const identities = new Set();
  for (const name of Object.keys(inspect(source))) {
    if (!Object.hasOwn(current.plugins, name) && stat(join(live, name))) throw Error('Unmanaged collision: ' + name);
    identities.add(json(join(source, name, 'plugin.json')).name);
  }
  for (const entry of readdirSync(live, { withFileTypes: true })) {
    if (!entry.isDirectory() || Object.hasOwn(current.plugins, entry.name)) continue;
    const manifest = join(live, entry.name, 'plugin.json');
    if (stat(manifest)?.isFile() && identities.has(json(manifest).name)) {
      throw Error('Unmanaged collision: ' + entry.name);
    }
  }
}

export function writeLastLog(dir, command, startedAt, error, extra = {}) {
  const state = join(dir, '.pui-releases');
  if (!stat(state)?.isDirectory()) return;
  const finishedAt = new Date().toISOString();
  const status = error ? 'error' : 'ok';
  const lines = [
    `command=${command}`,
    `status=${status}`,
    `pid=${process.pid}`,
    `startedAt=${startedAt}`,
    `finishedAt=${finishedAt}`,
  ];
  for (const [key, value] of Object.entries(extra)) {
    if (value === undefined || value === null) continue;
    lines.push(`${key}=${String(value).replace(/[\r\n]+/g, ' ')}`);
  }
  if (error) {
    const message = redactCliOutput(error?.message ?? error).replace(/[\r\n]+/g, ' ');
    lines.push(`error=${message}`);
  }
  try {
    const file = join(state, 'last.log');
    const temp = file + '.' + randomUUID();
    try {
      writeFileSync(temp, lines.join('\n') + '\n', { flag: 'wx', mode: 0o600 });
      renameSync(temp, file);
    } finally {
      rmSync(temp, { force: true });
    }
  } catch {
    // Do not mask the primary operation result if diagnostic log writing fails.
  }
}

/**
 * Parses `pi-roam status` exit code and stdout.
 * When running, `workers` is an array of worker IDs (empty when idle),
 * or `null` if the workers line could not be parsed.
 */
export function parseStatusOutput(exitCode, stdout) {
  const text = String(stdout ?? '');
  const firstLine = text.split(/\r?\n/, 1)[0]?.trim() ?? '';
  if (exitCode === 1 && firstLine === 'not running') {
    return { running: false, state: 'stopped', workers: [], port: null, version: null };
  }
  if (exitCode === 0 && firstLine === 'running') {
    const rows = [...text.matchAll(/^[ \t]*workers(?:[ \t]+(.*))?$/gm)];
    const raw = rows.length === 1 ? rows[0][1]?.trim() : null;
    const workers = !raw ? null : raw === 'none' ? [] : raw.split(/\s+/);
    const port = text.match(/^\s*port\s+(\d+)\s*$/m)?.[1] ?? null;
    const version = text.match(/^\s*version\s+(\S+)\s*$/m)?.[1] ?? null;
    return { running: true, state: 'running', workers, port, version };
  }
  return { running: false, state: 'unknown', workers: null, port: null, version: null };
}

function confirmedRunning(status) {
  if (status.state === 'stopped' && !status.running) return false;
  if (status.state === 'running' && status.running) return true;
  throw Error('Cannot confirm Roam status');
}

/**
 * Validates a git tag or branch name before passing it to git fetch/checkout.
 */
export function validateGitRef(ref) {
  if (typeof ref !== 'string' || !ref.length || ref.length > 200) {
    throw Error('Invalid git ref: expected non-empty tag or branch name');
  }
  if (
    ref.startsWith('-') ||
    ref.startsWith('/') ||
    ref.endsWith('/') ||
    ref.endsWith('.') ||
    ref.endsWith('.lock') ||
    ref.includes('..') ||
    ref.includes('//') ||
    ref.includes('@{') ||
    !/^[A-Za-z0-9._/-]+$/.test(ref)
  ) {
    throw Error(`Invalid git ref: ${ref}`);
  }
  return ref;
}

function defaultRunGit(repoRoot, args) {
  return spawnSync('git', ['-C', repoRoot, ...args], {
    windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
}

/**
 * Fetches and checks out a validated git ref in a clean working tree.
 */
export function checkoutRef(repoRoot, ref, runGit = defaultRunGit) {
  validateGitRef(ref);
  const inside = runGit(repoRoot, ['rev-parse', '--is-inside-work-tree']);
  if (inside.status !== 0 || String(inside.stdout ?? '').trim() !== 'true') {
    throw Error('Refusing --ref checkout: not inside a git work tree');
  }
  const status = runGit(repoRoot, ['status', '--porcelain']);
  if (status.status !== 0) {
    throw Error('Failed to check git working tree status');
  }
  if (String(status.stdout ?? '').trim().length > 0) {
    throw Error('Refusing --ref checkout: working tree is dirty');
  }
  const fetched = runGit(repoRoot, ['fetch', '--tags', 'origin', '--', ref]);
  if (fetched.status !== 0) {
    const detail = String(fetched.stderr ?? fetched.stdout ?? '').trim();
    throw Error(`Failed to fetch git ref ${ref}${detail ? ': ' + detail : ''}`);
  }
  const checkedOut = runGit(repoRoot, ['checkout', '--detach', 'FETCH_HEAD']);
  if (checkedOut.status !== 0) {
    const detail = String(checkedOut.stderr ?? checkedOut.stdout ?? '').trim();
    throw Error(`Failed to checkout git ref ${ref}${detail ? ': ' + detail : ''}`);
  }
  return { ref };
}

const defaultSleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Polls `getStatus()` until the server is stopped or has no active workers.
 */
export async function waitForIdle({
  getStatus,
  timeoutMs = 120_000,
  pollIntervalMs = 2_000,
  sleep = defaultSleep,
  now = () => Date.now(),
  onPoll,
}) {
  if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
    throw Error('Invalid idle wait timeout');
  }
  const deadline = now() + timeoutMs;
  while (true) {
    const st = getStatus();
    if (onPoll) onPoll(st);
    if (!confirmedRunning(st)) {
      return { idle: true, running: false, status: st };
    }
    if (Array.isArray(st.workers) && st.workers.length === 0) {
      return { idle: true, running: true, status: st };
    }
    const remaining = deadline - now();
    if (remaining <= 0) {
      return { idle: false, running: true, status: st };
    }
    await sleep(Math.min(pollIntervalMs, remaining));
  }
}

/**
 * Performs an idle-waiting auto-update:
 *   1. Validates instance and optional `--ref` checkout (clean tree only).
 *   2. If running, waits until no active workers remain (or fails on timeout).
 *   3. Stops the server, runs offline `update` + `afterChange`, rolls back
 *      if the release pointer changed before failure, and restarts if it was running.
 *   4. Records the final outcome in `.pui-releases/last.log`.
 */
export async function autoUpdate({
  dir,
  piName,
  source,
  prepare,
  launch,
  afterChange,
  afterRollbackChange,
  ref,
  repoRoot,
  timeoutMs = 120_000,
  pollIntervalMs = 2_000,
  getStatus,
  stopServer,
  startServer,
  checkPins,
  runGit,
  sleep,
  now,
  onPoll,
}) {
  const startedAt = new Date().toISOString();
  if (!isAbsolute(dir)) throw Error('PUI_ROAM_DIR must be absolute');
  directory(dir);
  const marker = join(dir, '.pui-roam');
  if (!stat(marker)?.isFile() || readFileSync(marker, 'utf8') !== '1\n') {
    throw Error('Expected dedicated PUI Roam directory');
  }
  const state = join(dir, '.pui-releases');
  directory(state);
  const activePath = join(state, 'active.json');
  readReceipt(activePath);

  let wasRunning = false;
  let rolledBack = false;
  let restarted = false;
  let manualRecovery = false;

  try {
    if (ref !== undefined) {
      checkoutRef(repoRoot, ref, runGit);
    }
    if (checkPins) checkPins();

    wasRunning = confirmedRunning(getStatus(dir));
    if (wasRunning) {
      const waitResult = await waitForIdle({
        getStatus: () => getStatus(dir),
        timeoutMs,
        pollIntervalMs,
        sleep,
        now,
        onPoll,
      });
      if (!waitResult.idle) {
        const activeWorkers = Array.isArray(waitResult.status?.workers)
          ? waitResult.status.workers.join(', ')
          : waitResult.status?.state ?? 'unknown';
        throw Error(`Timed out after ${Math.round(timeoutMs / 1000)}s waiting for idle workers (${activeWorkers})`);
      }
      if (waitResult.running) stopServer(dir);
    }

    const prevActiveRaw = stat(activePath)?.isFile() ? readFileSync(activePath, 'utf8') : null;
    let startAttempted = false;
    try {
      manage('update', dir, source, prepare, launch, afterChange, piName);
      if (wasRunning) {
        startAttempted = true;
        startServer(dir);
        restarted = true;
      }
    } catch (updateError) {
      const notes = [];
      const updateNeedsManual = String(updateError?.message ?? '').startsWith('Manual recovery needed:');
      if (updateNeedsManual) {
        manualRecovery = true;
        notes.push('left server offline for manual recovery');
      } else {
        const curActiveRaw = stat(activePath)?.isFile() ? readFileSync(activePath, 'utf8') : null;
        if (prevActiveRaw !== null && curActiveRaw !== prevActiveRaw) {
          try {
            // Startup can fail verification after the new server is already live.
            if (startAttempted) {
              const status = getStatus(dir);
              if (confirmedRunning(status)) {
                if (status.workers?.length !== 0) throw Error('Cannot confirm idle workers after failed start');
                stopServer(dir);
              }
            }
            manage('rollback', dir, source, prepare, launch, afterRollbackChange, piName);
            rolledBack = true;
            notes.push('rolled back managed plugins');
          } catch (rollbackError) {
            manualRecovery = true;
            notes.push(`rollback failed: ${rollbackError.message}; manual recovery needed`);
          }
        }
        if (wasRunning && !manualRecovery) {
          try {
            // The update itself may have failed to confirm that the server stopped.
            offline(dir, piName);
            startServer(dir);
            restarted = true;
            notes.push('restarted previous server');
          } catch (restartError) {
            manualRecovery = true;
            notes.push(`restart failed: ${restartError.message}; manual recovery needed`);
          }
        }
      }
      const suffix = notes.length ? ` (${notes.join('; ')})` : '';
      throw Error(`${updateError.message}${suffix}`, { cause: updateError });
    }

    writeLastLog(dir, 'update', startedAt, undefined, {
      mode: 'auto',
      wasRunning,
      rolledBack,
      restarted,
      manualRecovery: manualRecovery || undefined,
      ref,
    });
    return { ok: true, wasRunning, rolledBack, restarted, ref: ref ?? null };
  } catch (error) {
    writeLastLog(dir, 'update', startedAt, error, {
      mode: 'auto',
      wasRunning,
      rolledBack,
      restarted,
      manualRecovery: manualRecovery || undefined,
      ref,
    });
    throw error;
  }
}

function publish(steps) {
  const moves = [];
  try {
    for (const [a, b] of steps) {
      if (stat(b)) throw Error('Destination already exists: ' + b);
      renameSync(a, b);
      moves.push([a, b]);
    }
  } catch (error) {
    for (const [a, b] of moves.reverse()) {
      try {
        if (!stat(a)) {
          renameSync(b, a);
          continue;
        }
      } catch (rollbackError) {
        throw Error('Manual recovery needed: ' + b, { cause: rollbackError });
      }
      throw Error('Manual recovery needed: ' + b, { cause: error });
    }
    throw error;
  }
}

function change(command, dir, source, state, current, piName) {
  offline(dir, piName);
  const live = join(dir, 'plugins');
  const receipt = join(state, 'active.json');
  let from = source;
  let expected;
  if (command === 'rollback') {
    if (!/^release-[a-z0-9]{6}$/i.test(current.previous)) throw Error('No previous release');
    const previous = join(state, current.previous);
    directory(previous);
    from = join(previous, 'plugins');
    expected = readReceipt(join(previous, 'receipt.json')).plugins;
    directory(from);
    verifyArchiveMembership(from, expected);
  }
  const next = command === 'remove' ? {} : inspect(from, expected);
  const release = mkdtempSync(join(state, 'release-'));
  let keepRelease = false;
  try {
    const backup = join(release, 'plugins');
    const staged = join(release, 'incoming');
    mkdirSync(backup);
    mkdirSync(staged);
    for (const name of Object.keys(next)) {
      if (!Object.hasOwn(current.plugins, name) && stat(join(live, name))) throw Error('Unmanaged collision: ' + name);
      cpSync(join(from, name), join(staged, name), { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });
    }
    inspect(staged, next);
    const pending = join(release, 'pending.json');
    writeFileSync(pending, JSON.stringify({ previous: basename(release), plugins: next }), { flag: 'wx' });
    inspect(live, current.plugins);
    publish([
      ...Object.keys(current.plugins).map(name => [join(live, name), join(backup, name)]),
      ...Object.keys(next).map(name => [join(staged, name), join(live, name)]),
      [receipt, join(release, 'receipt.json')],
      [pending, receipt],
    ]);
    keepRelease = true;
    console.log('Managed plugins: ' + command + '. Previous release preserved at ' + release);
  } catch (error) {
    if (String(error?.message).startsWith('Manual recovery needed:')) keepRelease = true;
    throw error;
  } finally {
    if (!keepRelease && stat(release)) rmSync(release, { recursive: true, force: true });
  }
}

export function manage(command, dir, source, prepare, launch, afterChange, piName, lockToken) {
  const maintenance = ['update', 'rollback', 'remove'].includes(command);
  const readOnly = command === 'doctor';
  const logged = ['setup', 'update', 'rollback', 'remove'].includes(command);
  const startedAt = new Date().toISOString();
  if (!isAbsolute(dir)) throw Error('PUI_ROAM_DIR must be absolute');
  if (!stat(dir) && !maintenance && !readOnly) mkdirSync(dir, { recursive: piName !== undefined, mode: 0o700 });
  directory(dir);
  const marker = join(dir, '.pui-roam');
  if (!maintenance && !readOnly && !readdirSync(dir).length) {
    writeFileSync(marker, '1\n', { flag: 'wx' });
  }
  if (!stat(marker)?.isFile() || readFileSync(marker, 'utf8') !== '1\n') throw Error('Expected dedicated PUI Roam directory');
  const lock = join(dir, '.pui-busy');
  if (lockToken !== undefined) {
    verifySelfUpdateLock(dir, lockToken);
  } else if (readOnly) {
    if (stat(lock)) {
      const owner = readLockOwner(lock);
      throw Error(`Instance is busy: ${lock} held by ${formatOwner(owner)}`);
    }
  } else {
    acquireLock(dir, lock, command);
  }
  let opError;
  try {
    const state = join(dir, '.pui-releases');
    const receipt = join(state, 'active.json');
    const live = join(dir, 'plugins');
    if (!stat(state) && !maintenance && !readOnly) {
      const plugins = inspect(source);
      if (stat(live)) {
        directory(live);
        for (const name of Object.keys(plugins)) {
          if (stat(join(live, name))) throw Error('Unmanaged collision: ' + name);
        }
      }
      offline(dir, piName);
      for (const path of [join(dir, 'config'), live]) {
        if (!stat(path)) mkdirSync(path, { mode: 0o700 });
        directory(path);
      }
      const staging = mkdtempSync(join(dir, '.pui-install-'));
      let keepStaging = false;
      try {
        prepare(staging, source, true);
        inspect(join(staging, 'plugins'), plugins);
        writeFileSync(join(staging, 'active.json'), JSON.stringify({ plugins }), { flag: 'wx' });
        mkdirSync(state, { mode: 0o700 });
        try {
          publish([
            ...Object.keys(plugins).map(name => [join(staging, 'plugins', name), join(live, name)]),
            [join(staging, 'active.json'), receipt],
          ]);
        } catch (error) {
          if (stat(state)?.isDirectory() && readdirSync(state).length === 0) rmdirSync(state);
          throw error;
        }
      } catch (error) {
        if (String(error?.message).startsWith('Manual recovery needed:')) keepStaging = true;
        throw error;
      } finally {
        if (!keepStaging && stat(staging)) rmSync(staging, { recursive: true, force: true });
      }
    }
    directory(state);
    const current = readReceipt(receipt);
    inspect(live, current.plugins);
    if (maintenance) {
      const changed = change(command, dir, source, state, current, piName);
      if (afterChange) afterChange(command);
      return changed;
    }
    directory(join(dir, 'config'));
    const names = Object.keys(current.plugins).map(name => json(join(live, name, 'plugin.json')).name);
    if (!names.length) throw Error('Managed plugins removed. Run npm run update or npm run rollback.');
    if (afterChange) afterChange(command);
    return launch(names);
  } catch (error) {
    opError = error;
    throw error;
  } finally {
    if (logged && !lockToken) writeLastLog(dir, command, startedAt, opError);
    if (!readOnly && !lockToken) releaseLock(lock);
  }
}
