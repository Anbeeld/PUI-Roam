import assert from 'node:assert/strict';
import childProcess, { spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { isCompatibleRoamVersion, parseCliArgs, run, validateConfigFiles } from '../scripts/roam.js';
import { cliTarget, namedPaths } from '../scripts/target.js';

function isolatedHome(t) {
  const home = mkdtempSync(join(tmpdir(), 'pui-pi-'));
  const keys = ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME',
    'XDG_STATE_HOME', 'XDG_CACHE_HOME'];
  const saved = new Map(keys.map(key => [key, process.env[key]]));
  t.after(() => {
    for (const [key, value] of saved) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    rmSync(home, { recursive: true, force: true });
  });
  for (const key of keys) process.env[key] = home;
  assert.equal(homedir(), home);
  return home;
}

test('CLI selects named and directory targets independently of standalone destination', () => {
  const target = (args, env = {}) => cliTarget(parseCliArgs(['start', ...args]).options, env);
  assert.deepEqual(target([]), { pi: 'pui-roam' });
  assert.deepEqual(target([], { PUI_ROAM_PI: 'env' }), { pi: 'env' });
  assert.deepEqual(target(['--pi', 'a_b-9'], { PUI_ROAM_PI: 'env' }), { pi: 'a_b-9' });
  assert.deepEqual(target(['--pi=2']), { pi: '2' });
  assert.equal(target([], { PUI_ROAM_DIR: tmpdir(), PUI_ROAM_PI: 'env' }), tmpdir());
  assert.throws(() => target(['--pi=a'], { PUI_ROAM_DIR: tmpdir() }), /conflicts/);
  for (const name of ['', 'Upper', '_a', '-a', '../x', 'a'.repeat(33)]) {
    assert.throws(() => target(['--pi', name]), /Invalid --pi/);
    assert.throws(() => target([], { PUI_ROAM_PI: name }), /Invalid --pi/);
  }
  assert.throws(() => target(['--pi']), /Invalid --pi/);
  for (const command of ['install:standalone', 'uninstall:standalone']) {
    for (const args of [['--dir', tmpdir()], ['--dir=' + tmpdir()]]) {
      assert.deepEqual(parseCliArgs([command, ...args]), { command, options: { targetDir: tmpdir() } });
    }
  }
});

test('named paths follow Pi platform conventions and ignore relative XDG overrides', () => {
  const env = { XDG_CONFIG_HOME: '/cfg', XDG_DATA_HOME: '/data', LOCALAPPDATA: 'D:\\local' };
  assert.deepEqual(namedPaths('x', 'win32', env, 'C:\\home'), {
    dir: 'C:\\home\\.config\\pi\\server\\x', data: 'D:\\local\\Pi\\pis\\x',
  });
  assert.deepEqual(namedPaths('x', 'darwin', env, '/home'), {
    dir: '/home/.config/pi/server/x', data: '/home/Library/Application Support/Pi/pis/x',
  });
  assert.deepEqual(namedPaths('x', 'linux', env, '/home'), {
    dir: '/cfg/pi/server/x', data: '/data/pi/pis/x',
  });
  assert.deepEqual(namedPaths('x', 'linux', { XDG_CONFIG_HOME: 'relative' }, '/home'), {
    dir: '/home/.config/pi/server/x', data: '/home/.local/share/pi/pis/x',
  });
});

test('only stable compatible server versions pass', () => {
  for (const v of ['1.11.0', '1.11.1', '1.12.0', '1.100.0+build.1']) assert.ok(isCompatibleRoamVersion(v, '1.11.0'));
  for (const v of [undefined, '', '1.10.9', '2.0.0', '1.12.0-rc.1', 'v1.11.0', '1.011.0', '1.11', '1.11.x']) {
    assert.equal(isCompatibleRoamVersion(v, '1.11.0'), false, v);
  }
  assert.equal(isCompatibleRoamVersion('1.11.1', '1.11.2'), false);
});

test('doctor checks all six optional config schemas', t => {
  const home = isolatedHome(t);
  const valid = {
    'model-policy.json': { schemaVersion: 1, providers: {} },
    'reasoning-summaries.json': { schemaVersion: 1, modelModes: {} },
    'session-titles.json': { schemaVersion: 1, models: [] },
    'subagents.json': { schemaVersion: 1, modelMappings: {} },
    'pi-goal.json': { completionReview: { enabled: true } },
    'web-search.json': { workflow: 'none' },
  };
  const files = Object.keys(valid);
  for (const name of files) {
    writeFileSync(join(home, name), 'null');
    assert.throws(() => validateConfigFiles(home), /expected object/);
    writeFileSync(join(home, name), JSON.stringify(valid[name]));
  }
  assert.deepEqual(validateConfigFiles(home), files);
});

test('a foreign config or data directory prevents adoption even on implicit setup', t => {
  isolatedHome(t);
  for (const key of ['dir', 'data']) {
    const paths = namedPaths(key);
    mkdirSync(paths[key], { recursive: true });
    const file = join(paths[key], 'foreign');
    writeFileSync(file, 'keep');
    for (const op of ['setup', 'start']) {
      assert.throws(() => run(op, { pi: key }, undefined, { brand: false }), /Refusing to adopt/);
    }
    assert.equal(readFileSync(file, 'utf8'), 'keep');
    assert.equal(existsSync(join(paths.dir, '.pui-roam')), false);
  }
});

test('named Pi stays discoverable after stop', t => {
  isolatedHome(t);
  const pi = 'pui-roam';
  const { dir, data } = namedPaths(pi);
  const root = join(import.meta.dirname, '..');
  const invoke = op => run(op, { pi }, undefined, { brand: false });
  const listed = () => {
    const result = spawnSync(process.execPath, [join(root, 'node_modules/@earendil-works/pi-roam/dist/pi-roam.js'),
      'list', '--json'], { encoding: 'utf8', windowsHide: true });
    assert.equal(result.status, 0);
    return JSON.parse(result.stdout).pis.find(row => row.name === pi);
  };
  invoke('setup');
  assert.equal(existsSync(data), false);
  assert.ok(existsSync(join(dir, '.pui-runtime.json')));
  try {
    const port = invoke('start');
    assert.equal(listed()?.state, 'running');
    assert.equal(invoke('doctor'), port);
    assert.throws(() => invoke('update'), /offline status/);
    invoke('restart');
    assert.equal(listed()?.state, 'running');
  } finally {
    invoke('stop');
  }
  assert.equal(listed()?.state, 'stopped');
  assert.throws(() => invoke('doctor'), /not running/);
});

test('runtime refresh and doctor work independently of server startup and plugin hashes', t => {
  const home = isolatedHome(t);
  const pi = 'test-pi';
  const { dir, data } = namedPaths(pi);
  const root = join(import.meta.dirname, '..');
  const source = join(home, 'source');
  mkdirSync(join(source, 'probe'), { recursive: true });
  writeFileSync(join(source, 'probe/plugin.json'), JSON.stringify({ name: 'pui.probe' }));
  const invoke = op => run(op, { pi }, source, { brand: false });
  const pointer = join(dir, '.pui-runtime.json');
  const verify = () => {
    assert.deepEqual(JSON.parse(readFileSync(pointer, 'utf8')), { schemaVersion: 1, modulesDir: join(root, 'node_modules') });
    assert.deepEqual(readdirSync(dir).filter(name => name.startsWith('.pui-runtime')), ['.pui-runtime.json']);
    assert.equal(existsSync(join(dir, 'plugins', '.pui-runtime.json')), false);
  };
  const logs = t.mock.method(console, 'log', () => {});
  run('setup', undefined, source, { pi, brand: false });
  assert.equal(logs.mock.calls.at(-1).arguments[0], `PUI Roam prepared at ${dir}`);
  verify();
  assert.equal(existsSync(data), false);
  writeFileSync(pointer, 'stale');
  const original = childProcess.spawnSync;
  let version = '1.12.1';
  try {
    childProcess.spawnSync = (exe, args) => {
      if (exe === 'git') return { status: 0 };
      if (exe !== process.execPath) return { status: 0 };
      assert.deepEqual(args.slice(-2), ['--pi', pi]);
      if (args[1] === 'status') return { status: 0, stdout: 'port 9999\nversion ' + version + '\n' };
      if (args[1] === 'plugin') {
        const names = ['pi.coding', 'pi.subagents', 'pi.terminals', 'pi.providers', 'pi.prompt', 'pi.context',
          'pi.agent-to-agent', 'pui.probe'];
        return { status: 0, stdout: JSON.stringify({ plugins: names.map(name => ({ name, state: 'loaded' })) }) };
      }
      return { status: 0, stdout: 'http://127.0.0.1:9999/_pi-roam/sign-in/owner/' };
    };
    syncBuiltinESMExports();
    const warnings = t.mock.method(console, 'warn', () => {});
    const port = invoke('start');
    assert.equal(port, '9999');
    assert.match(logs.mock.calls.at(-1).arguments[0], /^PUI Roam ready at /);
    assert.match(warnings.mock.calls[0].arguments[0], /1\.12\.1.*1\.12\.0.*branding/);
    verify();
    assert.throws(() => invoke('update'), /offline status/);
    for (version of ['', '1.10.0', '1.11.1', '2.0.0']) assert.throws(() => invoke('doctor'), /incompatible version/);
    version = '1.12.0';
    for (const content of [null, 'invalid', JSON.stringify({ schemaVersion: 1, modulesDir: join(dir, 'missing') })]) {
      if (content === null) rmSync(pointer);
      else writeFileSync(pointer, content);
      warnings.mock.resetCalls();
      assert.equal(invoke('doctor'), port);
      assert.ok(warnings.mock.calls.some(call => call.arguments[0].includes('.pui-runtime.json')));
      assert.equal(existsSync(pointer) ? readFileSync(pointer, 'utf8') : null, content);
    }
    invoke('restart');
    verify();
    writeFileSync(pointer, 'stale');
    invoke('login');
    verify();
    invoke('stop');
  } finally {
    childProcess.spawnSync = original;
    syncBuiltinESMExports();
  }
  for (const op of ['update', 'rollback']) {
    writeFileSync(pointer, 'stale');
    invoke(op);
    verify();
  }
  invoke('remove');
  assert.equal(existsSync(pointer), false);
});
