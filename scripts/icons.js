import { copyFileSync, lstatSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

export const ICON_VERSION = '2';
export const BROWSER_SIZES = [16, 24, 32, 48, 64];
export const PWA_SIZES = [72, 96, 128, 192, 256, 384, 512];
export const MASKABLE_SIZES = [128, 192, 256, 384, 512, 1024];
export const APPLE_ICONS = [
  ['icon-120.png', 120],
  ['icon-152.png', 152],
  ['icon-167.png', 167],
  ['apple-touch-icon.png', 180],
];

export const ROAM_OVERWRITTEN_ICONS = [
  'favicon.svg',
  'apple-touch-icon.png',
  'icon-192.png',
  'icon-512.png',
];
export const ROAM_CREATED_ICONS = ['maskable-512.png'];
export const ROAM_ICON_NAMES = [...ROAM_OVERWRITTEN_ICONS, ...ROAM_CREATED_ICONS];

const BACKUP_SUFFIX = '.pui-original';
const CREATED_SUFFIX = '.pui-created';
const ICONS_REL = join('src', 'web', 'public', 'icons');
const DEFAULT_ICON_DIR = resolve(import.meta.dirname, '..', 'assets', 'icons');

const stat = path => lstatSync(path, { throwIfNoEntry: false });

// Horizontal runs shared by the inline SVG, intro and generated PNGs.
export function logoRuns(logo) {
  const runs = [];
  for (const { fill, points } of logo) {
    if (!/^#[0-9A-F]{6}$/.test(fill)) throw Error('Invalid logo color');
    for (const [i, [x, y]] of points.entries()) {
      const [prevX, prevY] = points.at(i - 1);
      if (![x, y].every(n => Number.isInteger(n) && n >= 0 && n <= 4) || (x !== prevX && y !== prevY)) {
        throw Error('Expected axis-aligned logo paths on a 4×4 grid');
      }
    }
    for (let row = 0; row < 4; row++) {
      const edges = points
        .filter(([, y], i) => (y > row) !== (points.at(i - 1)[1] > row))
        .map(([x]) => x)
        .sort((a, b) => a - b);
      for (let i = 0; i < edges.length; i += 2) {
        if (edges[i] >= edges[i + 1]) throw Error('Invalid logo span');
        runs.push([fill, edges[i + 1] - edges[i], 1, edges[i], row]);
      }
    }
  }
  return runs;
}

export function resolveIconDir(root) {
  const localDir = join(root, 'assets', 'icons');
  return stat(localDir)?.isDirectory() ? localDir : DEFAULT_ICON_DIR;
}

export function installIconAssets(assetDir, roamRoot) {
  const iconsDir = join(roamRoot, ICONS_REL);
  if (!stat(iconsDir)?.isDirectory()) {
    throw Error('Missing branding icons directory: ' + iconsDir);
  }
  for (const name of ROAM_ICON_NAMES) {
    const src = join(assetDir, name);
    if (!stat(src)?.isFile()) {
      throw Error('Missing PUI icon asset: ' + src);
    }
  }
  for (const name of ROAM_OVERWRITTEN_ICONS) {
    const dest = join(iconsDir, name);
    if (!stat(dest)?.isFile()) {
      throw Error('Missing branding icon target file: ' + dest);
    }
  }

  const updated = [];
  for (const name of ROAM_ICON_NAMES) {
    const src = join(assetDir, name);
    const rel = join(ICONS_REL, name);
    const dest = join(roamRoot, rel);
    const marker = dest + CREATED_SUFFIX;
    const backup = dest + BACKUP_SUFFIX;
    const srcBytes = readFileSync(src);
    if (stat(dest)?.isFile()) {
      if (readFileSync(dest).equals(srcBytes)) continue;
      if (!stat(marker) && !stat(backup)) {
        copyFileSync(dest, backup);
      }
    } else {
      mkdirSync(dirname(dest), { recursive: true });
      if (!stat(marker)) {
        writeFileSync(marker, '');
      }
    }
    copyFileSync(src, dest);
    updated.push(rel);
  }
  return updated;
}

export function verifyIconAssets(assetDir, roamRoot) {
  const problems = [];
  for (const name of ROAM_ICON_NAMES) {
    const src = join(assetDir, name);
    const rel = join(ICONS_REL, name);
    const dest = join(roamRoot, rel);
    if (!stat(src)?.isFile()) {
      problems.push('Missing PUI icon asset: ' + name);
      continue;
    }
    if (!stat(dest)?.isFile()) {
      problems.push('Missing branding icon target: ' + rel);
      continue;
    }
    if (!readFileSync(dest).equals(readFileSync(src))) {
      problems.push('Branding icon drift: ' + rel);
    }
  }
  return problems;
}

export function restoreIconAssets(roamRoot) {
  const restored = [];
  for (const name of ROAM_ICON_NAMES) {
    const rel = join(ICONS_REL, name);
    const dest = join(roamRoot, rel);
    const marker = dest + CREATED_SUFFIX;
    const backup = dest + BACKUP_SUFFIX;
    if (stat(marker)?.isFile()) {
      if (stat(dest)) rmSync(dest);
      rmSync(marker);
      restored.push(rel);
    } else if (stat(backup)?.isFile()) {
      if (stat(dest)) rmSync(dest);
      renameSync(backup, dest);
      restored.push(rel);
    }
  }
  return restored;
}
