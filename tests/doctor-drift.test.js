import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('doctor fails without repairing a drifted permissions patch or reporting ready', t => {
  const root = mkdtempSync(join(tmpdir(), 'pui-doctor-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repo = join(import.meta.dirname, '..');
  const roam = 'node_modules/@earendil-works/pi-roam';
  for (const rel of ['package.json', 'scripts', 'assets/icons', 'node_modules/pi-web-access/package.json',
    'node_modules/@playwright/mcp/package.json', ...['package.json', 'dist', 'src', 'plugins'].map(file => join(roam, file))]) {
    cpSync(join(repo, rel), join(root, rel), { recursive: true });
  }
  mkdirSync(join(root, 'plugins/probe'), { recursive: true });
  writeFileSync(join(root, 'plugins/probe/plugin.json'), JSON.stringify({ name: 'pui.probe' }));
  const version = JSON.parse(readFileSync(join(root, roam, 'package.json'), 'utf8')).version;
  writeFileSync(join(root, roam, 'dist/pi-roam.js'), `
    const names = ['pi.coding', 'pi.subagents', 'pi.terminals', 'pi.providers', 'pi.prompt', 'pi.context',
      'pi.agent-to-agent', 'pui.probe'];
    if (process.argv[2] === 'status' && process.env.FIXTURE_COMMAND === 'setup') {
      console.log('not running');
      process.exitCode = 1;
    } else if (process.argv[2] === 'status') console.log('port 9999\\nversion ' + ${JSON.stringify(version)});
    else if (process.argv[2] === 'plugin') console.log(JSON.stringify({
      plugins: names.map(name => ({ name, state: 'loaded' }))
    }));
    else process.exitCode = 1;
  `);
  const invoke = command => spawnSync(process.execPath, [join(root, 'scripts/roam.js'), command], {
    env: { ...process.env, HOME: root, USERPROFILE: root, PUI_ROAM_DIR: join(root, 'instance'), FIXTURE_COMMAND: command },
    windowsHide: true, encoding: 'utf8',
  });
  const setup = invoke('setup');
  assert.equal(setup.status, 0, setup.stderr);
  const healthy = invoke('doctor');
  assert.equal(healthy.status, 0, healthy.stderr);
  assert.match(healthy.stdout, /PUI Roam ready/);

  const file = join(root, roam, 'dist/main.js');
  const original = readFileSync(file, 'utf8');
  const damaged = original.replace('this.puiAppStep(', 'this.missingStep(');
  assert.ok(damaged !== original);
  writeFileSync(file, damaged);
  const broken = invoke('doctor');
  assert.equal(broken.status, 1);
  assert.match(broken.stderr, /Branding drift: dist[\\/]main\.js/);
  assert.doesNotMatch(broken.stdout, /PUI Roam ready/);
  assert.ok(readFileSync(file, 'utf8') === damaged);
});
