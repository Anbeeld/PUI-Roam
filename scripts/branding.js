import { copyFileSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join, normalize } from 'node:path';
import { approvalMainRules, approvalTargets } from './approval-routing.js';
import { visibilityTargets } from './model-visibility.js';
import { grantTargets } from './role-grants.js';
import { roleRequestTargets } from './role-requests.js';
import { translationTargets } from './ui-translations.js';
import { roleUiTargets } from './role-ui.js';
import { projectPolicyTargets } from './project-policy.js';
import { projectIdentityTargets } from './project-identity.js';
import { projectWebTargets } from './project-web.js';
import { appRoleManagementTargets } from './app-role-management.js';
import { appRegistryTargets } from './app-registry.js';
import { appRoleTargets } from './app-roles.js';
import { appGateTargets } from './app-gate.js';
import { appRoleUiTargets } from './app-role-ui.js';
import { providerAppTargets } from './provider-apps.js';
import { providerAppUiTargets } from './provider-app-ui.js';
import { appMessagesTargets } from './app-messages.js';
import { appNavigationSettingsTargets } from './app-navigation-settings.js';
import { appNavigationWebTargets } from './app-navigation-web.js';
import { appNavigationTargets } from './app-navigation.js';
import { appBoundaryTargets } from './app-boundary.js';
import { elevationFallbackTargets } from './elevation-fallback.js';
import { grantRevokeTargets } from './grant-revoke.js';
import { appBoundaryUiTargets } from './app-boundary-ui.js';
import { providerMoveTargets } from './provider-move.js';
import { appOwnershipTargets } from './app-ownership.js';
import { appWritePolicyTargets } from './app-write-policy.js';
import { appProviderPolicyTargets } from './app-provider-policy.js';
import { appTransferTargets } from './app-transfer.js';
import { appTransferUiTargets } from './app-transfer-ui.js';
import { appActionUiTargets } from './app-action-ui.js';
import { appRegistrySettingsTargets } from './app-registry-settings.js';
import { subagentProfileTargets } from './subagent-profiles.js';
import { goalStripTarget } from './goal-strip.js';
import { usageFooterTarget } from './usage-footer.js';
import { usageProviderTarget } from './usage-provider.js';
import {
  ICON_VERSION,
  installIconAssets,
  logoRuns,
  resolveIconDir,
  restoreIconAssets,
  verifyIconAssets,
} from './icons.js';

const BACKUP_SUFFIX = '.pui-original';
const ROAM_REL = join('node_modules', '@earendil-works', 'pi-roam');
const stat = path => lstatSync(path, { throwIfNoEntry: false });

function countOccurrences(text, needle) {
  // Deleting a fragment leaves no proof of application without a backup.
  if (!needle.length) return 0;
  let count = 0;
  let index = 0;
  while ((index = text.indexOf(needle, index)) !== -1) {
    count += 1;
    index += needle.length;
  }
  return count;
}

// PiMark is compiled into the base bundle. The source export also ships for
// development builds, so both paths must render the same inline rectangles.
function markTargets(root) {
  const files = [
    join('dist', 'src', 'api', 'v1', 'web', 'pi-mark.js'),
    join('src', 'api', 'v1', 'web', 'pi-mark.ts'),
    join('plugins', 'home', 'intro-blocks.ts'),
    join('plugins', 'home', 'hero.module.css'),
  ];
  // Restoring originals doesn't require any artwork to be present.
  if (root === undefined) return files.map(rel => ({ rel }));

  const logo = JSON.parse(readFileSync(join(resolveIconDir(root), 'logo.json'), 'utf8'));
  const rectangles = logoRuns(logo);
  const original = [
    '["rgb(228 138 122)", 3, 1, 0, 0],',
    '["rgb(228 138 122)", 1, 1, 2, 1],',
    '["rgb(79 142 179)", 1, 3, 0, 1],',
    '["rgb(79 142 179)", 1, 1, 1, 2],',
    '["rgb(234 182 93)", 1, 2, 3, 2],',
  ];
  const inline = (rel, indent) => ({
    rel,
    rules: [{
      from: 'const CELLS = [\n' + indent + original.join('\n' + indent) + '\n]',
      to: 'const CELLS = ' + JSON.stringify(rectangles),
      count: 1,
    }],
  });

  // The animation reserves "green" for a bevelled flying piece. Use its
  // existing flat "blue" slot for Stride green, scoped to the settled symbol.
  const fills = [...new Set(rectangles.map(([fill]) => fill))];
  if (fills.length !== 3) throw Error('Expected three Stride logo colors');
  const slots = ['blue', 'coral', 'yellow'];
  const palette = Object.fromEntries(slots.map((slot, i) => [slot, fills[i]]));
  const symbol = [];
  for (const [fill, width, height, x, y] of rectangles) {
    for (let row = y; row < y + height; row++) {
      for (let col = x; col < x + width; col++) symbol.push([row, col, slots[fills.indexOf(fill)]]);
    }
  }
  const piSymbol = [
    [0, 0, 'coral'], [0, 1, 'coral'], [0, 2, 'coral'],
    [1, 0, 'blue'], [1, 2, 'coral'],
    [2, 0, 'blue'], [2, 1, 'blue'], [2, 3, 'yellow'],
    [3, 0, 'blue'], [3, 3, 'yellow'],
  ];
  return [
    inline(files[0], '    '),
    inline(files[1], '\t'),
    {
      rel: files[2],
      rules: [
        {
          from: piSymbol.map(([y, x, color]) => `\t[${y}, ${x}, "${color}"],`).join('\n'),
          to: symbol.map(cell => '\t' + JSON.stringify(cell) + ',').join('\n'),
          count: 1,
        },
        {
          from: '? palette[color] : FILL[color]',
          to: `? (color === "ink" ? palette.ink : ${JSON.stringify(palette)}[color]) : FILL[color]`,
          count: 1,
        },
        // Shift the green piece's top cell into the left half of the
        // yellow stride, directly above its destination after the clear.
        { from: 'color: "green",\n\t\tcells: [\n\t\t\t[0, 0],', to: 'color: "green",\n\t\tcells: [\n\t\t\t[1, -1],', count: 1 },
      ],
    },
    {
      rel: files[3],
      // The native Hero renders SYMBOL with the same slots as the animation.
      rules: slots.map((slot, index) => ({
        from: `.symbol [data-color="${slot}"] {\n\tbackground: var(--semantic-color-logo-symbol-${index + 1});`,
        to: `.symbol [data-color="${slot}"] {\n\tbackground: ${palette[slot]};`,
        count: 1,
      })),
    },
  ];
}

function textTargets(root) {
  const sessionList = 'const hold = useWorkspace(place ?? undefined, CHILDREN);';
  const heroImport = 'import { Hero } from "./hero.tsx";';
  const catalog = (rel, count) => ({ rel, rules: [{ from: 'Pi Roam', to: 'PUI Roam', count }] });
  const targets = [
    usageProviderTarget,
    goalStripTarget,
    usageFooterTarget,
    ...approvalTargets,
    ...visibilityTargets,
    {
      rel: join('src', 'web', 'public', 'manifest.webmanifest'),
      rules: [
        { from: '"name": "Pi Roam"', to: '"name": "PUI Roam"', count: 1 },
        { from: '"short_name": "Pi Roam"', to: '"short_name": "PUI Roam"', count: 1 },
        {
          from: '{ "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" }',
          to: `{ "src": "/icons/icon-192.png?v=${ICON_VERSION}", "sizes": "192x192", "type": "image/png", "purpose": "any" }`,
          count: 1,
        },
        {
          from: '{ "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" }',
          to: `{ "src": "/icons/icon-512.png?v=${ICON_VERSION}", "sizes": "512x512", "type": "image/png", "purpose": "any" }`,
          count: 1,
        },
        {
          from: '{ "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }',
          to: `{ "src": "/icons/maskable-512.png?v=${ICON_VERSION}", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }`,
          count: 1,
        },
      ],
    },
    {
      rel: join('dist', 'main.js'),
      rules: [
        ...approvalMainRules,
        { from: '<title>Pi Roam</title>', to: '<title>PUI Roam</title>', count: 1 },
        { from: 'apple-mobile-web-app-title" content="Pi Roam"', to: 'apple-mobile-web-app-title" content="PUI Roam"', count: 1 },
        { from: 'console.log(`Pi Roam on ${', to: 'console.log(`PUI Roam on ${', count: 3 },
        {
          from: 'shown3("/icons/icon-512.png","icons/icon-512.png","image/png")',
          to: 'shown3("/icons/icon-512.png","icons/icon-512.png","image/png"),shown3("/icons/maskable-512.png","icons/maskable-512.png","image/png")',
          count: 1,
        },
        {
          from: '<link rel="icon" href="/icons/favicon.svg" type="image/svg+xml">',
          to: `<link rel="icon" href="/icons/favicon.svg?v=${ICON_VERSION}" type="image/svg+xml">`,
          count: 1,
        },
        {
          from: '<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">',
          to: `<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png?v=${ICON_VERSION}">`,
          count: 1,
        },
      ],
    },
    {
      rel: join('dist', 'src', 'server.js'),
      rules: [
        { from: '<title>Pi Roam</title>', to: '<title>PUI Roam</title>', count: 1 },
      ],
    },
    {
      rel: join('dist', 'src', 'installable.js'),
      rules: [
        { from: 'apple-mobile-web-app-title" content="Pi Roam"', to: 'apple-mobile-web-app-title" content="PUI Roam"', count: 1 },
        {
          from: 'shown("/icons/icon-512.png", "icons/icon-512.png", "image/png"),',
          to: 'shown("/icons/icon-512.png", "icons/icon-512.png", "image/png"),\n    shown("/icons/maskable-512.png", "icons/maskable-512.png", "image/png"),',
          count: 1,
        },
        {
          from: '<link rel="icon" href="/icons/favicon.svg" type="image/svg+xml">',
          to: `<link rel="icon" href="/icons/favicon.svg?v=${ICON_VERSION}" type="image/svg+xml">`,
          count: 1,
        },
        {
          from: '<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">',
          to: `<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png?v=${ICON_VERSION}">`,
          count: 1,
        },
      ],
    },
    {
      rel: join('plugins', 'sign-in', 'link-page.ts'),
      rules: [
        { from: '<title>Pi Roam</title>', to: '<title>PUI Roam</title>', count: 1 },
      ],
    },
    {
      rel: join('plugins', 'sign-in', 'relayed.ts'),
      rules: [
        { from: '<title>Pi Roam</title>', to: '<title>PUI Roam</title>', count: 1 },
      ],
    },
    {
      rel: join('plugins', 'home', 'first-run.tsx'),
      // Older installs redirected this import. Preserve the upstream Hero
      // alongside the app gate on both fresh installs and upgrades.
      rules: [{ from: heroImport, to: heroImport, count: 1 }],
    },
    ...['intro.tsx', 'building-logo.tsx'].map(file => ({
      rel: join('plugins', 'home', file),
      rules: [{ from: 'aria-label="Pi Roam"', to: 'aria-label="PUI Roam"', count: 1 }],
    })),
    catalog(join('plugins', 'home', 'messages.ts'), 1),
    catalog(join('plugins', 'onboarding', 'messages.ts'), 3),
    ...['de', 'es', 'fr', 'ja', 'ko', 'zh-Hans', 'zh-Hant'].flatMap(locale => {
      const dir = join('plugins', 'translations', 'catalogs', locale);
      return [catalog(join(dir, 'home.ts'), 1), catalog(join(dir, 'onboarding.ts'), 3)];
    }),
    ...markTargets(root),
    ...grantTargets,
    ...roleRequestTargets,
    ...roleUiTargets,
    ...translationTargets,
    ...projectPolicyTargets,
    ...projectIdentityTargets,
    ...projectWebTargets,
    ...appRoleManagementTargets,
    ...appRegistryTargets,
    ...appRoleTargets,
    ...appGateTargets,
    ...appRoleUiTargets,
    ...providerAppTargets,
    ...providerAppUiTargets,
    ...appMessagesTargets,
    ...appNavigationSettingsTargets,
    ...appNavigationTargets,
    {
      rel: join('plugins', 'sessions', 'sessions-here.ts'),
      // Replay the upstream backup to retire the old per-session filter.
      rules: [{ from: sessionList, to: sessionList, count: 1 }],
    },
    ...appBoundaryTargets,
    ...elevationFallbackTargets,
    ...grantRevokeTargets,
    ...appBoundaryUiTargets,
    ...appNavigationWebTargets,
    ...providerMoveTargets,
    ...appOwnershipTargets,
    ...appWritePolicyTargets,
    ...appProviderPolicyTargets,
    ...appTransferTargets,
    ...appTransferUiTargets,
    ...appActionUiTargets,
    ...appRegistrySettingsTargets,
    ...subagentProfileTargets,
  ];
  // Several overlays modify the same bundle. Replay each file's ordered
  // rules together from one pristine backup, including on upgrades.
  const byFile = new Map();
  for (const { rel, rules = [] } of targets) {
    const key = normalize(rel);
    if (!byFile.has(key)) byFile.set(key, { rel: key, rules: [] });
    byFile.get(key).rules.push(...rules);
  }
  return [...byFile.values()];
}

export function applyRules(content, rel, rules) {
  let out = content;
  for (const rule of rules) {
    const found = countOccurrences(out, rule.from);
    if (found !== rule.count) {
      throw Error(`Branding assertion failed in ${rel}: expected ${rule.count} occurrence(s) of ${JSON.stringify(rule.from)}, found ${found}`);
    }
    out = out.split(rule.from).join(rule.to);
  }
  return out;
}

function backupOnce(filePath) {
  const backup = filePath + BACKUP_SUFFIX;
  if (!stat(backup)) {
    copyFileSync(filePath, backup);
  }
  return backup;
}

/**
 * Applies managed runtime patches inside `node_modules/@earendil-works/pi-roam`.
 * Creates `<file>.pui-original` before first edit and is idempotent on re-run.
 */
export function applyBranding(root) {
  const roam = join(root, ROAM_REL);
  if (!stat(roam)?.isDirectory()) {
    throw Error('Missing @earendil-works/pi-roam directory: ' + roam);
  }
  // Check every upstream anchor before writing any part of a permission change.
  const changes = [];
  for (const target of textTargets(root)) {
    const filePath = join(roam, target.rel);
    if (!stat(filePath)?.isFile()) {
      throw Error('Missing branding target file: ' + filePath);
    }
    const backup = filePath + BACKUP_SUFFIX;
    const current = readFileSync(filePath, 'utf8');
    const baseline = stat(backup)?.isFile() ? readFileSync(backup, 'utf8') : current;
    const expected = applyRules(baseline, target.rel, target.rules);
    if (current !== expected) changes.push({ filePath, expected, rel: target.rel });
  }
  const updated = [];
  for (const { filePath, expected, rel } of changes) {
    backupOnce(filePath);
    writeFileSync(filePath, expected, 'utf8');
    updated.push(rel);
  }
  updated.push(...installIconAssets(resolveIconDir(root), roam));
  return { updated };
}

/**
 * Verifies managed runtime patches and icons against their expected contents.
 */
export function verifyBranding(root) {
  const roam = join(root, ROAM_REL);
  const problems = [];
  if (!stat(roam)?.isDirectory()) {
    return { ok: false, problems: ['Missing @earendil-works/pi-roam directory: ' + roam] };
  }
  for (const target of textTargets(root)) {
    const filePath = join(roam, target.rel);
    if (!stat(filePath)?.isFile()) {
      problems.push('Missing branding target: ' + target.rel);
      continue;
    }
    const content = readFileSync(filePath, 'utf8');
    const backup = filePath + BACKUP_SUFFIX;
    if (stat(backup)?.isFile()) {
      const baseline = readFileSync(backup, 'utf8');
      let expected;
      try {
        expected = applyRules(baseline, target.rel, target.rules);
      } catch (error) {
        problems.push(error.message);
        continue;
      }
      if (content !== expected) {
        problems.push('Branding drift: ' + target.rel);
      }
    } else {
      for (const rule of target.rules) {
        if (countOccurrences(content, rule.to) !== rule.count) {
          problems.push(`Branding not applied: ${target.rel} (missing ${JSON.stringify(rule.to)})`);
        }
      }
    }
  }
  problems.push(...verifyIconAssets(resolveIconDir(root), roam));
  return { ok: problems.length === 0, problems };
}

/**
 * Restores all `<file>.pui-original` backups and removes `<file>.pui-created` files created by `applyBranding`.
 */
export function restoreBranding(root) {
  const roam = join(root, ROAM_REL);
  const restored = [];
  if (!stat(roam)?.isDirectory()) return { restored };
  const rels = textTargets().map(target => target.rel);
  for (const rel of rels) {
    const filePath = join(roam, rel);
    const backup = filePath + BACKUP_SUFFIX;
    if (!stat(backup)?.isFile()) continue;
    if (stat(filePath)) rmSync(filePath);
    renameSync(backup, filePath);
    restored.push(rel);
  }
  restored.push(...restoreIconAssets(roam));
  return { restored };
}
