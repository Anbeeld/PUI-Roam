import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { bundledNodePath, validateRepo } from './standalone.js';
import { validatePiName } from './target.js';

export const AUTOUPDATE_MARKER = 'pui-roam-autoupdate-v1';
const label = 'com.pui.roam.update';
const task = 'PUI-Roam-AutoUpdate';
const timer = 'pui-roam-update.timer';
const begin = '# BEGIN PUI-ROAM-AUTOUPDATE';
const end = '# END PUI-ROAM-AUTOUPDATE';
const xmlHeader = '<?xml version="1.0" encoding="UTF-8"?>\n';
const unavailable = 'OS scheduling is unavailable. Install cron or systemd with a user bus, or enable in-server automatic updates from Global -> Settings -> This Pi -> Updates.';

export function validateInterval(value) {
  if (!/^\d+$/.test(String(value)) || Number(value) < 1 || Number(value) > 168) {
    throw Error('Invalid --interval: expected an integer from 1 to 168 hours');
  }
  return Number(value);
}

function marked(kind, body, encoding = 'utf8') {
  const digest = createHash('sha256').update(body, encoding).digest('hex');
  const signature = `(${AUTOUPDATE_MARKER} sha256=${digest})`;
  const marker = `PUI Roam managed autoupdate ${signature}`;
  if (kind === 'cron') return `${begin} ${signature}\n${body}${end}\n`;
  if (kind === 'darwin') return `${xmlHeader}<!-- ${marker} -->\n${body}`;
  if (kind === 'win32') return `' ${marker}\r\n${body}`;
  return `# ${marker}\n${body}`;
}

function owned(platform, content) {
  const lines = content.split('\n');
  const body = lines.slice(platform === 'darwin' ? 2 : 1).join('\n');
  return body && !body.includes(AUTOUPDATE_MARKER) && marked(platform, body) === content &&
    (platform !== 'darwin' || body.includes(`<string>${label}</string>`));
}

function command(opts, platform) {
  const app = resolve(opts.appDir ?? join(import.meta.dirname, '..'));
  const named = opts.piName !== undefined;
  if (named && opts.instanceDir !== undefined) throw Error('Specify either piName or instanceDir');
  const key = named ? 'PUI_ROAM_PI' : 'PUI_ROAM_DIR';
  const value = named ? validatePiName(opts.piName) : opts.instanceDir;
  if (!named && (!value || !isAbsolute(value))) throw Error('Autoupdate instanceDir must be absolute');
  const args = [bundledNodePath(app, platform), join(app, 'scripts', 'roam.js'), 'self-update'];
  if (opts.repo !== undefined) args.push('--repo', validateRepo(opts.repo));
  if (opts.timeoutMs !== undefined) {
    if (!Number.isFinite(opts.timeoutMs) || opts.timeoutMs <= 0) throw Error('Invalid --timeout');
    args.push('--timeout', String(opts.timeoutMs / 1000));
  }
  if ([value, ...args].some(s => /[\x00-\x1f]/.test(s) || s.includes(AUTOUPDATE_MARKER))) {
    throw Error('Invalid autoupdate argument');
  }
  return { app, key, value, args, hours: validateInterval(opts.intervalHours ?? 24) };
}

const xml = s => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const unitArg = s => '"' + s.replace(/["\\]/g, '\\$&').replaceAll('%', '%%') + '"';
const shellArg = s => "'" + s.replaceAll("'", "'\\''") + "'";

function render(kind, { app, key, value, args, hours }) {
  if (kind === 'darwin') {
    return [marked(kind, `<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
${args.map(arg => `    <string>${xml(arg)}</string>`).join('\n')}
  </array>
  <key>WorkingDirectory</key><string>${xml(app)}</string>
  <key>EnvironmentVariables</key>
  <dict><key>${key}</key><string>${xml(value)}</string></dict>
  <key>StartInterval</key><integer>${hours * 3600}</integer>
  <key>RunAtLoad</key><false/>
</dict>
</plist>
`)];
  }
  if (kind === 'win32') {
    if (args.some(arg => /["%]/.test(arg))) throw Error('Unsafe quote or environment expansion in scheduled command');
    const cmd = args.map(arg => `""${arg.replace(/\\+$/, '$&$&')}""`).join(' ');
    // HOURLY modifiers stop at 23. Gate longer non-day intervals in the launcher.
    const guard = hours > 24 && hours % 24
      ? [`If DateDiff("h", #1/1/1970#, Now) Mod ${hours} <> 0 Then WScript.Quit`] : [];
    return [marked(kind, [
      'Option Explicit', ...guard, 'Dim shell, cmd', 'Set shell = CreateObject("WScript.Shell")',
      `shell.CurrentDirectory = "${app}"`,
      `shell.Environment("Process")("${key}") = "${value.replaceAll('"', '""')}"`,
      `cmd = "${cmd}"`, 'shell.Run cmd, 0, False', '',
    ].join('\r\n'))];
  }
  if (kind === 'cron') {
    // Epoch hours avoid resetting non-divisors of 24 at midnight.
    const line = `0 * * * * [ $(( $(date +%s) / 3600 % ${hours} )) -eq 0 ] && cd ${shellArg(app)} && ${key}=${shellArg(value)} ${args.map(shellArg).join(' ')}`;
    return marked(kind, line.replaceAll('%', '\\%') + '\n');
  }
  return [
    marked(kind, `[Unit]
Description=PUI Roam self-update

[Service]
Type=oneshot
KillMode=process
WorkingDirectory=${app.replaceAll('%', '%%')}
Environment=${unitArg(key + '=' + value)}
ExecStart=:${args.map(unitArg).join(' ')}
`),
    marked(kind, `[Unit]
Description=Schedule PUI Roam self-update

[Timer]
OnActiveSec=${hours}h
OnUnitActiveSec=${hours}h

[Install]
WantedBy=timers.target
`),
  ];
}

function invoke(name, args, input) {
  return spawnSync(name, args, { input, windowsHide: true, timeout: 15000 });
}

function check(result, action) {
  if (result?.status !== 0) throw Error('Failed to run ' + action);
}

function inspectCron(run) {
  const result = run(['-l']);
  if (result?.status !== 0 && !(result?.status === 1 && /no crontab for/i.test(result.stderr))) return null;
  const raw = result.status === 0 ? result.stdout : '';
  // Preserve non-UTF-8 user entries byte for byte, including their line endings.
  const binary = Buffer.isBuffer(raw);
  const table = binary ? raw.toString('latin1') : raw;
  const lines = table.split('\n');
  const markers = lines.flatMap((line, i) =>
    /(?:BEGIN|END)\s+PUI-ROAM-AUTOUPDATE|pui-roam-autoupdate-v1/i.test(line) ? [i] : []);
  const [first, last] = markers;
  const block = lines.slice(first, last + 1).join('\n') + '\n';
  const valid = markers.length === 2 && last === first + 2 && last < lines.length - 1 &&
    block === marked('cron', lines[first + 1] + '\n', binary ? 'latin1' : 'utf8');
  return {
    kind: 'cron', path: 'user crontab', enabled: markers.length > 0, owned: valid,
    install(content) {
      const entry = binary ? Buffer.from(content).toString('latin1') : content;
      const next = valid ? table.replace(block, () => entry) : entry + table;
      check(run(['-'], binary ? Buffer.from(next, 'latin1') : next), 'crontab -');
    },
  };
}

function windowsTask(path, run) {
  const action = `wscript.exe "${path}"`;
  const query = run(['/Query', '/TN', task, '/XML']);
  const exists = query?.status === 0;
  if (!exists && !/cannot find the file specified/i.test(query?.stderr)) {
    // A localized error could also mean access denied. Confirm absence before /Create /F.
    const list = run(['/Query', '/FO', 'CSV', '/NH']);
    check(list, 'schtasks.exe /Query');
    if (String(list.stdout).toLowerCase().includes(`"\\${task.toLowerCase()}"`)) throw Error('Cannot verify existing scheduled task');
  }
  const raw = query?.stdout ?? '';
  const output = Buffer.isBuffer(raw) ? raw.toString(raw.includes(0) ? 'utf16le' : 'utf8') : raw;
  const matches = (
    /<Command>wscript\.exe<\/Command>/i.test(output) &&
    output.replaceAll('&quot;', '"').includes(`<Arguments>"${xml(path)}"</Arguments>`) &&
    (output.match(/<Exec>/g) ?? []).length === 1
  );
  return {
    exists, matches,
    register(hours) {
      const schedule = hours % 24 === 0 ? ['/SC', 'DAILY', '/MO', String(hours / 24)]
        : ['/SC', 'HOURLY', '/MO', String(hours > 23 ? 1 : hours)];
      check(run(['/Create', '/F', ...schedule, '/TN', task, '/TR', action]), 'schtasks.exe /Create');
    },
    remove() {
      if (exists) check(run(['/Delete', '/F', '/TN', task]), 'schtasks.exe /Delete');
    },
  };
}

function inspect(opts) {
  const { platform = process.platform, home = homedir(), env = process.env } = opts;
  let paths, systemctl, scheduled;
  if (platform === 'linux') {
    const dir = join(env.XDG_CONFIG_HOME || join(home, '.config'), 'systemd', 'user');
    paths = [join(dir, 'pui-roam-update.service'), join(dir, timer)];
    const run = opts.runSystemctl ?? (args => invoke('systemctl', ['--user', ...args]));
    const available = run(['show', '--property=Version'])?.status === 0;
    const cron = inspectCron(opts.runCrontab ?? ((args, input) => invoke('crontab', args, input)));
    if (!paths.some(path => lstatSync(path, { throwIfNoEntry: false }))) {
      if (cron?.enabled) return cron;
      if (!available) {
        if (!cron) throw Error(unavailable);
        return cron;
      }
    }
    if (!available) throw Error('Existing update units require systemctl --user. Restore the user bus to manage them.');
    if (cron?.enabled) throw Error('Both crontab and systemd update entries exist. Preserving both.');
    systemctl = (...args) => check(run(args), 'systemctl --user ' + args.join(' '));
  } else if (platform === 'darwin') {
    paths = [join(home, 'Library', 'LaunchAgents', label + '.plist')];
  } else if (platform === 'win32') {
    paths = [join(env.APPDATA || join(home, 'AppData', 'Roaming'), 'pui-roam', task + '.vbs')];
    scheduled = windowsTask(paths[0], opts.runSchtasks ?? (args => invoke('schtasks.exe', args)));
  } else {
    throw Error('Autoupdate is not supported on platform: ' + platform);
  }
  const files = paths.map(path => {
    const info = lstatSync(path, { throwIfNoEntry: false });
    const content = info?.isFile() && info.nlink === 1 ? readFileSync(path, 'utf8') : null;
    return { path, exists: !!info, content };
  });
  const present = files.some(file => file.exists) || !!scheduled?.exists;
  const managed = files.every(file => file.content && owned(platform, file.content)) &&
    (!scheduled?.exists || scheduled.matches);
  const enabled = scheduled && managed ? scheduled.exists : present;
  return { kind: platform, path: paths.at(-1), files, systemctl, scheduled, enabled, owned: managed };
}

function status(state) {
  const { enabled, owned, path, kind } = state;
  return { enabled, owned, path, platform: kind === 'cron' ? 'linux' : kind,
    reason: !enabled ? 'not installed' : owned ? 'managed' : 'unmanaged or user-modified' };
}

export function autoupdateStatus(opts = {}) {
  return status(inspect(opts));
}

function changeFiles(state, contents) {
  const { files, systemctl } = state;
  const changed = [];
  try {
    if (!contents) {
      systemctl?.('disable', '--now', timer);
      state.scheduled?.remove();
    }
    for (const [index, file] of files.entries()) {
      if (contents) {
        mkdirSync(dirname(file.path), { recursive: true });
        writeFileSync(file.path, contents[index], { flag: file.exists ? 'w' : 'wx', mode: 0o600 });
      } else {
        rmSync(file.path);
      }
      changed.push(file);
    }
    systemctl?.('daemon-reload');
    if (contents) {
      systemctl?.('enable', '--now', timer);
      if (systemctl && state.enabled) systemctl('restart', timer);
      state.scheduled?.register(state.hours);
    }
  } catch (error) {
    for (const file of changed) {
      if (file.exists) writeFileSync(file.path, file.content, { mode: 0o600 });
      else rmSync(file.path);
    }
    if (changed.length && systemctl) {
      systemctl('daemon-reload');
      if (!contents) systemctl('enable', '--now', timer);
    }
    throw error;
  }
}

export function enableAutoupdate(opts = {}) {
  const config = command(opts, opts.platform ?? process.platform);
  const state = inspect(opts);
  if (state.enabled && !state.owned) throw Error('Refusing to overwrite unmanaged autoupdate entry: ' + state.path);
  const contents = render(state.kind, config);
  if (state.kind === 'cron') state.install(contents);
  else changeFiles({ ...state, hours: config.hours }, contents);
  return status({ ...state, enabled: true, owned: true });
}

export function disableAutoupdate(opts = {}) {
  const state = inspect(opts);
  const result = status(state);
  if (!state.owned) return { ...result, removed: false, preserved: state.enabled };
  if (state.kind === 'cron') state.install('');
  else changeFiles(state);
  return { ...result, enabled: false, removed: true, preserved: false, reason: 'removed' };
}
