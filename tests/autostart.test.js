import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { run } from '../scripts/roam.js';
import {
  AUTOSTART_MARKER,
  LAUNCH_AGENT_LABEL,
  autostartPath,
  autostartStatus,
  disableAutostart,
  enableAutostart,
  isOwnedAutostartContent,
} from '../scripts/autostart.js';

function makeTempHome(t) {
  const root = mkdtempSync(join(tmpdir(), 'pui-autostart-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const appDir = join(root, 'app');
  const instanceDir = join(root, 'instance');
  mkdirSync(join(appDir, 'scripts'), { recursive: true });
  mkdirSync(instanceDir, { recursive: true });
  return { root, appDir, instanceDir };
}

for (const platform of ['win32', 'darwin', 'linux']) {
  test(platform + ' named autostart sets only PUI_ROAM_PI and protects edited entries', t => {
    const { root, appDir, instanceDir } = makeTempHome(t);
    const calls = [];
    const autostart = {
      platform, home: root, env: {}, appDir,
      runSystemctl(args) { calls.push(args[0]); return { status: 0 }; },
    };
    assert.throws(() => enableAutostart({ ...autostart, piName: 'bad name' }), /Invalid --pi/);
    assert.throws(() => enableAutostart({ ...autostart, piName: 'ok', instanceDir }), /either/);
    const { path } = run('autostart:enable', { pi: 'work-1' }, undefined, { appDir, autostart });
    const body = readFileSync(path, 'utf8');
    assert.ok(isOwnedAutostartContent(body, platform));
    assert.doesNotMatch(body, /PUI_ROAM_DIR/);
    assert.ok(body.includes({
      win32: 'shell.Environment("Process")("PUI_ROAM_PI") = "work-1"',
      darwin: '<key>PUI_ROAM_PI</key>\n    <string>work-1</string>',
      linux: 'Environment="PUI_ROAM_PI=work-1"',
    }[platform]));
    writeFileSync(path, body.replace('work-1', 'work-2'));
    assert.ok(disableAutostart(autostart).preserved);
    writeFileSync(path, body);
    assert.ok(disableAutostart(autostart).removed);
    assert.equal(existsSync(path), false);
    assert.deepEqual(calls, platform === 'linux' ? ['daemon-reload', 'enable', 'disable', 'daemon-reload'] : []);
  });
}

test('Windows autostart generates hidden VBScript launcher with canonical marker and safely disables', t => {
  const { root, appDir, instanceDir } = makeTempHome(t);
  const env = { APPDATA: join(root, 'AppData', 'Roaming') };
  const nodePath = join(appDir, 'node_modules', 'node', 'bin', 'node.exe');
  const opts = { platform: 'win32', home: root, env, appDir, nodePath, instanceDir };

  const expectedPath = join(env.APPDATA, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'PUI-Roam.vbs');
  assert.equal(autostartPath(opts), expectedPath);
  assert.deepEqual(autostartStatus(opts), {
    enabled: false,
    owned: false,
    path: expectedPath,
    platform: 'win32',
    reason: 'not installed',
  });

  const enabled = enableAutostart(opts);
  assert.equal(enabled.enabled, true);
  assert.equal(enabled.owned, true);
  assert.equal(enabled.path, expectedPath);
  assert.ok(existsSync(expectedPath));

  const content = readFileSync(expectedPath, 'utf8');
  assert.ok(content.includes(AUTOSTART_MARKER));
  assert.ok(content.includes('CreateObject("WScript.Shell")'));
  assert.ok(content.includes('shell.Run cmd, 0, False'));
  assert.ok(content.includes('PUI_ROAM_DIR'));
  assert.ok(content.includes(nodePath));
  assert.ok(content.includes('start'));
  assert.equal(isOwnedAutostartContent(content, 'win32'), true);
  assert.equal(isOwnedAutostartContent(content, 'linux'), false);

  const status = autostartStatus(opts);
  assert.equal(status.enabled, true);
  assert.equal(status.owned, true);
  assert.equal(status.reason, 'managed');

  const disabled = disableAutostart(opts);
  assert.equal(disabled.removed, true);
  assert.equal(disabled.preserved, false);
  assert.equal(existsSync(expectedPath), false);

  const secondDisable = disableAutostart(opts);
  assert.equal(secondDisable.removed, false);
  assert.equal(secondDisable.reason, 'not installed');
});

test('macOS autostart generates LaunchAgent plist with canonical label and marker', t => {
  const { root, appDir, instanceDir } = makeTempHome(t);
  const nodePath = join(appDir, 'node_modules', 'node', 'bin', 'node');
  const opts = { platform: 'darwin', home: root, env: {}, appDir, nodePath, instanceDir };

  const expectedPath = join(root, 'Library', 'LaunchAgents', `${LAUNCH_AGENT_LABEL}.plist`);
  assert.equal(autostartPath(opts), expectedPath);

  enableAutostart(opts);
  const content = readFileSync(expectedPath, 'utf8');
  assert.ok(content.includes(AUTOSTART_MARKER));
  assert.ok(content.includes(`<string>${LAUNCH_AGENT_LABEL}</string>`));
  assert.ok(content.includes('<key>RunAtLoad</key>'));
  assert.ok(content.includes('<key>KeepAlive</key>'));
  assert.ok(content.includes('<false/>'));
  assert.ok(content.includes('<string>start</string>'));

  // Missing label must fail ownership check even if comment marker is present.
  writeFileSync(expectedPath, content.replace(LAUNCH_AGENT_LABEL, 'com.other.app'), 'utf8');
  assert.equal(autostartStatus(opts).owned, false);
  const preserved = disableAutostart(opts);
  assert.equal(preserved.removed, false);
  assert.equal(preserved.preserved, true);
  assert.ok(existsSync(expectedPath));

  // Restore managed content and verify removal.
  writeFileSync(expectedPath, content, 'utf8');
  assert.equal(disableAutostart(opts).removed, true);
  assert.equal(existsSync(expectedPath), false);
});

test('Linux autostart generates systemd user unit with canonical marker and escapes spaces/percent', t => {
  const { root, instanceDir } = makeTempHome(t);
  const appDir = join(root, 'my app%dir');
  mkdirSync(join(appDir, 'scripts'), { recursive: true });
  const nodePath = join(appDir, 'node_modules', 'node', 'bin', 'node');
  const env = { XDG_CONFIG_HOME: join(root, 'xdg-config') };
  const systemctlCalls = [];
  const runSystemctl = args => {
    systemctlCalls.push(args);
    return { status: 0, stdout: '', stderr: '' };
  };
  const opts = { platform: 'linux', home: root, env, appDir, nodePath, instanceDir, runSystemctl };

  const expectedPath = join(env.XDG_CONFIG_HOME, 'systemd', 'user', 'pui-roam.service');
  assert.equal(autostartPath(opts), expectedPath);

  enableAutostart(opts);
  const content = readFileSync(expectedPath, 'utf8');
  assert.ok(content.includes(AUTOSTART_MARKER));
  assert.ok(content.includes('[Unit]'));
  assert.ok(content.includes('[Service]'));
  assert.ok(content.includes('Type=oneshot'));
  assert.ok(content.includes('RemainAfterExit=yes'));
  assert.ok(content.includes('KillMode=process'));
  assert.ok(content.includes(`WorkingDirectory=${appDir.replace(/%/g, '%%')}`));
  assert.equal(content.includes('WorkingDirectory="'), false);
  assert.ok(content.includes('my app%%dir'));
  assert.ok(content.includes('[Install]'));
  assert.ok(content.includes('WantedBy=default.target'));
  assert.deepEqual(systemctlCalls, [
    ['daemon-reload'],
    ['enable', 'pui-roam.service'],
  ]);

  systemctlCalls.length = 0;
  assert.equal(autostartStatus(opts).owned, true);
  assert.equal(disableAutostart(opts).removed, true);
  assert.equal(existsSync(expectedPath), false);
  assert.deepEqual(systemctlCalls, [
    ['disable', 'pui-roam.service'],
    ['daemon-reload'],
  ]);
});

test('Linux enableAutostart rolls back unit file when systemctl fails', t => {
  const { root, appDir, instanceDir } = makeTempHome(t);
  const env = { XDG_CONFIG_HOME: join(root, 'xdg-config') };
  const opts = {
    platform: 'linux',
    home: root,
    env,
    appDir,
    nodePath: join(appDir, 'node_modules', 'node', 'bin', 'node'),
    instanceDir,
    runSystemctl: args => (args[0] === 'enable'
      ? { status: 1, stdout: '', stderr: 'bus unavailable' }
      : { status: 0, stdout: '', stderr: '' }),
  };
  const expectedPath = autostartPath(opts);
  assert.throws(() => enableAutostart(opts), /enable pui-roam\.service.*bus unavailable/);
  assert.equal(existsSync(expectedPath), false);
});

test('marker-preserving user edits invalidate ownership on Windows, macOS, and Linux', t => {
  const { root, appDir, instanceDir } = makeTempHome(t);
  const systemctlCalls = [];
  const runSystemctl = args => {
    systemctlCalls.push(args);
    return { status: 0, stdout: '', stderr: '' };
  };
  const cases = [
    {
      platform: 'win32',
      env: { APPDATA: join(root, 'AppData', 'Roaming') },
      nodePath: join(appDir, 'node_modules', 'node', 'bin', 'node.exe'),
      mutate: text => text.replace('shell.Run cmd, 0, False', 'shell.Run cmd, 1, False'),
    },
    {
      platform: 'darwin',
      env: {},
      nodePath: join(appDir, 'node_modules', 'node', 'bin', 'node'),
      mutate: text => text.replace('<false/>', '<true/>'),
    },
    {
      platform: 'linux',
      env: { XDG_CONFIG_HOME: join(root, 'xdg-config') },
      nodePath: join(appDir, 'node_modules', 'node', 'bin', 'node'),
      runSystemctl,
      mutate: text => text.replace('Description=PUI Roam', 'Description=My Custom PUI Roam'),
    },
  ];

  for (const c of cases) {
    const opts = { platform: c.platform, home: root, env: c.env, appDir, nodePath: c.nodePath, instanceDir, runSystemctl: c.runSystemctl };
    enableAutostart(opts);
    const filePath = autostartPath(opts);
    const original = readFileSync(filePath, 'utf8');
    const edited = c.mutate(original);
    assert.notEqual(edited, original);
    writeFileSync(filePath, edited, 'utf8');

    systemctlCalls.length = 0;
    const status = autostartStatus(opts);
    assert.equal(status.enabled, true, `${c.platform} should remain enabled`);
    assert.equal(status.owned, false, `${c.platform} edited file must not be owned`);
    assert.throws(() => enableAutostart(opts), /unmanaged/);
    const disabled = disableAutostart(opts);
    assert.equal(disabled.removed, false);
    assert.equal(disabled.preserved, true);
    assert.equal(readFileSync(filePath, 'utf8'), edited);
    if (c.platform === 'linux') {
      assert.deepEqual(systemctlCalls, []);
    }
  }
});

test('autostart refuses to overwrite or delete unmanaged user-modified files', t => {
  const { root, appDir, instanceDir } = makeTempHome(t);
  const env = { APPDATA: join(root, 'AppData', 'Roaming') };
  const opts = { platform: 'win32', home: root, env, appDir, instanceDir, nodePath: process.execPath };
  const target = autostartPath(opts);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, "' user custom launcher\r\n", 'utf8');

  assert.deepEqual(autostartStatus(opts), {
    enabled: true,
    owned: false,
    path: target,
    platform: 'win32',
    reason: 'unmanaged or user-modified',
  });
  assert.throws(() => enableAutostart(opts), /unmanaged/);

  const disabled = disableAutostart(opts);
  assert.equal(disabled.removed, false);
  assert.equal(disabled.preserved, true);
  assert.equal(readFileSync(target, 'utf8'), "' user custom launcher\r\n");
});

test('autostart rejects unsupported platforms and control characters', t => {
  const { root, appDir, instanceDir } = makeTempHome(t);
  assert.throws(() => autostartPath({ platform: 'sunos', home: root }), /not supported/);
  assert.throws(
    () => enableAutostart({
      platform: 'linux',
      home: root,
      env: { XDG_CONFIG_HOME: join(root, 'cfg') },
      appDir,
      nodePath: process.execPath,
      instanceDir: join(instanceDir, 'bad\npath'),
    }),
    /Invalid instanceDir/,
  );
});
