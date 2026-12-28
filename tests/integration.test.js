import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { run } from '../scripts/roam.js';

const envKeys = ['HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_CACHE_HOME'];

test('the complete distribution starts, refuses online updates and restores archived plugins', async t => {
  const home = mkdtempSync(join(tmpdir(), 'pui-full-'));
  const previous = Object.fromEntries(envKeys.map(key => [key, process.env[key]]));
  t.after(() => {
    for (const key of envKeys) {
      if (previous[key] === undefined) delete process.env[key];
      else process.env[key] = previous[key];
    }
    rmSync(home, { recursive: true, force: true });
  });
  for (const key of envKeys) process.env[key] = home;
  const dir = join(home, 'instance');
  const installed = () => readdirSync(join(dir, 'plugins')).sort();
  const expected = readdirSync(join(import.meta.dirname, '../plugins')).sort();
  run('setup', dir, undefined, { brand: false });
  assert.deepEqual(installed(), expected);
  try {
    const port = run('start', dir, undefined, { brand: false });
    assert.equal(run('doctor', dir, undefined, { brand: false }), port);
    const res = await fetch('http://127.0.0.1:' + port, { signal: AbortSignal.timeout(10000) });
    assert.equal(res.status, 200);
    await res.body.cancel();
    assert.throws(() => run('update', dir, undefined, { brand: false }), /offline status/);
  } finally {
    run('stop', dir, undefined, { brand: false });
  }
  run('update', dir, undefined, { brand: false });
  run('remove', dir, undefined, { brand: false });
  assert.deepEqual(installed(), []);
  run('rollback', dir, undefined, { brand: false });
  assert.deepEqual(installed(), expected);
  run('setup', dir, undefined, { brand: false });
});
