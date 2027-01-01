import { chmodSync, cpSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

export const STANDALONE_MARKER = '.pui-roam-runtime';
export const STANDALONE_OWNER = 'pui-roam-standalone';
const COPY_ENTRIES = ['package.json', 'package-lock.json', 'assets', 'scripts', 'plugins', 'node_modules'];

const stat = path => lstatSync(path, { throwIfNoEntry: false });

export function bundledNodePath(appDir, platform = process.platform) {
  return platform === 'win32'
    ? join(appDir, 'node_modules', 'node', 'bin', 'node.exe')
    : join(appDir, 'node_modules', 'node', 'bin', 'node');
}

export function defaultStandaloneDir({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (platform === 'win32') {
    const base = env.LOCALAPPDATA || join(home, 'AppData', 'Local');
    return join(base, 'pui-roam', 'app');
  }
  const base = env.XDG_DATA_HOME || join(home, '.local', 'share');
  return join(base, 'pui-roam', 'app');
}

export function isOwnedStandaloneDir(targetDir) {
  const dirInfo = stat(targetDir);
  if (!dirInfo?.isDirectory()) return false;
  const markerPath = join(targetDir, STANDALONE_MARKER);
  const markerInfo = stat(markerPath);
  if (!markerInfo?.isFile()) return false;
  try {
    const parsed = JSON.parse(readFileSync(markerPath, 'utf8'));
    return parsed?.owner === STANDALONE_OWNER && parsed?.schemaVersion === 1;
  } catch {
    return false;
  }
}

function canonical(path) {
  let parent = resolve(path);
  while (!stat(parent) && dirname(parent) !== parent) parent = dirname(parent);
  return resolve(realpathSync(parent), relative(parent, resolve(path)));
}

export function assertNonOverlapping(sourceRoot, targetDir) {
  const src = canonical(sourceRoot);
  const dst = canonical(targetDir);
  const relToSrc = relative(src, dst);
  const relToDst = relative(dst, src);
  const inside = path => path !== '..' && !path.startsWith('..' + sep) && !isAbsolute(path);
  const dstInsideSrc = inside(relToSrc);
  const srcInsideDst = inside(relToDst);
  if (dstInsideSrc || srcInsideDst) {
    throw Error(`Standalone target directory must not overlap source directory: ${dst}`);
  }
}

function rejectUnsafeShimPath(value, label) {
  if (/[\r\n\0]/.test(value)) {
    throw Error(`Invalid control character in ${label}`);
  }
}

function renderWindowsShim(targetDir, shimDir) {
  const sameDir = resolve(shimDir) === resolve(targetDir);
  if (sameDir) {
    return [
      '@echo off',
      'setlocal',
      'set "PUI_ROAM_APP=%~dp0"',
      'if not exist "%PUI_ROAM_APP%node_modules\\node\\bin\\node.exe" (',
      '  echo Bundled Node executable not found in "%PUI_ROAM_APP%" 1>&2',
      '  exit /b 1',
      ')',
      '"%PUI_ROAM_APP%node_modules\\node\\bin\\node.exe" "%PUI_ROAM_APP%scripts\\roam.js" %*',
      'exit /b %ERRORLEVEL%',
      '',
    ].join('\r\n');
  }
  const app = resolve(targetDir).replace(/%/g, '%%').replace(/"/g, '');
  rejectUnsafeShimPath(app, 'standalone app path');
  const nodeBin = join(app, 'node_modules', 'node', 'bin', 'node.exe');
  const entry = join(app, 'scripts', 'roam.js');
  return [
    '@echo off',
    'setlocal',
    `if not exist "${nodeBin}" (`,
    `  echo Bundled Node executable not found in "${app}" 1>&2`,
    '  exit /b 1',
    ')',
    `"${nodeBin}" "${entry}" %*`,
    'exit /b %ERRORLEVEL%',
    '',
  ].join('\r\n');
}

function quoteSh(value) {
  return `'${value.replace(/'/g, "'\\''")}'`;
}

function renderPosixShim(targetDir, shimDir) {
  const sameDir = resolve(shimDir) === resolve(targetDir);
  if (sameDir) {
    return [
      '#!/bin/sh',
      'set -eu',
      'APP_DIR="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"',
      'NODE_BIN="$APP_DIR/node_modules/node/bin/node"',
      'if [ ! -x "$NODE_BIN" ]; then',
      '  echo "Bundled Node executable not found in $APP_DIR" >&2',
      '  exit 1',
      'fi',
      'exec "$NODE_BIN" "$APP_DIR/scripts/roam.js" "$@"',
      '',
    ].join('\n');
  }
  const app = resolve(targetDir);
  rejectUnsafeShimPath(app, 'standalone app path');
  const qNode = quoteSh(join(app, 'node_modules', 'node', 'bin', 'node'));
  const qEntry = quoteSh(join(app, 'scripts', 'roam.js'));
  return [
    '#!/bin/sh',
    'set -eu',
    `NODE_BIN=${qNode}`,
    'if [ ! -x "$NODE_BIN" ]; then',
    `  echo "Bundled Node executable not found in ${app.replace(/"/g, '\\"')}" >&2`,
    '  exit 1',
    'fi',
    `exec "$NODE_BIN" ${qEntry} "$@"`,
    '',
  ].join('\n');
}

function makeCopyFilter(entryName, srcEntry) {
  return src => {
    const rel = relative(srcEntry, src);
    if (!rel) return true;
    const parts = rel.split(sep);
    if (parts.includes('.git')) return false;
    if (entryName === 'plugins' && parts.length >= 2 && (parts[1] === 'test' || parts[1] === 'tests')) {
      return false;
    }
    return true;
  };
}

/**
 * Installs a self-contained PUI Roam runtime copy into `targetDir` with a
 * dedicated `.pui-roam-runtime` ownership marker and launcher shim.
 */
export function installStandalone(sourceRoot, targetDir, options = {}) {
  const platform = options.platform ?? process.platform;
  if (!isAbsolute(sourceRoot)) throw Error('Standalone sourceRoot must be absolute');
  if (!isAbsolute(targetDir)) throw Error('Standalone targetDir must be absolute');
  const srcRoot = resolve(sourceRoot);
  const dstDir = resolve(targetDir);
  const shimDir = resolve(options.shimDir ?? dstDir);
  assertNonOverlapping(srcRoot, dstDir);
  for (const path of [options.managedRoot, options.dataDir]) {
    if (path) assertNonOverlapping(path, dstDir);
  }
  if (options.repoUrl !== undefined) validateRepo(options.repoUrl);

  if (!stat(srcRoot)?.isDirectory()) throw Error('Missing source directory: ' + srcRoot);
  const pkgPath = join(srcRoot, 'package.json');
  if (!stat(pkgPath)?.isFile()) throw Error('Missing package.json in source directory: ' + srcRoot);
  if (!stat(join(srcRoot, 'scripts', 'roam.js'))?.isFile()) {
    throw Error('Missing scripts/roam.js in source directory: ' + srcRoot);
  }
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));

  const existing = stat(dstDir);
  if (existing) {
    if (!existing.isDirectory()) throw Error('Standalone target is not a directory: ' + dstDir);
    if (readdirSync(dstDir).length > 0 && !isOwnedStandaloneDir(dstDir)) {
      throw Error('Refusing to overwrite non-empty unmanaged directory: ' + dstDir);
    }
  }

  const parent = dirname(dstDir);
  mkdirSync(parent, { recursive: true });
  const staging = mkdtempSync(join(parent, '.pui-roam-standalone-'));
  let backup = null;
  let published = false;
  try {
    for (const entry of COPY_ENTRIES) {
      const from = join(srcRoot, entry);
      const info = stat(from);
      if (!info) {
        if (entry === 'package.json' || entry === 'assets' || entry === 'scripts' || entry === 'plugins') {
          throw Error(`Missing required standalone entry: ${from}`);
        }
        continue;
      }
      const to = join(staging, entry);
      if (info.isDirectory()) {
        cpSync(from, to, {
          recursive: true,
          verbatimSymlinks: true,
          filter: makeCopyFilter(entry, from),
        });
      } else if (info.isFile()) {
        cpSync(from, to, { errorOnExist: true, force: false });
      } else {
        throw Error(`Unsupported standalone source entry: ${from}`);
      }
    }

    const marker = {
      owner: STANDALONE_OWNER,
      repoUrl: options.repoUrl,
      schemaVersion: 1,
      version: String(pkg.version ?? '0.0.0'),
      nodeVersion: String(options.nodeVersion ?? pkg.dependencies?.node ?? process.versions.node),
      installedAt: new Date().toISOString(),
    };
    writeFileSync(join(staging, STANDALONE_MARKER), JSON.stringify(marker, null, 2) + '\n', 'utf8');

    const shimName = platform === 'win32' ? 'pui-roam.cmd' : 'pui-roam';
    const shimContent = platform === 'win32'
      ? renderWindowsShim(dstDir, shimDir)
      : renderPosixShim(dstDir, shimDir);
    const sameShimDir = shimDir === dstDir;
    if (sameShimDir) {
      const stagedShim = join(staging, shimName);
      writeFileSync(stagedShim, shimContent, 'utf8');
      if (platform !== 'win32') chmodSync(stagedShim, 0o755);
    }

    if (stat(dstDir)) {
      backup = mkdtempSync(join(parent, '.pui-roam-standalone-old-'));
      rmSync(backup, { recursive: true, force: true });
      renameSync(dstDir, backup);
    }
    try {
      renameSync(staging, dstDir);
      published = true;
    } catch (error) {
      if (backup && stat(backup) && !stat(dstDir)) {
        renameSync(backup, dstDir);
        backup = null;
      }
      throw error;
    }
    if (backup && stat(backup)) {
      rmSync(backup, { recursive: true, force: true });
      backup = null;
    }

    const finalShimPath = join(shimDir, shimName);
    if (!sameShimDir) {
      mkdirSync(shimDir, { recursive: true });
      writeFileSync(finalShimPath, shimContent, 'utf8');
      if (platform !== 'win32') chmodSync(finalShimPath, 0o755);
    }

    return {
      targetDir: dstDir,
      shimPath: finalShimPath,
      markerPath: join(dstDir, STANDALONE_MARKER),
      version: marker.version,
      nodeVersion: marker.nodeVersion,
    };
  } finally {
    if (!published && stat(staging)) {
      rmSync(staging, { recursive: true, force: true });
    }
  }
}

/**
 * Removes a standalone PUI Roam runtime copy ONLY if its `.pui-roam-runtime`
 * ownership marker is valid.
 */
export function uninstallStandalone(targetDir) {
  if (!isAbsolute(targetDir)) throw Error('Standalone targetDir must be absolute');
  const dstDir = resolve(targetDir);
  const info = stat(dstDir);
  if (!info) return { removed: false, reason: 'missing', targetDir: dstDir };
  if (!info.isDirectory()) throw Error('Standalone target is not a directory: ' + dstDir);
  if (!isOwnedStandaloneDir(dstDir)) {
    throw Error('Refusing to remove unmanaged directory (missing or invalid .pui-roam-runtime marker): ' + dstDir);
  }
  rmSync(dstDir, { recursive: true, force: true });
  return { removed: true, targetDir: dstDir };
}

export function validateRepo(repo) {
  if (typeof repo !== 'string' || !repo || repo.startsWith('-') || repo.trim() !== repo ||
      /[\x00-\x1f\x7f]/.test(repo) || repo.includes('::') || /\/(?:_pi-roam|_p4)\/sign-in\/owner\//i.test(repo) ||
      !(isAbsolute(repo) || /^git@[\w.-]+:[\w./-]+$/.test(repo) ||
        /^(?:https?|ssh|git):\/\/(?:git@)?[a-z0-9.-]+(?::\d+)?\/[^?#\s]+$/i.test(repo) ||
        /^file:\/\/\/[^?#]+$/.test(repo))) {
    throw Error('Invalid repository URL. Use a credential-free Git URL or absolute path.');
  }
  return repo;
}
