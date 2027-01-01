import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { openSync, closeSync, copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { parseCliArgs } from '../scripts/roam.js';
import { bundledNodePath, installStandalone } from '../scripts/standalone.js';
import { checkTools, selfUpdate, validateRepo } from '../scripts/self-update.js';

const read = path => readFileSync(path, 'utf8');
function put(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, typeof value === 'string' ? value : JSON.stringify(value));
}
function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

test('prerequisites are actionable and checked before discovery', () => {
  for (const missing of ['git', 'npm']) {
    assert.throws(() => checkTools((name, args) => {
      assert.deepEqual(args, ['--version']);
      return { status: name === missing ? null : 0 };
    }), new RegExp('Install ' + missing));
  }
  for (const repo of ['--upload-pack=x', 'ext::bad', 'x\nbad', 'https://user:password@example.org/a', '']) {
    assert.throws(() => validateRepo(repo), /Invalid/);
  }
  assert.deepEqual(parseCliArgs(['self-update', '--json', '--ref=main', '--timeout', '4', '--force', '--repo', 'https://example.org/a', '--pi', 'test']).options,
    { json: true, ref: 'main', timeoutMs: 4000, force: true, repo: 'https://example.org/a', pi: 'test' });
  assert.throws(() => parseCliArgs(['self-update', '--ref', '../bad']), /Invalid/);
});

// Exercise the real CLI in separate bundled Node processes. Only the Roam
// executable, branding and package installation are replaced by fixtures.
const fakeCli = String.raw`
const fs = require('node:fs');
const path = require('node:path');
const dir = process.argv.at(-1);
const flag = path.join(dir, 'running');
const version = require('../../../../package.json').version;
const command = process.argv[2];
const fail = fs.existsSync(path.join(dir, 'fail-' + command)) && version === '1.10.0';
fs.appendFileSync(path.join(dir, 'events'), command + ' ' + version + '\n');
if (!fs.existsSync(path.join(dir, '.pui-busy/owner.json'))) process.exit(8);
if (command === 'status') {
  if (!fs.existsSync(flag)) { console.log('not running'); process.exit(1); }
  console.log('running\nworkers none\nport 1234\nversion 1.0.0');
}
if (command === 'start') fs.writeFileSync(flag, version);
if (command === 'stop') fs.rmSync(flag, {force:true});
if (command === 'plugin') console.log(JSON.stringify({ plugins:
  ['pi.coding','pi.subagents','pi.terminals','pi.providers','pi.prompt','pi.context','pi.agent-to-agent','probe']
  .map(name => ({name, state:'loaded'})) }));
if (fail) {
  console.error('https://example:dummy@example.org/a /_pi-roam/sign-in/owner/dummy');
  process.exit(2);
}
`;

function install(root) {
  mkdirSync(dirname(bundledNodePath(root)), { recursive: true });
  copyFileSync(process.execPath, bundledNodePath(root));
  for (const name of ['@earendil-works/pi-roam', 'pi-web-access', '@playwright/mcp']) {
    put(join(root, 'node_modules', name, 'package.json'), { version: '1.0.0', type: 'commonjs' });
  }
  put(join(root, 'node_modules/@earendil-works/pi-roam/dist/pi-roam.js'), fakeCli);
}

function fixture(t, standalone = false) {
  const home = mkdtempSync(join(tmpdir(), 'pui self-'));
  t.after(() => rmSync(home, { recursive: true, force: true, maxRetries: 4 }));
  const repo = join(home, 'remote.git');
  const src = join(home, 'source');
  const root = join(home, 'app');
  const dir = join(home, 'instance');
  const data = join(home, 'data');
  git(home, 'init', '--bare', repo);
  git(home, 'init', '-b', 'main', src);
  git(src, 'remote', 'add', 'origin', repo);
  cpSync(join(import.meta.dirname, '../scripts'), join(src, 'scripts'), { recursive: true });
  put(join(src, 'scripts/branding.js'), "export function applyBranding() {} export function restoreBranding() {} export function verifyBranding() { return { ok: true }; }");
  put(join(src, 'assets/test'), 'test');
  put(join(src, '.gitignore'), 'node_modules/\n');
  put(join(src, 'plugins/probe/plugin.json'), { name: 'probe' });
  function commit(version) {
    put(join(src, 'package.json'), { type: 'module', version, dependencies: { node: process.versions.node, '@earendil-works/pi-roam': '1.0.0', 'pi-web-access': '1.0.0', '@playwright/mcp': '1.0.0' } });
    put(join(src, 'plugins/probe/version'), version);
    git(src, 'add', '.');
    git(src, '-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '-m', version);
    git(src, 'tag', 'v' + version);
    git(src, 'push', '--tags', 'origin', 'main');
  }
  commit('1.9.0');
  if (standalone) {
    install(src);
    installStandalone(src, root, { repoUrl: repo });
  } else {
    git(home, 'clone', '-b', 'main', repo, root);
    install(root);
  }
  const cli = (...args) => spawnSync(bundledNodePath(root), [join(root, 'scripts/roam.js'), ...args],
    { cwd: home, encoding: 'utf8', env: { ...process.env, PUI_ROAM_DIR: dir } });
  const setup = cli('setup');
  assert.equal(setup.status, 0, setup.stderr);
  put(join(dir, 'running'), '1.9.0');
  put(join(dir, '.pui-runtime.json'), '{"previous":true}');
  const local = ['plugins/personal/plugin.json', 'plugins/personal/a/b/file', 'config/custom.json', 'config/agents/user.md']
    .map(file => join(dir, file)).concat(join(data, 'session'));
  for (const path of local) put(path, '{"name":"local"}');
  const receipt = read(join(dir, '.pui-releases/active.json'));
  const update = options => selfUpdate({ root, target: { dir, data }, install, ...options });
  const verify = version => {
    for (const path of local) assert.equal(read(path), '{"name":"local"}');
    assert.equal(existsSync(join(dir, '.pui-busy')), false);
    assert.equal(read(join(dir, 'plugins/probe/version')), version);
    assert.equal(JSON.parse(read(join(root, 'package.json'))).version, version);
    assert.equal(read(join(dir, 'running')), version);
    assert.ok(existsSync(bundledNodePath(root)));
    assert.ok(!readdirSync(home).some(name => name.startsWith('.pui-update-')));
    if (standalone) assert.equal(JSON.parse(read(join(root, '.pui-roam-runtime'))).repoUrl, repo);
    if (version === '1.9.0') {
      assert.equal(read(join(dir, '.pui-runtime.json')), '{"previous":true}');
      assert.equal(read(join(dir, '.pui-releases/active.json')), receipt);
      if (!standalone) assert.equal(git(root, 'branch', '--show-current'), 'main');
    } else assert.equal(JSON.parse(read(join(dir, '.pui-runtime.json'))).modulesDir, join(root, 'node_modules'));
  };
  return { root, src, repo, dir, data, cli, update, verify, release: () => commit('1.10.0') };
}

test('check and no-op avoid instance changes, compare numerically and ignore prereleases', async t => {
  const f = fixture(t);
  const before = read(join(f.dir, 'events'));
  assert.equal((await f.update()).updated, false);
  f.release();
  git(f.src, 'tag', 'v2.0.0-beta');
  git(f.src, 'push', '--tags', 'origin');
  const result = f.cli('self-update', '--check', '--json');
  assert.equal(result.status, 0, result.stderr);
  const info = JSON.parse(result.stdout);
  assert.equal(info.ref, 'v1.10.0');
  assert.equal(info.updateAvailable, true);
  assert.equal((await f.update({ check: true, ref: 'v1.9.0' })).updateAvailable, false);
  assert.equal((await f.update({ check: true, ref: 'main' })).ref, 'main');
  assert.equal(read(join(f.dir, 'events')), before);
  f.verify('1.9.0');
});

test('dirty worktree, failed staging and unmanaged collisions leave server alone', async t => {
  const f = fixture(t);
  const before = read(join(f.dir, 'events'));
  f.release();
  const dirty = join(f.root, 'untracked');
  put(dirty, 'local');
  await assert.rejects(f.update(), /dirty/);
  rmSync(dirty);
  await assert.rejects(f.update({ install() { throw Error('install failed'); } }), /install failed/);
  put(join(f.src, 'plugins/personal/plugin.json'), { name: 'personal' });
  git(f.src, 'add', '.');
  git(f.src, '-c', 'user.name=test', '-c', 'user.email=test@example.org', 'commit', '-m', 'collision');
  git(f.src, 'push', 'origin', 'main');
  await assert.rejects(f.update({ ref: 'main' }), /Unmanaged collision/);
  assert.equal(read(join(f.dir, 'events')), before);
  f.verify('1.9.0');
});

test('standalone refuses overlap in either direction', t => {
  const f = fixture(t);
  for (const targetDir of [f.dir, join(f.data, 'app'), dirname(f.data)]) {
    assert.throws(() => installStandalone(f.root, targetDir, { managedRoot: f.dir, dataDir: f.data }), /overlap/);
  }
});

for (const mode of ['checkout', 'standalone']) {
  for (const failure of [null, 'start', 'doctor']) {
    test(mode + ' ' + (failure ? failure + ' failure restores previous release' : 'upgrades'), async t => {
      const f = fixture(t, mode === 'standalone');
      f.release();
      if (failure) {
        if (failure === 'doctor') put(join(f.dir, 'config/pi-goal.json'), 'invalid');
        else put(join(f.dir, 'fail-start'), '1');
        await assert.rejects(f.update(), /rolled back/);
        f.verify('1.9.0');
        const log = read(join(f.dir, '.pui-releases/last.log'));
        assert.match(log, /rolledBack=true/);
        if (failure === 'doctor') assert.match(log, /Invalid JSON in config/);
        assert.doesNotMatch(log, /dummy/);
        if (failure === 'start') assert.match(log, /redacted/);
        assert.match(read(join(f.dir, 'events')), /start 1\.10\.0[\s\S]*stop 1\.10\.0[\s\S]*start 1\.9\.0/);
      } else {
        assert.equal((await f.update()).updated, true);
        f.verify('1.10.0');
      }
    });
  }
}

for (const mode of ['checkout', 'standalone']) {
  test(mode + ' bundled executable hands off the swap and emits one JSON result', async t => {
    const f = fixture(t, mode === 'standalone');
    f.release();
    const code = [
      "import { cpSync } from 'node:fs';",
      "import { selfUpdate } from './scripts/self-update.js';",
      "const install = stage => cpSync('node_modules', stage + '/node_modules', { recursive: true });",
      "const result = await selfUpdate({root: process.cwd(), target: {dir: process.env.PUI_ROAM_DIR}, install, json:true});",
      "if (result) console.log(JSON.stringify(result));",
    ].join('\n');
    const output = join(f.dir, 'output');
    const fd = openSync(output, 'w');
    const result = spawnSync(bundledNodePath(f.root), ['--input-type=module', '-e', code], {
      cwd: f.root, stdio: ['ignore', fd, 'pipe'], encoding: 'utf8', timeout: 45000, env: { ...process.env, PUI_ROAM_DIR: f.dir },
    });
    assert.equal(result.status, 0, result.stderr);
    closeSync(fd);
    for (let i = 0; i < 200 && (!read(output) || readdirSync(dirname(f.root)).some(n => n.startsWith('.pui-update-'))); i++) {
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.ok(read(output), read(join(f.dir, '.pui-releases/last.log')));
    assert.equal(JSON.parse(read(output)).updated, true, read(output));
    f.verify('1.10.0');
  });
}

test('forced reinstall keeps an offline server stopped and holds the lock during staging', async t => {
  const f = fixture(t);
  rmSync(join(f.dir, 'running'));
  const result = await f.update({ force: true, install(stage) {
    const owner = JSON.parse(read(join(f.dir, '.pui-busy/owner.json')));
    assert.equal(owner.command, 'self-update');
    assert.equal(owner.pid, process.pid);
    const other = f.cli('doctor');
    assert.match(other.stderr, /Instance is busy/);
    install(stage);
  } });
  assert.equal(result.updated, true);
  assert.equal(existsSync(join(f.dir, 'running')), false);
  assert.doesNotMatch(read(join(f.dir, 'events')), /start|stop/);
  assert.deepEqual(readdirSync(join(f.dir, '.pui-releases')).filter(name => !/^release-/.test(name)).sort(), ['active.json', 'last.log']);
});

test('a different unmanaged directory cannot shadow a managed plugin identity', async t => {
  const f = fixture(t);
  f.release();
  const manifest = join(f.dir, 'plugins/other/plugin.json');
  put(manifest, { name: 'probe' });
  await assert.rejects(f.update(), /Unmanaged collision/);
  assert.deepEqual(JSON.parse(read(manifest)), { name: 'probe' });
  f.verify('1.9.0');
});
