import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  STANDALONE_MARKER,
  STANDALONE_OWNER,
  bundledNodePath,
  defaultStandaloneDir,
  installStandalone,
  isOwnedStandaloneDir,
  uninstallStandalone,
} from '../scripts/standalone.js';

function makeFixtureRepo(t) {
  const root = mkdtempSync(join(tmpdir(), 'pui-standalone-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const source = join(root, 'checkout');
  mkdirSync(join(source, 'assets', 'icons'), { recursive: true });
  mkdirSync(join(source, 'scripts'), { recursive: true });
  mkdirSync(join(source, 'plugins', 'probe', 'test'), { recursive: true });
  mkdirSync(join(source, 'tests'), { recursive: true });
  mkdirSync(join(source, '.git'), { recursive: true });
  mkdirSync(join(source, 'node_modules', 'node', 'bin'), { recursive: true });

  writeFileSync(join(source, 'package.json'), JSON.stringify({
    name: 'pui-roam',
    version: '1.0.0',
    dependencies: { node: '26.15.1' },
  }));
  writeFileSync(join(source, 'package-lock.json'), '{"lockfileVersion":3}\n');
  writeFileSync(join(source, 'assets', 'icons', 'favicon.svg'), '<svg/>\n');
  writeFileSync(join(source, 'scripts', 'roam.js'), '// roam entry\n');
  writeFileSync(join(source, 'plugins', 'probe', 'plugin.json'), '{"name":"pui.probe"}\n');
  writeFileSync(join(source, 'plugins', 'probe', 'test', 'probe.test.js'), '// skip me\n');
  writeFileSync(join(source, 'tests', 'root.test.js'), '// skip me\n');
  writeFileSync(join(source, '.git', 'HEAD'), 'ref: refs/heads/main\n');
  writeFileSync(join(source, 'node_modules', 'node', 'bin', 'node.exe'), 'fake-win-node');
  writeFileSync(join(source, 'node_modules', 'node', 'bin', 'node'), 'fake-posix-node');

  return { root, source };
}

test('defaultStandaloneDir follows platform defaults', () => {
  const home = join(tmpdir(), 'fake-home');
  assert.equal(
    defaultStandaloneDir({ platform: 'win32', env: { LOCALAPPDATA: join(home, 'Local') }, home }),
    join(home, 'Local', 'pui-roam', 'app'),
  );
  assert.equal(
    defaultStandaloneDir({ platform: 'darwin', env: {}, home }),
    join(home, '.local', 'share', 'pui-roam', 'app'),
  );
  assert.equal(
    defaultStandaloneDir({ platform: 'linux', env: { XDG_DATA_HOME: join(home, 'xdg') }, home }),
    join(home, 'xdg', 'pui-roam', 'app'),
  );
  assert.equal(bundledNodePath(home, 'win32'), join(home, 'node_modules', 'node', 'bin', 'node.exe'));
  assert.equal(bundledNodePath(home, 'linux'), join(home, 'node_modules', 'node', 'bin', 'node'));
});

test('installStandalone copies runtime without .git/tests, writes marker and Windows shim, and uninstalls safely', t => {
  const { root, source } = makeFixtureRepo(t);
  const target = join(root, 'standalone-win');

  const result = installStandalone(source, target, { platform: 'win32' });
  assert.equal(result.targetDir, target);
  assert.equal(result.shimPath, join(target, 'pui-roam.cmd'));
  assert.equal(result.markerPath, join(target, STANDALONE_MARKER));
  assert.equal(isOwnedStandaloneDir(target), true);

  // Copied runtime files exist; .git and tests are excluded.
  assert.ok(existsSync(join(target, 'package.json')));
  assert.ok(existsSync(join(target, 'package-lock.json')));
  assert.ok(existsSync(join(target, 'assets', 'icons', 'favicon.svg')));
  assert.ok(existsSync(join(target, 'scripts', 'roam.js')));
  assert.ok(existsSync(join(target, 'plugins', 'probe', 'plugin.json')));
  assert.ok(existsSync(join(target, 'node_modules', 'node', 'bin', 'node.exe')));
  assert.equal(existsSync(join(target, '.git')), false);
  assert.equal(existsSync(join(target, 'tests')), false);
  assert.equal(existsSync(join(target, 'plugins', 'probe', 'test')), false);

  // Marker content.
  const marker = JSON.parse(readFileSync(result.markerPath, 'utf8'));
  assert.equal(marker.owner, STANDALONE_OWNER);
  assert.equal(marker.schemaVersion, 1);
  assert.equal(marker.version, '1.0.0');
  assert.equal(marker.nodeVersion, '26.15.1');

  // Windows shim references bundled node and scripts/roam.js relative to %~dp0.
  const shim = readFileSync(result.shimPath, 'utf8');
  assert.ok(shim.includes('%~dp0'));
  assert.ok(shim.includes('node_modules\\node\\bin\\node.exe'));
  assert.ok(shim.includes('scripts\\roam.js'));

  // Reinstall over owned target succeeds cleanly.
  writeFileSync(join(source, 'scripts', 'extra.js'), '// updated\n');
  installStandalone(source, target, { platform: 'win32' });
  assert.ok(existsSync(join(target, 'scripts', 'extra.js')));

  // Source checkout can be removed without breaking standalone copy.
  rmSync(source, { recursive: true, force: true });
  assert.ok(existsSync(join(target, 'scripts', 'roam.js')));
  assert.ok(existsSync(result.shimPath));

  // Uninstall removes owned standalone dir.
  const removed = uninstallStandalone(target);
  assert.equal(removed.removed, true);
  assert.equal(existsSync(target), false);
  assert.deepEqual(uninstallStandalone(target), {
    removed: false,
    reason: 'missing',
    targetDir: target,
  });
});

test('installStandalone generates POSIX shim pointing to bundled Node', t => {
  const { root, source } = makeFixtureRepo(t);
  const target = join(root, 'standalone-posix');
  const result = installStandalone(source, target, { platform: 'linux' });
  assert.equal(result.shimPath, join(target, 'pui-roam'));
  const shim = readFileSync(result.shimPath, 'utf8');
  assert.ok(shim.startsWith('#!/bin/sh\n'));
  assert.ok(shim.includes('node_modules/node/bin/node'));
  assert.ok(shim.includes('scripts/roam.js'));
  assert.ok(statSync(result.shimPath).isFile());
});

test('standalone refuses unmanaged directories and overlapping paths', t => {
  const { root, source } = makeFixtureRepo(t);
  const foreign = join(root, 'foreign');
  mkdirSync(foreign);
  writeFileSync(join(foreign, 'keep.txt'), 'do not delete');

  assert.equal(isOwnedStandaloneDir(foreign), false);
  assert.throws(() => installStandalone(source, foreign), /unmanaged/);
  assert.throws(() => uninstallStandalone(foreign), /unmanaged/);
  assert.equal(readFileSync(join(foreign, 'keep.txt'), 'utf8'), 'do not delete');

  assert.throws(() => installStandalone(source, source), /overlap/);
  assert.throws(() => installStandalone(source, join(source, 'nested')), /overlap/);
});
