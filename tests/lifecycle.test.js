import assert from 'node:assert/strict';
import childProcess, { spawnSync } from 'node:child_process';
import fs, { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { autoUpdate, checkoutRef, findPartialRecoveryDirs, manage, parseStatusOutput, validateGitRef, waitForIdle } from '../scripts/lifecycle.js';
import { childEnv, formatAutostartStatus, formatCliFailure, parseCliArgs, prepare, redactCliOutput, run, validateConfigFiles } from '../scripts/roam.js';

const envKeys = ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'];

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'pui-maintenance-'));
  const previous = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  t.after(() => {
    for (const key of envKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    rmSync(home, { recursive: true, force: true });
  });
  for (const key of envKeys) process.env[key] = home;
  const source = join(home, 'source');
  const dir = join(home, 'instance');
  mkdirSync(join(source, 'probe'), { recursive: true });
  writeFileSync(join(source, 'probe/plugin.json'), JSON.stringify({
    name: 'pui.probe', title: 'Probe', description: 'Test plugin', version: '0.1.0',
  }));
  writeFileSync(join(source, 'probe/worker.ts'), 'export default function probe() {}');
  const change = command => manage(command, dir, source, prepare, names => names);
  assert.deepEqual(change('setup'), ['pui.probe']);
  return { home, source, dir, change };
}

test('managed offline update, rollback and removal preserve unrelated content and refuse drift', t => {
  const { source, dir, change } = fixture(t);
  assert.deepEqual(readdirSync(join(dir, '.pui-releases')).sort(), ['active.json', 'last.log']);
  const local = join(dir, 'plugins/personal');
  mkdirSync(local);
  const added = join(dir, 'plugins/probe/added');
  writeFileSync(join(source, 'probe/added'), 'upgraded');
  change('update');
  assert.equal(readFileSync(added, 'utf8'), 'upgraded');
  change('rollback');
  assert.equal(existsSync(added), false);
  assert.deepEqual(change('start'), ['pui.probe']);
  change('remove');
  assert.equal(existsSync(join(dir, 'plugins/probe')), false);
  assert.ok(existsSync(local));
  assert.throws(() => change('start'), /removed/);
  change('rollback');
  assert.deepEqual(change('start'), ['pui.probe']);
  writeFileSync(added, 'modified');
  for (const op of ['remove', 'update', 'rollback']) assert.throws(() => change(op), /drift/);
  assert.equal(readFileSync(added, 'utf8'), 'modified');
});

test('a live instance blocks changes', t => {
  const { source, dir, change } = fixture(t);
  try {
    run('start', dir, source);
    assert.throws(() => change('update'), /offline status/);
  } finally {
    run('stop', dir, source);
  }
});

test('doctor is read-only and refuses a busy instance', t => {
  const { home, source, dir } = fixture(t);
  const missing = join(home, 'missing');
  assert.throws(() => manage('doctor', missing, source, prepare, names => names), /Missing/);
  assert.equal(existsSync(missing), false);
  const lock = join(dir, '.pui-busy');
  assert.deepEqual(manage('doctor', dir, source, prepare, names => {
    assert.equal(existsSync(lock), false);
    return names;
  }), ['pui.probe']);
  assert.equal(existsSync(lock), false);
  mkdirSync(lock);
  try {
    assert.throws(() => manage('doctor', dir, source, prepare, names => names), /busy/);
    assert.ok(existsSync(lock));
  } finally {
    rmdirSync(lock);
  }
});

test('update, start and doctor reject mismatched pi-web-access and @playwright/mcp pins', t => {
  const { home, dir } = fixture(t);
  const repo = join(import.meta.dirname, '..');
  const pkg = JSON.parse(readFileSync(join(repo, 'package.json'), 'utf8'));
  const fake = join(home, 'fake-repo');
  mkdirSync(join(fake, 'scripts'), { recursive: true });
  writeFileSync(join(fake, 'package.json'), JSON.stringify(pkg));
  for (const file of [
    'roam.js', 'target.js', 'lifecycle.js', 'archive.js', 'branding.js', 'approval-routing.js',
    'role-grants.js', 'role-requests.js', 'role-ui.js', 'ui-translations.js', 'model-visibility.js', 'usage-footer.js', 'goal-strip.js',
    'project-policy.js', 'project-identity.js', 'project-web.js', 'subagent-profiles.js',
    'app-role-management.js', 'app-registry.js', 'app-roles.js', 'app-gate.js', 'app-role-ui.js',
    'provider-apps.js', 'provider-app-ui.js',
    'app-messages.js', 'app-navigation-settings.js', 'app-navigation.js', 'app-navigation-web.js',
    'app-boundary.js', 'elevation-fallback.js', 'grant-revoke.js', 'app-boundary-ui.js', 'provider-move.js',
    'app-ownership.js', 'app-write-policy.js', 'app-provider-policy.js', 'app-transfer.js', 'app-transfer-ui.js',
    'app-action-ui.js', 'app-registry-settings.js',
    'usage-provider.js', 'icons.js', 'autostart.js', 'standalone.js', 'config-schemas.js',
  ]) {
    copyFileSync(join(repo, 'scripts', file), join(fake, 'scripts', file));
  }
  const writeDep = (name, version) => {
    const dep = join(fake, 'node_modules', name);
    mkdirSync(dep, { recursive: true });
    writeFileSync(join(dep, 'package.json'), JSON.stringify({ name, version }));
  };
  writeDep('@earendil-works/pi-roam', pkg.dependencies['@earendil-works/pi-roam']);
  for (const bad of ['pi-web-access', '@playwright/mcp']) {
    writeDep('pi-web-access', pkg.dependencies['pi-web-access']);
    writeDep('@playwright/mcp', pkg.dependencies['@playwright/mcp']);
    writeDep(bad, '0.0.0');
    for (const command of ['update', 'start', 'doctor']) {
      const result = spawnSync(process.execPath, [join(fake, 'scripts/roam.js'), command], {
        env: { ...process.env, PUI_ROAM_DIR: dir },
        windowsHide: true, encoding: 'utf8',
      });
      assert.notEqual(result.status, 0);
      assert.match(result.stderr, new RegExp('Unexpected ' + bad.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' version'));
      assert.equal(existsSync(join(dir, '.pui-busy')), false);
    }
  }
});

test('rollback refuses malformed receipts before moving anything', t => {
  const { dir, change, source } = fixture(t);
  writeFileSync(join(source, 'probe/added'), 'upgraded');
  change('update');
  const state = join(dir, '.pui-releases');
  const receipt = readFileSync(join(state, 'active.json'), 'utf8');
  const previous = join(state, JSON.parse(receipt).previous);
  for (const value of [{}, { plugins: [] }, { plugins: { probe: 'invalid' } }]) {
    writeFileSync(join(previous, 'receipt.json'), JSON.stringify(value));
    assert.throws(() => change('rollback'), /Invalid plugin receipt/);
    assert.equal(readFileSync(join(dir, 'plugins/probe/added'), 'utf8'), 'upgraded');
    assert.equal(readFileSync(join(state, 'active.json'), 'utf8'), receipt);
    assert.ok(existsSync(join(previous, 'plugins/probe/worker.ts')));
  }
});

test('rollback requires exact archive membership before changing the live release', t => {
  const { dir, change, source } = fixture(t);
  writeFileSync(join(source, 'probe/added'), 'upgraded');
  change('update');
  const state = join(dir, '.pui-releases');
  const active = readFileSync(join(state, 'active.json'), 'utf8');
  const previous = join(state, JSON.parse(active).previous);
  const receipt = join(previous, 'receipt.json');
  const { probe } = JSON.parse(readFileSync(receipt, 'utf8')).plugins;
  for (const plugins of [{}, { probe, missing: probe }, { replacement: probe }, { probe }]) {
    if (Object.keys(plugins).length === 1 && plugins.probe) mkdirSync(join(previous, 'plugins/extra'));
    writeFileSync(receipt, JSON.stringify({ plugins }));
    assert.throws(() => change('rollback'), /Archive membership/);
    assert.equal(readFileSync(join(state, 'active.json'), 'utf8'), active);
    assert.equal(readFileSync(join(dir, 'plugins/probe/added'), 'utf8'), 'upgraded');
  }
});

test('failed setup cleans up staging without publishing a partial install and can retry', t => {
  const { source } = fixture(t);
  const dir = join(source, '..', 'retry');
  assert.throws(() => manage('setup', dir, source, (...args) => {
    prepare(...args);
    throw Error('interrupted copy');
  }, () => {}), /interrupted copy/);
  assert.equal(existsSync(join(dir, '.pui-releases')), false);
  assert.equal(existsSync(join(dir, 'plugins/probe')), false);
  assert.deepEqual(readdirSync(dir).filter(name => name.startsWith('.pui-install-')), []);
  assert.deepEqual(manage('setup', dir, source, prepare, names => names), ['pui.probe']);
  assert.deepEqual(readdirSync(dir).filter(name => name.startsWith('.pui-install-')), []);
  assert.deepEqual(readdirSync(join(dir, '.pui-releases')).sort(), ['active.json', 'last.log']);
});

test('failed update cleans up orphan release staging directory', t => {
  const { source, dir, change } = fixture(t);
  mkdirSync(join(source, 'collision'), { recursive: true });
  writeFileSync(join(source, 'collision/plugin.json'), JSON.stringify({
    name: 'pui.collision', title: 'Collision', description: 'Test plugin', version: '0.1.0',
  }));
  writeFileSync(join(source, 'collision/worker.ts'), 'export default function collision() {}');
  mkdirSync(join(dir, 'plugins/collision'));
  assert.throws(() => change('update'), /Unmanaged collision/);
  assert.deepEqual(readdirSync(join(dir, '.pui-releases')).sort(), ['active.json', 'last.log']);
  assert.ok(existsSync(join(dir, 'plugins/probe/worker.ts')));
});

test('rollback failure in publish preserves release and setup staging for manual recovery', t => {
  const { source, dir, change } = fixture(t);
  const originalRename = fs.renameSync;
  const withRename = (fn, body) => {
    fs.renameSync = fn;
    syncBuiltinESMExports();
    try {
      body();
    } finally {
      fs.renameSync = originalRename;
      syncBuiltinESMExports();
    }
  };

  writeFileSync(join(source, 'probe/added'), 'upgraded');
  let updateCalls = 0;
  let movedPlugin = '';
  withRename((from, to) => {
    updateCalls += 1;
    if (updateCalls === 1) {
      movedPlugin = to;
      return originalRename(from, to);
    }
    if (updateCalls === 2) throw Object.assign(Error('simulated forward failure'), { code: 'EIO' });
    throw Object.assign(Error('simulated rollback failure'), { code: 'EBUSY' });
  }, () => {
    assert.throws(() => change('update'), /Manual recovery needed:/);
  });
  const releases = readdirSync(join(dir, '.pui-releases')).filter(name => name.startsWith('release-'));
  assert.equal(releases.length, 1);
  assert.ok(existsSync(join(movedPlugin, 'worker.ts')));

  const retry = join(source, '..', 'retry-recovery');
  let setupCalls = 0;
  withRename((from, to) => {
    setupCalls += 1;
    if (setupCalls === 1) return originalRename(from, to);
    if (setupCalls === 2) throw Object.assign(Error('simulated setup forward failure'), { code: 'EIO' });
    throw Object.assign(Error('simulated setup rollback failure'), { code: 'EBUSY' });
  }, () => {
    assert.throws(() => manage('setup', retry, source, prepare, names => names), /Manual recovery needed:/);
  });
  const stagings = readdirSync(retry).filter(name => name.startsWith('.pui-install-'));
  assert.equal(stagings.length, 1);
  assert.ok(existsSync(join(retry, stagings[0], 'active.json')));
  assert.ok(findPartialRecoveryDirs(dir).length >= 1);
  assert.ok(findPartialRecoveryDirs(retry).length >= 1);
});

test('PID-aware .pui-busy writes owner.json, reclaims dead lock when clean, refuses live or partial locks', t => {
  const { dir, change } = fixture(t);
  const lock = join(dir, '.pui-busy');

  // Verify live owner blocks maintenance and doctor reports owner info without deleting lock.
  mkdirSync(lock);
  writeFileSync(join(lock, 'owner.json'), JSON.stringify({
    pid: process.pid, command: 'update', startedAt: '2026-01-01T00:00:00.000Z',
  }));
  try {
    assert.throws(() => change('update'), new RegExp(`PID ${process.pid}`));
    assert.throws(() => manage('doctor', dir, join(dir, '../source'), prepare, names => names), new RegExp(`PID ${process.pid}`));
    assert.ok(existsSync(lock));
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }

  // Spawn and finish a short-lived process to get a provably dead PID.
  const dead = spawnSync(process.execPath, ['-e', ''], { windowsHide: true });
  assert.ok(Number.isInteger(dead.pid) && dead.pid > 0);
  mkdirSync(lock);
  writeFileSync(join(lock, 'owner.json'), JSON.stringify({
    pid: dead.pid, command: 'update', startedAt: '2026-01-01T00:00:00.000Z',
  }));

  // Dead lock WITH partial recovery dir must NOT be reclaimed.
  const partial = join(dir, '.pui-install-orphan');
  mkdirSync(partial);
  assert.throws(() => manage('start', dir, join(dir, '../source'), prepare, names => names), /partial recovery dir/);
  assert.ok(existsSync(lock));
  rmSync(partial, { recursive: true, force: true });

  // Dead lock with NO partial recovery dir IS reclaimed cleanly.
  assert.deepEqual(manage('start', dir, join(dir, '../source'), prepare, names => names), ['pui.probe']);
  assert.equal(existsSync(lock), false);

  // Unknown lock (no owner.json) must NOT be reclaimed.
  mkdirSync(lock);
  try {
    assert.throws(() => manage('start', dir, join(dir, '../source'), prepare, names => names), /unknown owner/);
    assert.ok(existsSync(lock));
  } finally {
    rmdirSync(lock);
  }
});

test('maintenance writes persistent last.log in .pui-releases', t => {
  const { dir, source, change } = fixture(t);
  const lastLog = join(dir, '.pui-releases', 'last.log');
  assert.ok(existsSync(lastLog));
  assert.match(readFileSync(lastLog, 'utf8'), /command=setup\nstatus=ok\n/);

  writeFileSync(join(source, 'probe/added'), 'upgraded');
  change('update');
  assert.match(readFileSync(lastLog, 'utf8'), /command=update\nstatus=ok\n/);

  writeFileSync(join(dir, 'plugins/probe/added'), 'drift');
  assert.throws(() => change('rollback'), /drift/);
  const failed = readFileSync(lastLog, 'utf8');
  assert.match(failed, /command=rollback\nstatus=error\n/);
  assert.match(failed, /error=Plugin drift: probe/);
});

test('validateConfigFiles validates optional config JSON files and rejects malformed ones', t => {
  const { dir } = fixture(t);
  const configDir = join(dir, 'config');
  assert.deepEqual(validateConfigFiles(configDir), []);
  writeFileSync(join(configDir, 'subagents.json'), JSON.stringify({ schemaVersion: 1, modelMappings: {}, maxConcurrent: 4 }));
  writeFileSync(join(configDir, 'model-policy.json'), JSON.stringify({ schemaVersion: 1, providers: {} }));
  assert.deepEqual(validateConfigFiles(configDir), ['model-policy.json', 'subagents.json']);

  writeFileSync(join(configDir, 'model-policy.json'), '{}');
  assert.throws(() => validateConfigFiles(configDir), /Invalid config schema/);
  writeFileSync(join(configDir, 'model-policy.json'), JSON.stringify({ schemaVersion: 1, providers: {} }));

  writeFileSync(join(configDir, 'subagents.json'), JSON.stringify({ schemaVersion: 1, maxConcurrent: 4 }));
  assert.throws(() => validateConfigFiles(configDir), /Invalid config schema/);
  writeFileSync(join(configDir, 'subagents.json'), JSON.stringify({ schemaVersion: 1, modelMappings: {}, maxConcurrent: 4 }));

  writeFileSync(join(configDir, 'reasoning-summaries.json'), '{not-json');
  assert.throws(() => validateConfigFiles(configDir), /Invalid JSON in config file/);
  writeFileSync(join(configDir, 'reasoning-summaries.json'), JSON.stringify({ schemaVersion: 1, modelModes: { 'a/b': 'invalid' } }));
  assert.throws(() => validateConfigFiles(configDir), /Invalid config schema/);
  rmSync(join(configDir, 'reasoning-summaries.json'));

  writeFileSync(join(configDir, 'session-titles.json'), '[]');
  assert.throws(() => validateConfigFiles(configDir), /expected object/);
  writeFileSync(join(configDir, 'session-titles.json'), JSON.stringify({ schemaVersion: 1, enabled: false }));
  assert.ok(validateConfigFiles(configDir).includes('session-titles.json'));
  writeFileSync(join(configDir, 'session-titles.json'), JSON.stringify({ schemaVersion: 1, enabled: 'no' }));
  assert.throws(() => validateConfigFiles(configDir), /Invalid config schema/);
  writeFileSync(join(configDir, 'session-titles.json'), JSON.stringify({ schemaVersion: 1, models: ['a', 'b', 'c', 'd', 'e'] }));
  assert.throws(() => validateConfigFiles(configDir), /Invalid config schema/);
  rmSync(join(configDir, 'session-titles.json'));

  writeFileSync(join(configDir, 'pi-goal.json'), JSON.stringify({ continuationLimits: { noProgressTurns: 0 } }));
  assert.throws(() => validateConfigFiles(configDir), /Invalid config schema/);
  rmSync(join(configDir, 'pi-goal.json'));

  writeFileSync(join(configDir, 'web-search.json'), JSON.stringify({ proxy: 'http://127.0.0.1:8080' }));
  assert.throws(() => validateConfigFiles(configDir), /Invalid config schema.*proxy/);
});

test('doctor agrees with the web plugin on search and fetch providers', async t => {
  const { parseWebSearchConfig } = await import('../plugins/pui-research/servers.ts');
  const { dir } = fixture(t);
  const configDir = join(dir, 'config');
  for (const [routing, valid, invalid] of [
    ['searchRouting', ['exa', 'duckduckgo', 'tabstack'], ['kimi', 'serpapi', 'search1api', 'specstream', 'brightdata']],
    ['fetchRouting', ['http', 'brightdata', 'tabstack'], ['search1api', 'specstream']],
  ]) {
    for (const provider of [...valid, ...invalid]) {
      const config = { [routing]: { providers: [provider] } };
      writeFileSync(join(configDir, 'web-search.json'), JSON.stringify(config));
      if (valid.includes(provider)) {
        assert.doesNotThrow(() => parseWebSearchConfig(config));
        assert.deepEqual(validateConfigFiles(configDir), ['web-search.json']);
      } else {
        assert.throws(() => parseWebSearchConfig(config), /invalid provider/);
        assert.throws(() => validateConfigFiles(configDir), /invalid provider/, provider);
      }
    }
  }
});

test('childEnv sets PYTHONIOENCODING=utf-8 on win32 only when unset', () => {
  const dir = join(tmpdir(), 'pui-env-test');
  assert.equal(childEnv(dir, {}, 'win32').PYTHONIOENCODING, 'utf-8');
  assert.equal(childEnv(dir, { PYTHONIOENCODING: 'latin-1' }, 'win32').PYTHONIOENCODING, 'latin-1');
  assert.equal(childEnv(dir, { PYTHONUTF8: '1' }, 'win32').PYTHONIOENCODING, undefined);
  assert.equal(childEnv(dir, {}, 'linux').PYTHONIOENCODING, undefined);
});

test('afterChange runs inside .pui-busy lock and failures record status=error in last.log', t => {
  const { home, source, dir } = fixture(t);

  // Setup failure in afterChange prevents launch, writes status=error, and releases .pui-busy.
  const fresh = join(home, 'fresh-brand-fail');
  let launched = false;
  assert.throws(() => manage('setup', fresh, source, prepare, () => {
    launched = true;
  }, op => {
    assert.equal(op, 'setup');
    assert.ok(existsSync(join(fresh, '.pui-busy')));
    throw Error('simulated setup branding failure');
  }), /simulated setup branding failure/);
  assert.equal(launched, false);
  assert.equal(existsSync(join(fresh, '.pui-busy')), false);
  const setupLog = readFileSync(join(fresh, '.pui-releases', 'last.log'), 'utf8');
  assert.match(setupLog, /command=setup\nstatus=error\n/);
  assert.match(setupLog, /error=simulated setup branding failure/);

  // Update failure in afterChange runs under .pui-busy, writes status=error, and releases .pui-busy.
  writeFileSync(join(source, 'probe/added'), 'upgraded');
  assert.throws(() => manage('update', dir, source, prepare, names => names, op => {
    assert.equal(op, 'update');
    assert.ok(existsSync(join(dir, '.pui-busy')));
    throw Error('simulated update branding failure');
  }), /simulated update branding failure/);
  assert.equal(existsSync(join(dir, '.pui-busy')), false);
  const updateLog = readFileSync(join(dir, '.pui-releases', 'last.log'), 'utf8');
  assert.match(updateLog, /command=update\nstatus=error\n/);
  assert.match(updateLog, /error=simulated update branding failure/);
});

test('parseStatusOutput and parseCliArgs handle idle-wait update flags and validation', () => {
  assert.deepEqual(parseStatusOutput(1, 'not running\n  data directory  /x\n'), {
    running: false, state: 'stopped', workers: [], port: null, version: null,
  });
  assert.deepEqual(
    parseStatusOutput(0, 'running\n  port            64394\n  workers         none\n  version         1.11.0\n'),
    { running: true, state: 'running', workers: [], port: '64394', version: '1.11.0' },
  );
  assert.deepEqual(
    parseStatusOutput(0, 'running\n  port            64394\n  workers         111 222\n  version         1.11.0\n'),
    { running: true, state: 'running', workers: ['111', '222'], port: '64394', version: '1.11.0' },
  );

  assert.deepEqual(parseCliArgs(['update', '--auto', '--timeout', '30', '--ref', 'v1.0.1']), {
    command: 'update',
    options: { auto: true, timeoutMs: 30_000, ref: 'v1.0.1' },
  });
  assert.deepEqual(parseCliArgs(['update', '--wait-idle', '--timeout=15', '--ref=release/1.0']), {
    command: 'update',
    options: { auto: true, timeoutMs: 15_000, ref: 'release/1.0' },
  });
  assert.throws(() => parseCliArgs(['update', '--timeout', '10']), /require --auto/);
  assert.throws(() => parseCliArgs(['update', '--auto', '--timeout', '-5']), /Invalid --timeout/);
  assert.throws(() => parseCliArgs(['update', '--auto', '--ref', '-bad']), /Invalid git ref/);
  assert.throws(() => validateGitRef('a..b'), /Invalid git ref/);
  assert.throws(() => validateGitRef('main.lock'), /Invalid git ref/);
});

test('checkoutRef refuses dirty trees and fetches/checks out clean validated refs', () => {
  const calls = [];
  assert.throws(
    () => checkoutRef('/repo', 'v1.0.1', (_root, args) => {
      calls.push(args);
      if (args[0] === 'rev-parse') return { status: 0, stdout: 'true\n' };
      if (args[0] === 'status') return { status: 0, stdout: ' M README.md\n' };
      throw Error('unexpected git call: ' + args.join(' '));
    }),
    /dirty/,
  );

  const okCalls = [];
  const res = checkoutRef('/repo', 'v1.0.1', (_root, args) => {
    okCalls.push(args);
    if (args[0] === 'rev-parse') return { status: 0, stdout: 'true\n' };
    if (args[0] === 'status') return { status: 0, stdout: '' };
    return { status: 0, stdout: '' };
  });
  assert.deepEqual(res, { ref: 'v1.0.1' });
  assert.deepEqual(okCalls[2], ['fetch', '--tags', 'origin', '--', 'v1.0.1']);
  assert.deepEqual(okCalls[3], ['checkout', '--detach', 'FETCH_HEAD']);
});

test('waitForIdle polls until workers clear or times out', async () => {
  let step = 0;
  let nowMs = 0;
  const waited = [];
  const result = await waitForIdle({
    getStatus: () => {
      step += 1;
      if (step < 3) return { running: true, state: 'running', workers: ['w1'] };
      return { running: true, state: 'running', workers: [] };
    },
    timeoutMs: 10_000,
    pollIntervalMs: 1_000,
    now: () => nowMs,
    sleep: async ms => { waited.push(ms); nowMs += ms; },
  });
  assert.equal(result.idle, true);
  assert.equal(result.running, true);
  assert.deepEqual(waited, [1_000, 1_000]);

  nowMs = 0;
  const timedOut = await waitForIdle({
    getStatus: () => ({ running: true, state: 'running', workers: ['busy'] }),
    timeoutMs: 2_500,
    pollIntervalMs: 1_000,
    now: () => nowMs,
    sleep: async ms => { nowMs += ms; },
  });
  assert.equal(timedOut.idle, false);
});

test('autoUpdate refuses unknown initial status and failed or incomplete idle probes', async t => {
  const { source, dir } = fixture(t);
  const busy = parseStatusOutput(0, 'running\n  workers  123\n');
  const timeout = parseStatusOutput(null, '');
  const receipt = join(dir, '.pui-releases', 'active.json');
  const before = readFileSync(receipt, 'utf8');
  for (const statuses of [
    [timeout],
    [busy, timeout],
    [busy, parseStatusOutput(1, 'stopped\n')],
    [busy, parseStatusOutput(0, 'running\n  workers     \n')],
    [busy, parseStatusOutput(0, 'running\n  workers  none\n  workers  123\n')],
    [busy, parseStatusOutput(0, 'running\n  workers  \n  workers  none\n')],
  ]) {
    const events = [];
    await assert.rejects(() => autoUpdate({
      dir, source, prepare, timeoutMs: 0,
      getStatus: () => statuses.shift(),
      stopServer: () => events.push('stop'),
      startServer: () => events.push('start'),
    }), /status|Timed out/);
    assert.deepEqual(events, []);
    assert.equal(readFileSync(receipt, 'utf8'), before);
  }
});

test('autoUpdate requires positive offline status before recovering from a pre-publish failure', async t => {
  const { source, dir } = fixture(t);
  const original = childProcess.spawnSync;
  const events = [];
  childProcess.spawnSync = (_node, args) => {
    events.push(args.slice(1));
    return { status: null, stdout: '' };
  };
  syncBuiltinESMExports();
  try {
    await assert.rejects(() => autoUpdate({
      dir, source, prepare, piName: 'probe',
      getStatus: () => parseStatusOutput(0, 'running\n  workers  none\n'),
      stopServer: () => events.push('stop'),
      startServer: () => events.push('start'),
    }), /Cannot confirm offline status.*manual recovery/i);
  } finally {
    childProcess.spawnSync = original;
    syncBuiltinESMExports();
  }
  assert.deepEqual(events, ['stop', ['status', '--pi', 'probe'], ['status', '--pi', 'probe']]);
  const log = readFileSync(join(dir, '.pui-releases/last.log'), 'utf8');
  assert.match(log, /rolledBack=false\nrestarted=false\nmanualRecovery=true\n/);
});

test('autoUpdate accepts confirmed offline status without starting the server', async t => {
  const { source, dir } = fixture(t);
  const result = await autoUpdate({
    dir, source, prepare,
    getStatus: () => parseStatusOutput(1, 'not running\n'),
    stopServer: () => assert.fail('unexpected stop'),
    startServer: () => assert.fail('unexpected start'),
  });
  assert.equal(result.wasRunning, false);
  assert.equal(result.restarted, false);
});

test('autoUpdate waits for idle, stops, updates, restarts, and rolls back on post-publish failure', async t => {
  const { source, dir } = fixture(t);
  const events = [];
  let pollCount = 0;

  writeFileSync(join(source, 'probe', 'added'), 'v2');
  const ok = await autoUpdate({
    dir,
    source,
    prepare,
    launch: names => names,
    afterChange: op => events.push(`brand:${op}`),
    timeoutMs: 10_000,
    pollIntervalMs: 500,
    sleep: async () => {},
    getStatus: () => {
      pollCount += 1;
      if (pollCount === 1) return { running: true, state: 'running', workers: ['worker-1'] };
      if (pollCount === 2) return { running: true, state: 'running', workers: ['worker-1'] };
      if (pollCount === 3) return { running: true, state: 'running', workers: [] };
      return { running: false, state: 'stopped', workers: [] };
    },
    stopServer: () => events.push('stop'),
    startServer: () => events.push('start'),
  });

  assert.equal(ok.ok, true);
  assert.equal(ok.wasRunning, true);
  assert.equal(ok.restarted, true);
  assert.equal(ok.rolledBack, false);
  assert.deepEqual(events, ['stop', 'brand:update', 'start']);
  assert.equal(readFileSync(join(dir, 'plugins', 'probe', 'added'), 'utf8'), 'v2');
  const okLog = readFileSync(join(dir, '.pui-releases', 'last.log'), 'utf8');
  assert.match(okLog, /command=update\nstatus=ok\n/);
  assert.match(okLog, /mode=auto\n/);
  assert.match(okLog, /wasRunning=true\n/);
  assert.match(okLog, /restarted=true\n/);

  // Failure after publish rolls back managed plugins and restarts previous server.
  writeFileSync(join(source, 'probe', 'added'), 'v3');
  const failEvents = [];
  let serverUp = true;
  await assert.rejects(
    () => autoUpdate({
      dir,
      source,
      prepare,
      launch: names => names,
      afterChange: () => {
        failEvents.push('brand:fail');
        throw Error('branding failed');
      },
      afterRollbackChange: () => failEvents.push('brand:rollback'),
      getStatus: () => (serverUp
        ? { running: true, state: 'running', workers: [] }
        : { running: false, state: 'stopped', workers: [] }),
      stopServer: () => { serverUp = false; failEvents.push('stop'); },
      startServer: () => { serverUp = true; failEvents.push('start'); },
    }),
    /branding failed.*rolled back managed plugins.*restarted previous server/,
  );
  assert.deepEqual(failEvents, ['stop', 'brand:fail', 'brand:rollback', 'start']);
  assert.equal(readFileSync(join(dir, 'plugins', 'probe', 'added'), 'utf8'), 'v2');
  const errLog = readFileSync(join(dir, '.pui-releases', 'last.log'), 'utf8');
  assert.match(errLog, /command=update\nstatus=error\n/);
  assert.match(errLog, /rolledBack=true\n/);
  assert.match(errLog, /restarted=true\n/);
});

test('autoUpdate stops a failed launch, rolls back and verifies the previous release', async t => {
  const { source, dir } = fixture(t);
  writeFileSync(join(source, 'probe/added'), 'v2');
  const updated = () => existsSync(join(dir, 'plugins/probe/added'));
  const events = [];
  const failure = Error('Plugin not loaded: pui.probe');
  await assert.rejects(() => autoUpdate({
    dir, source, prepare,
    getStatus: () => parseStatusOutput(0, 'running\n  workers  none\n'),
    stopServer: () => events.push('stop'),
    startServer: () => {
      events.push(updated() ? 'start new' : 'start old');
      if (updated()) throw failure;
    },
    afterRollbackChange: () => events.push('restore'),
  }), error => error.cause === failure && /rolled back managed plugins.*restarted previous server/.test(error.message));
  assert.deepEqual(events, ['stop', 'start new', 'stop', 'restore', 'start old']);
  assert.equal(updated(), false);
  const log = readFileSync(join(dir, '.pui-releases/last.log'), 'utf8');
  assert.match(log, /status=error\n/);
  assert.match(log, /rolledBack=true\nrestarted=true\n/);
});

test('autoUpdate requires manual recovery when the failed launch cannot be stopped', async t => {
  const { source, dir } = fixture(t);
  const events = [];
  await assert.rejects(() => autoUpdate({
    dir, source, prepare,
    getStatus: () => parseStatusOutput(0, 'running\n  workers  none\n'),
    stopServer: () => {
      events.push('stop');
      if (events.length > 1) throw Error('stop failed');
    },
    startServer: () => { events.push('start'); throw Error('verification failed'); },
    afterRollbackChange: () => events.push('restore'),
  }), /verification failed.*stop failed.*manual recovery/i);
  assert.deepEqual(events, ['stop', 'start', 'stop']);
  const log = readFileSync(join(dir, '.pui-releases/last.log'), 'utf8');
  assert.match(log, /rolledBack=false\nrestarted=false\nmanualRecovery=true\n/);
});

test('autoUpdate never interrupts workers or guesses server state during recovery', async t => {
  const { source, dir } = fixture(t);
  for (const status of [parseStatusOutput(null, ''), parseStatusOutput(0, 'running\n  workers  123\n')]) {
    const events = [];
    await assert.rejects(() => autoUpdate({
      dir, source, prepare,
      getStatus: () => events.length ? status : parseStatusOutput(0, 'running\n  workers  none\n'),
      stopServer: () => events.push('stop'),
      startServer: () => { events.push('start'); throw Error('verification failed'); },
      afterRollbackChange: () => events.push('restore'),
    }), /verification failed.*manual recovery/i);
    assert.deepEqual(events, ['stop', 'start']);
  }
});

test('autoUpdate leaves server offline when update requires manual recovery', async t => {
  const { source, dir } = fixture(t);
  const events = [];
  let serverUp = true;

  await assert.rejects(
    () => autoUpdate({
      dir,
      source,
      prepare,
      launch: names => names,
      afterChange: () => {
        events.push('brand:manual');
        throw Error('Manual recovery needed: simulated partial publish');
      },
      afterRollbackChange: () => events.push('brand:rollback'),
      getStatus: () => (serverUp
        ? { running: true, state: 'running', workers: [] }
        : { running: false, state: 'stopped', workers: [] }),
      stopServer: () => { serverUp = false; events.push('stop'); },
      startServer: () => { serverUp = true; events.push('start'); },
    }),
    /Manual recovery needed: simulated partial publish.*left server offline for manual recovery/,
  );

  assert.deepEqual(events, ['stop', 'brand:manual']);
  assert.equal(serverUp, false);
  const log = readFileSync(join(dir, '.pui-releases', 'last.log'), 'utf8');
  assert.match(log, /command=update\nstatus=error\n/);
  assert.match(log, /rolledBack=false\n/);
  assert.match(log, /restarted=false\n/);
  assert.match(log, /manualRecovery=true\n/);
});

test('doctor reports autostart status read-only', t => {
  const { home } = fixture(t);
  const env = { APPDATA: join(home, 'AppData', 'Roaming') };
  const statusLine = formatAutostartStatus({ platform: 'win32', home, env });
  assert.match(statusLine, /^Autostart: disabled \(.*PUI-Roam\.vbs\)$/);
  assert.equal(existsSync(join(env.APPDATA, 'Microsoft')), false);
});

test('CLI failure formatting surfaces exit codes, spawn errors, and redacted diagnostics without leaking owner links', () => {
  assert.equal(
    redactCliOutput('Open http://127.0.0.1:4321/_pi-roam/sign-in/owner/secret-token-xyz now'),
    'Open [redacted owner link] now',
  );
  assert.equal(
    redactCliOutput('path /_pi-roam/sign-in/owner/abc123 failed'),
    'path [redacted owner link] failed',
  );
  assert.equal(redactCliOutput('http://localhost/_p4/sign-in/owner/#example'), '[redacted owner link]');
  assert.doesNotMatch(formatCliFailure('start', { error: Error('/_pi-roam/sign-in/owner/#example') }), /example/);
  const exitMsg = formatCliFailure('start', {
    status: 2,
    stderr: 'Error: EADDRINUSE at http://127.0.0.1:3000/_pi-roam/sign-in/owner/tok999\n',
    stdout: '',
  });
  assert.match(exitMsg, /Roam start failed \(exit code 2\): Error: EADDRINUSE at \[redacted owner link\]/);
  assert.doesNotMatch(exitMsg, /tok999/);

  const spawnMsg = formatCliFailure('status', { error: Error('ENOENT'), status: null, stderr: '', stdout: '' });
  assert.match(spawnMsg, /Roam status failed \(spawn error: ENOENT\)/);

  const signalMsg = formatCliFailure('stop', { status: null, signal: 'SIGKILL', stderr: '', stdout: '' });
  assert.match(signalMsg, /Roam stop failed \(signal SIGKILL\)/);
});
