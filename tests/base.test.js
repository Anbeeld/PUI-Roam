import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { prepare, run } from '../scripts/roam.js';

const envKeys = ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'];

function fixture(t) {
  const home = mkdtempSync(join(tmpdir(), 'pui-roam-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const source = join(home, 'source');
  const dir = join(home, 'instance');
  mkdirSync(join(source, 'probe'), { recursive: true });
  writeFileSync(join(source, 'probe/plugin.json'), JSON.stringify({
    name: 'pui.probe', title: 'Probe', description: 'Test plugin', version: '0.1.0',
  }));
  writeFileSync(join(source, 'probe/worker.ts'), 'export default function probe() {}');
  return { home, source, dir };
}

test('setup refuses foreign profiles and preserves modified plugins', t => {
  const { home, source, dir } = fixture(t);
  assert.throws(() => prepare(home, source, true), /dedicated/);
  assert.deepEqual(prepare(dir, source, true), ['pui.probe']);
  const worker = join(dir, 'plugins/probe/worker.ts');
  writeFileSync(worker, 'local');
  assert.throws(() => prepare(dir, source, true), /drift/);
  assert.equal(readFileSync(worker, 'utf8'), 'local');
});

test('isolated Roam loads Coding and a local plugin, answers HTTP and stops', async t => {
  const { home, source, dir } = fixture(t);
  const previous = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  t.after(() => {
    for (const key of envKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
  });
  for (const key of envKeys) process.env[key] = home;
  run('setup', dir, source, { brand: false });
  try {
    const port = run('start', dir, source, { brand: false });
    assert.equal(run('doctor', dir, source, { brand: false }), port);
    const res = await fetch('http://127.0.0.1:' + port, { signal: AbortSignal.timeout(10000) });
    assert.equal(res.status, 200);
    await res.body.cancel();
  } finally {
    run('stop', dir, source, { brand: false });
  }
});
