import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, resolve } from 'node:path';
import { validatePiName } from './target.js';
import { bundledNodePath } from './standalone.js';

export const AUTOSTART_MARKER = 'pui-roam-autostart-v1';
export const LAUNCH_AGENT_LABEL = 'com.pui.roam';
export const SYSTEMD_UNIT_NAME = 'pui-roam.service';

const VBS_MARKER_RE = /^' PUI Roam managed autostart \(pui-roam-autostart-v1 sha256=([a-f0-9]{64})\)$/;
const PLIST_MARKER_RE = /^<!-- PUI Roam managed autostart \(pui-roam-autostart-v1 sha256=([a-f0-9]{64})\) -->$/;
const SYSTEMD_MARKER_RE = /^# PUI Roam managed autostart \(pui-roam-autostart-v1 sha256=([a-f0-9]{64})\)$/;

const stat = path => lstatSync(path, { throwIfNoEntry: false });

function sha256(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

function eolFor(platform) {
  return platform === 'win32' ? '\r\n' : '\n';
}

function markerRegexFor(platform) {
  if (platform === 'win32') return VBS_MARKER_RE;
  if (platform === 'darwin') return PLIST_MARKER_RE;
  if (platform === 'linux') return SYSTEMD_MARKER_RE;
  return null;
}

function formatMarkerLine(platform, digest) {
  if (platform === 'win32') return `' PUI Roam managed autostart (${AUTOSTART_MARKER} sha256=${digest})`;
  if (platform === 'darwin') return `<!-- PUI Roam managed autostart (${AUTOSTART_MARKER} sha256=${digest}) -->`;
  if (platform === 'linux') return `# PUI Roam managed autostart (${AUTOSTART_MARKER} sha256=${digest})`;
  throw Error(`Autostart is not supported on platform: ${platform}`);
}

function buildWithIntegrityMarker(lines, markerIndex, platform) {
  const eol = eolFor(platform);
  const body = lines.filter((_, i) => i !== markerIndex).join(eol);
  const digest = sha256(body);
  const next = [...lines];
  next[markerIndex] = formatMarkerLine(platform, digest);
  return next.join(eol);
}

function assertCleanValue(value, label) {
  if (typeof value !== 'string' || value.length === 0 || /[\r\n\0]/.test(value)) {
    throw Error(`Invalid ${label} for autostart entry`);
  }
}

function escapeVbs(value) {
  assertCleanValue(value, 'value');
  return value.replace(/"/g, '""');
}

function escapeXml(value) {
  assertCleanValue(value, 'value');
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeSystemdPath(value) {
  assertCleanValue(value, 'value');
  return value.replace(/%/g, '%%');
}

function escapeSystemdArg(value) {
  assertCleanValue(value, 'value');
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%')}"`;
}

function defaultRunSystemctl(args) {
  return spawnSync('systemctl', ['--user', ...args], {
    windowsHide: true, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'],
  });
}

function invokeSystemctl(runSystemctl, args, context) {
  const result = runSystemctl(args);
  if (!result || result.status !== 0) {
    const detail = String(result?.stderr ?? result?.stdout ?? result?.error?.message ?? '').trim();
    throw Error(`Failed to ${context} (systemctl --user ${args.join(' ')})${detail ? ': ' + detail : ''}`);
  }
}

export function autostartPath({
  platform = process.platform,
  env = process.env,
  home = homedir(),
  targetPath,
} = {}) {
  if (targetPath) {
    if (!isAbsolute(targetPath)) throw Error('Autostart targetPath must be absolute');
    return resolve(targetPath);
  }
  if (platform === 'win32') {
    const appData = env.APPDATA || join(home, 'AppData', 'Roaming');
    return join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'PUI-Roam.vbs');
  }
  if (platform === 'darwin') {
    return join(home, 'Library', 'LaunchAgents', `${LAUNCH_AGENT_LABEL}.plist`);
  }
  if (platform === 'linux') {
    const xdgConfig = env.XDG_CONFIG_HOME || join(home, '.config');
    return join(xdgConfig, 'systemd', 'user', SYSTEMD_UNIT_NAME);
  }
  throw Error(`Autostart is not supported on platform: ${platform}`);
}

export function renderAutostart({ platform = process.platform, appDir, nodePath, entryPath, instanceDir, piName }) {
  assertCleanValue(appDir, 'appDir');
  assertCleanValue(nodePath, 'nodePath');
  assertCleanValue(entryPath, 'entryPath');
  if (piName !== undefined && instanceDir !== undefined) throw Error('Specify either piName or instanceDir');
  const key = piName === undefined ? 'PUI_ROAM_DIR' : 'PUI_ROAM_PI';
  const value = piName === undefined ? instanceDir : validatePiName(piName);
  assertCleanValue(value, 'instanceDir');
  if (!isAbsolute(appDir) || !isAbsolute(nodePath) || !isAbsolute(entryPath) || (piName === undefined && !isAbsolute(instanceDir))) {
    throw Error('Autostart paths must be absolute');
  }

  if (platform === 'win32') {
    const vbsNode = escapeVbs(nodePath);
    const vbsEntry = escapeVbs(entryPath);
    const vbsApp = escapeVbs(appDir);
    const vbsInstance = escapeVbs(value);
    const lines = [
      '',
      'Option Explicit',
      'Dim shell, cmd',
      'Set shell = CreateObject("WScript.Shell")',
      `shell.CurrentDirectory = "${vbsApp}"`,
      `shell.Environment("Process")("${key}") = "${vbsInstance}"`,
      `cmd = """${vbsNode}"" ""${vbsEntry}"" start"`,
      'shell.Run cmd, 0, False',
      '',
    ];
    return buildWithIntegrityMarker(lines, 0, platform);
  }

  if (platform === 'darwin') {
    const lines = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '',
      '<plist version="1.0">',
      '<dict>',
      '  <key>Label</key>',
      `  <string>${LAUNCH_AGENT_LABEL}</string>`,
      '  <key>ProgramArguments</key>',
      '  <array>',
      `    <string>${escapeXml(nodePath)}</string>`,
      `    <string>${escapeXml(entryPath)}</string>`,
      '    <string>start</string>',
      '  </array>',
      '  <key>WorkingDirectory</key>',
      `  <string>${escapeXml(appDir)}</string>`,
      '  <key>EnvironmentVariables</key>',
      '  <dict>',
      `    <key>${key}</key>`,
      `    <string>${escapeXml(value)}</string>`,
      '  </dict>',
      '  <key>RunAtLoad</key>',
      '  <true/>',
      '  <key>KeepAlive</key>',
      '  <false/>',
      '</dict>',
      '</plist>',
      '',
    ];
    return buildWithIntegrityMarker(lines, 2, platform);
  }

  if (platform === 'linux') {
    const lines = [
      '',
      '[Unit]',
      'Description=PUI Roam',
      'After=network.target',
      '',
      '[Service]',
      'Type=oneshot',
      'RemainAfterExit=yes',
      'KillMode=process',
      `WorkingDirectory=${escapeSystemdPath(appDir)}`,
      `Environment=${escapeSystemdArg(`${key}=${value}`)}`,
      `ExecStart=${escapeSystemdArg(nodePath)} ${escapeSystemdArg(entryPath)} start`,
      '',
      '[Install]',
      'WantedBy=default.target',
      '',
    ];
    return buildWithIntegrityMarker(lines, 0, platform);
  }

  throw Error(`Autostart is not supported on platform: ${platform}`);
}

/**
 * Verifies that `content` has exactly one canonical integrity marker line
 * whose SHA-256 digest matches the rest of the file verbatim.
 */
export function isOwnedAutostartContent(content, platform = process.platform) {
  if (typeof content !== 'string') return false;
  const re = markerRegexFor(platform);
  if (!re) return false;
  const eol = eolFor(platform);
  const lines = content.split(eol);
  const matches = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = re.exec(lines[i]);
    if (match) matches.push({ index: i, digest: match[1] });
  }
  if (matches.length !== 1) return false;
  if (platform === 'darwin' && !content.includes(`<string>${LAUNCH_AGENT_LABEL}</string>`)) {
    return false;
  }
  const { index, digest } = matches[0];
  const body = lines.filter((_, i) => i !== index).join(eol);
  return sha256(body) === digest;
}

/**
 * Read-only inspection of OS login autostart configuration.
 */
export function autostartStatus(opts = {}) {
  const platform = opts.platform ?? process.platform;
  const filePath = autostartPath(opts);
  const info = stat(filePath);
  if (!info) {
    return { enabled: false, owned: false, path: filePath, platform, reason: 'not installed' };
  }
  if (!info.isFile()) {
    return { enabled: true, owned: false, path: filePath, platform, reason: 'not a regular file' };
  }
  const content = readFileSync(filePath, 'utf8');
  if (!isOwnedAutostartContent(content, platform)) {
    return { enabled: true, owned: false, path: filePath, platform, reason: 'unmanaged or user-modified' };
  }
  return { enabled: true, owned: true, path: filePath, platform, reason: 'managed' };
}

/**
 * Enables opt-in OS login autostart, refusing to overwrite an unmanaged or
 * user-modified file. On Linux, reloads and enables the systemd user unit.
 */
export function enableAutostart(opts = {}) {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const home = opts.home ?? homedir();
  const appDir = resolve(opts.appDir ?? resolve(import.meta.dirname, '..'));
  const bundled = bundledNodePath(appDir, platform);
  const nodePath = opts.nodePath ?? (stat(bundled)?.isFile() ? bundled : process.execPath);
  const entryPath = opts.entryPath ?? join(appDir, 'scripts', 'roam.js');
  const instanceDir = opts.piName === undefined ? opts.instanceDir ?? env.PUI_ROAM_DIR ?? join(home, '.pui-roam') : opts.instanceDir;
  const filePath = autostartPath({ platform, env, home, targetPath: opts.targetPath });
  const runSystemctl = opts.runSystemctl ?? defaultRunSystemctl;

  const existing = stat(filePath);
  let previousContent = null;
  if (existing) {
    if (!existing.isFile()) {
      throw Error(`Refusing to overwrite non-file autostart entry: ${filePath}`);
    }
    previousContent = readFileSync(filePath, 'utf8');
    if (!isOwnedAutostartContent(previousContent, platform)) {
      throw Error(`Refusing to overwrite unmanaged autostart entry: ${filePath}`);
    }
  }

  const content = renderAutostart({ platform, appDir, nodePath, entryPath, instanceDir, piName: opts.piName });
  mkdirSync(dirname(filePath), { recursive: true });
  writeFileSync(filePath, content, 'utf8');

  if (platform === 'linux') {
    const unitName = basename(filePath);
    try {
      invokeSystemctl(runSystemctl, ['daemon-reload'], 'reload systemd user units');
      invokeSystemctl(runSystemctl, ['enable', unitName], `enable ${unitName}`);
    } catch (error) {
      if (previousContent === null) rmSync(filePath, { force: true });
      else writeFileSync(filePath, previousContent, 'utf8');
      throw error;
    }
  }

  return { enabled: true, owned: true, path: filePath, platform };
}

/**
 * Removes the autostart entry ONLY if its canonical integrity marker matches
 * the file body verbatim; user-modified or foreign files are preserved.
 * On Linux, disables the systemd user unit and reloads systemd.
 */
export function disableAutostart(opts = {}) {
  const status = autostartStatus(opts);
  if (!status.enabled) {
    return { removed: false, preserved: false, path: status.path, platform: status.platform, reason: status.reason };
  }
  if (!status.owned) {
    return { removed: false, preserved: true, path: status.path, platform: status.platform, reason: status.reason };
  }
  const runSystemctl = opts.runSystemctl ?? defaultRunSystemctl;
  if (status.platform === 'linux') {
    const unitName = basename(status.path);
    invokeSystemctl(runSystemctl, ['disable', unitName], `disable ${unitName}`);
    rmSync(status.path);
    invokeSystemctl(runSystemctl, ['daemon-reload'], 'reload systemd user units');
  } else {
    rmSync(status.path);
  }
  return { removed: true, preserved: false, path: status.path, platform: status.platform, reason: 'removed' };
}
