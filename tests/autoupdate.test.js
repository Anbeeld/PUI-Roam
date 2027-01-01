import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { autoupdateStatus, disableAutoupdate, enableAutoupdate } from '../scripts/autoupdate.js';
import { formatAutoupdateStatus, parseCliArgs, run } from '../scripts/roam.js';

const read = path => readFileSync(path, 'utf8');
const ok = { status: 0 };
const failed = { status: 1 };

function fixture(t, platform = 'linux') {
  const home = mkdtempSync(join(tmpdir(), 'pui-update-'));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const calls = [];
  return {
    platform, home, env: { XDG_CONFIG_HOME: home, APPDATA: home }, calls,
    appDir: join(home, 'app & data'), piName: 'work',
    runSystemctl(args) { calls.push(args); return ok; },
    runCrontab() { return { ...ok, stdout: '' }; },
  };
}

test('systemd timer and service are managed together', t => {
  const opts = fixture(t);
  const dir = join(opts.home, 'systemd', 'user');
  const timer = join(dir, 'pui-roam-update.timer');
  const service = join(dir, 'pui-roam-update.service');
  assert.match(formatAutoupdateStatus(opts), /^Autoupdate: disabled/);
  enableAutoupdate({ ...opts, intervalHours: 7, repo: 'https://example.org/app', timeoutMs: 9000 });
  assert.deepEqual(opts.calls.slice(-2), [['daemon-reload'], ['enable', '--now', 'pui-roam-update.timer']]);
  assert.match(read(timer), /OnUnitActiveSec=7h/);
  assert.match(read(service), /PUI_ROAM_PI=work/);
  assert.match(read(service), /node_modules.*roam\.js.*self-update.*--repo.*example.org.*--timeout.*9/);
  assert.equal(autoupdateStatus(opts).owned, true);
  const original = read(timer);
  writeFileSync(timer, original + '# edit');
  assert.throws(() => enableAutoupdate(opts), /unmanaged/);
  assert.equal(disableAutoupdate(opts).preserved, true);
  assert.equal(read(timer), original + '# edit');
  writeFileSync(timer, original);
  assert.equal(disableAutoupdate(opts).removed, true);
  assert.deepEqual(opts.calls.slice(-2), [['disable', '--now', 'pui-roam-update.timer'], ['daemon-reload']]);
  assert.ok(!existsSync(timer) && !existsSync(service));
});

test('systemctl failure restores both files or removes new ones', t => {
  const opts = fixture(t);
  const broken = { ...opts, runSystemctl: ([cmd]) => cmd === 'enable' ? failed : ok };
  assert.throws(() => enableAutoupdate(broken), /systemctl/);
  assert.equal(autoupdateStatus(opts).enabled, false);
  const { path } = enableAutoupdate(opts);
  const before = read(path);
  assert.throws(() => enableAutoupdate({ ...broken, intervalHours: 1 }), /systemctl/);
  assert.equal(read(path), before);
  assert.equal(autoupdateStatus(opts).owned, true);
});

test('VPS cron preserves unrelated lines, detects changes and survives user bus recovery', t => {
  const opts = fixture(t);
  const original = '# user\r\n0 0 * * * echo hello  \n# no newline';
  let table = original;
  opts.runSystemctl = () => failed;
  opts.runCrontab = ([arg], input) => {
    if (arg === '-l') return { ...ok, stdout: table };
    assert.equal(arg, '-');
    table = input;
    return ok;
  };
  opts.appDir += "'100%";
  enableAutoupdate(opts);
  assert.ok(table.includes(original));
  assert.match(table, /^# BEGIN PUI-ROAM-AUTOUPDATE \(pui-roam-autoupdate-v1 sha256=[a-f0-9]{64}\)/m);
  assert.match(table, /self-update/);
  const managed = table;
  enableAutoupdate(opts);
  assert.equal(table, managed);
  assert.equal(autoupdateStatus(opts).owned, true);
  table = table.replace('self-update', 'start');
  assert.equal(disableAutoupdate(opts).preserved, true);
  assert.throws(() => enableAutoupdate(opts), /unmanaged/);
  assert.ok(table.includes('start'));
  table = managed;
  opts.runSystemctl = () => ok;
  assert.equal(disableAutoupdate(opts).removed, true);
  assert.equal(table, original);
});

test('cron round-trips non-UTF-8 comments alongside Unicode paths', t => {
  const opts = fixture(t);
  opts.runSystemctl = () => failed;
  opts.appDir += 'ä';
  const original = Buffer.from([35, 32, 255, 10]);
  let table = original;
  opts.runCrontab = ([arg], input) => {
    if (arg === '-l') return { ...ok, stdout: table };
    table = input;
    return ok;
  };
  enableAutoupdate(opts);
  assert.ok(table.includes(opts.appDir));
  assert.ok(table.includes(original));
  assert.equal(disableAutoupdate(opts).removed, true);
  assert.deepEqual(table, original);
});

test('missing schedulers explain both alternatives', t => {
  const opts = { ...fixture(t), runSystemctl: () => failed, runCrontab: () => failed };
  assert.throws(() => enableAutoupdate(opts), /cron.*systemd.*Global -> Settings -> This Pi -> Updates/);
});

test('empty crontab can be initialized and malformed or duplicate markers are preserved', t => {
  const opts = fixture(t);
  opts.runSystemctl = () => failed;
  let table;
  opts.runCrontab = ([arg], input) => {
    if (arg === '-l') return table === undefined ? { ...failed, stderr: 'no crontab for user' } : { ...ok, stdout: table };
    table = input;
    return ok;
  };
  enableAutoupdate({ ...opts, intervalHours: 168 });
  const block = table;
  for (const invalid of [block + block, block.replace('# END', '# INVALID'), block.replace('sha256=', 'hash=')]) {
    table = invalid;
    assert.equal(disableAutoupdate(opts).preserved, true);
    assert.equal(table, invalid);
  }
  table = block;
  disableAutoupdate(opts);
  assert.equal(table, '');
});

test('LaunchAgent uses directory mode and preserves changes', t => {
  const opts = fixture(t, 'darwin');
  const { appDir } = opts;
  const { path } = run('autoupdate:enable', opts.home, undefined, { appDir, autoupdate: opts, intervalHours: 2 });
  assert.equal(path, join(opts.home, 'Library', 'LaunchAgents', 'com.pui.roam.update.plist'));
  const body = read(path);
  assert.match(body, /app &amp; data/);
  assert.match(body, /PUI_ROAM_DIR/);
  assert.match(body, /StartInterval<\/key>\s*<integer>7200/);
  assert.match(body, /RunAtLoad<\/key>\s*<false\/>/);
  assert.match(formatAutoupdateStatus(opts), /^Autoupdate: enabled \(managed\)/);
  writeFileSync(path, 'foreign');
  assert.throws(() => enableAutoupdate(opts), /unmanaged/);
  assert.equal(disableAutoupdate(opts).preserved, true);
  assert.equal(read(path), 'foreign');
  writeFileSync(path, body);
  run('autoupdate:disable', undefined, undefined, { autoupdate: opts });
  assert.ok(!existsSync(path));
});

test('Windows manages hidden launcher and matching scheduled task only', t => {
  const opts = fixture(t, 'win32');
  let action;
  opts.runSchtasks = args => {
    if (args[0] === '/Query') {
      if (!action) return { ...failed, stderr: 'ERROR: The system cannot find the file specified.' };
      const xml = `<Exec><Command>${action.split(' ')[0]}</Command><Arguments>${action.slice(12).replaceAll('"', '&quot;')}</Arguments></Exec>`;
      return { ...ok, stdout: Buffer.from(xml, 'utf16le') };
    }
    opts.calls.push(args);
    action = args[0] === '/Create' ? args[args.indexOf('/TR') + 1] : undefined;
    return ok;
  };
  const { path } = enableAutoupdate(opts);
  assert.equal(path, join(opts.home, 'pui-roam', 'PUI-Roam-AutoUpdate.vbs'));
  assert.ok(opts.calls[0].includes('DAILY'));
  assert.ok(action.includes(path));
  assert.equal(autoupdateStatus(opts).owned, true);
  enableAutoupdate({ ...opts, intervalHours: 4 });
  assert.deepEqual(opts.calls[1].slice(0, 6), ['/Create', '/F', '/SC', 'HOURLY', '/MO', '4']);
  const body = read(path);
  assert.match(body, /node.exe.*roam.js.*self-update/);
  assert.match(body, /shell.Run cmd, 0, False/);
  assert.equal(autoupdateStatus(opts).owned, true);
  writeFileSync(path, body + "' edit");
  assert.throws(() => enableAutoupdate(opts), /unmanaged/);
  assert.equal(disableAutoupdate(opts).preserved, true);
  assert.equal(opts.calls.length, 2);
  writeFileSync(path, body);
  const expected = action;
  action = 'foreign.exe';
  assert.equal(disableAutoupdate(opts).preserved, true);
  action = expected;
  disableAutoupdate(opts);
  assert.deepEqual(opts.calls.at(-1), ['/Delete', '/F', '/TN', 'PUI-Roam-AutoUpdate']);
  assert.ok(!existsSync(path));
});

test('Windows registration failure rolls back a new launcher', t => {
  const opts = fixture(t, 'win32');
  opts.runSchtasks = ([cmd]) => cmd === '/Query' ? { ...failed, stderr: 'cannot find the file specified' } : failed;
  assert.throws(() => enableAutoupdate(opts), /schtasks.exe \/Create/);
  assert.equal(autoupdateStatus(opts).enabled, false);
});

test('strict scheduled update CLI', () => {
  const cmd = 'autoupdate:enable';
  assert.equal(parseCliArgs([cmd]).options.intervalHours, 24);
  assert.deepEqual(parseCliArgs([cmd, '--interval=168', '--repo', 'https://example.org/app', '--timeout=3', '--pi', 'work', '--app-dir', 'app']).options,
    { intervalHours: 168, repo: 'https://example.org/app', timeoutMs: 3000, pi: 'work', appDir: 'app' });
  assert.deepEqual(parseCliArgs(['autoupdate:disable']).options, {});
  for (const arg of ['--interval', '--interval=0', '--interval=169', '--interval=1.1', '--interval=1e1', '--repo=-bad', '--auto', '--ref=x', '--dir=x', '--unknown']) {
    assert.throws(() => parseCliArgs([cmd, arg]));
  }
  for (const other of ['autoupdate:disable', 'self-update', 'setup']) assert.throws(() => parseCliArgs([other, '--interval=1']));
  assert.throws(() => parseCliArgs(['autoupdate:disable', '--pi=x']));
  assert.match(formatAutoupdateStatus({ platform: 'other' }), /^Autoupdate: unsupported/);
});
