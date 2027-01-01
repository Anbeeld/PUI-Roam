import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, normalize, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { applyBranding, applyRules, restoreBranding, verifyBranding } from '../scripts/branding.js';
import { approvalTargets } from '../scripts/approval-routing.js';
import { grantTargets } from '../scripts/role-grants.js';
import { roleRequestTargets } from '../scripts/role-requests.js';
import { translationTargets } from '../scripts/ui-translations.js';
import { roleUiTargets } from '../scripts/role-ui.js';
import { projectPolicyTargets } from '../scripts/project-policy.js';
import { projectIdentityTargets } from '../scripts/project-identity.js';
import { projectWebTargets } from '../scripts/project-web.js';
import { appRoleManagementTargets } from '../scripts/app-role-management.js';
import { appRegistryTargets } from '../scripts/app-registry.js';
import { appRoleTargets } from '../scripts/app-roles.js';
import { appGateTargets } from '../scripts/app-gate.js';
import { appRoleUiTargets } from '../scripts/app-role-ui.js';
import { providerAppTargets } from '../scripts/provider-apps.js';
import { providerAppUiTargets } from '../scripts/provider-app-ui.js';
import { appMessagesTargets } from '../scripts/app-messages.js';
import { appNavigationSettingsTargets } from '../scripts/app-navigation-settings.js';
import { appNavigationWebTargets } from '../scripts/app-navigation-web.js';
import { appNavigationTargets } from '../scripts/app-navigation.js';
import { appBoundaryTargets } from '../scripts/app-boundary.js';
import { elevationFallbackTargets } from '../scripts/elevation-fallback.js';
import { grantRevokeTargets } from '../scripts/grant-revoke.js';
import { appBoundaryUiTargets } from '../scripts/app-boundary-ui.js';
import { providerMoveTargets } from '../scripts/provider-move.js';
import { appOwnershipTargets } from '../scripts/app-ownership.js';
import { appWritePolicyTargets } from '../scripts/app-write-policy.js';
import { appProviderPolicyTargets } from '../scripts/app-provider-policy.js';
import { appTransferTargets } from '../scripts/app-transfer.js';
import { appTransferUiTargets } from '../scripts/app-transfer-ui.js';
import { appActionUiTargets } from '../scripts/app-action-ui.js';
import { appRegistrySettingsTargets } from '../scripts/app-registry-settings.js';
import { visibilityTargets } from '../scripts/model-visibility.js';
import { ICON_VERSION } from '../scripts/icons.js';

const REPO_ICONS = resolve(import.meta.dirname, '..', 'assets', 'icons');
const MARK_FILES = ['dist/src/api/v1/web/pi-mark.js', 'src/api/v1/web/pi-mark.ts'];
const INTRO = 'plugins/home/intro-blocks.ts';
const SESSIONS_HERE = 'plugins/sessions/sessions-here.ts';
const FIRST_RUN = 'plugins/home/first-run.tsx';
const HERO_CSS = 'plugins/home/hero.module.css';
const PROVIDERS = 'plugins/providers/contract.server.ts';
const FIGURES = 'plugins/transcript/figures.tsx';
const CANVASES = ['plugins/home/intro.tsx', 'plugins/home/building-logo.tsx'];
const CATALOGS = [
  'plugins/home/messages.ts', 'plugins/onboarding/messages.ts',
  ...['de', 'es', 'fr', 'ja', 'ko', 'zh-Hans', 'zh-Hant'].flatMap(locale =>
    ['home', 'onboarding'].map(name => `plugins/translations/catalogs/${locale}/${name}.ts`)),
];
const ROLE_FILES = new Set([...approvalTargets, ...grantTargets, ...roleRequestTargets, ...roleUiTargets].map(target => normalize(target.rel)));
const PROJECT_FILES = [...projectPolicyTargets, ...projectIdentityTargets, ...projectWebTargets].map(target => target.rel);
const APP_FILES = [
  ...translationTargets, ...appRoleManagementTargets, ...appRegistryTargets, ...appRoleTargets, ...appGateTargets, ...appRoleUiTargets,
  ...providerAppTargets, ...providerAppUiTargets, ...appMessagesTargets,
  ...appNavigationSettingsTargets, ...appNavigationTargets,
  ...appBoundaryTargets, ...elevationFallbackTargets, ...grantRevokeTargets, ...appBoundaryUiTargets,
  ...appNavigationWebTargets, ...providerMoveTargets,
  ...appOwnershipTargets, ...appWritePolicyTargets, ...appProviderPolicyTargets,
  ...appTransferTargets, ...appTransferUiTargets, ...appActionUiTargets, ...appRegistrySettingsTargets,
].map(target => target.rel);
const PROFILE_FILES = [
  'plugins/subagents/tool.ts', 'plugins/subagents/agent-tools.ts',
  'plugins/harness/senders.ts', 'dist/plugins/harness/senders.js',
  'plugins/sessions/session-tools.ts', 'dist/plugins/sessions/session-tools.js',
];
const PATCHED = [...new Set([
  ...PROFILE_FILES, 'plugins/subagents/worker.ts', 'plugins/subagents/tasks.ts',
  ...visibilityTargets.map(target => target.rel), ...ROLE_FILES, ...PROJECT_FILES, ...APP_FILES, ...MARK_FILES,
  INTRO, HERO_CSS, ...CANVASES, ...CATALOGS, FIGURES, PROVIDERS,
].map(normalize))];

function upstream(rel) {
  const file = resolve(import.meta.dirname, '../node_modules/@earendil-works/pi-roam', rel);
  return readFileSync(existsSync(file + '.pui-original') ? file + '.pui-original' : file, 'utf8');
}

function makeTempRoot(t) {
  const root = mkdtempSync(join(tmpdir(), 'pui-branding-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const roam = join(root, 'node_modules', '@earendil-works', 'pi-roam');
  const write = (base, rel, content) => {
    const file = join(base, rel);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, content);
    return file;
  };
  write(
    roam,
    'src/web/public/manifest.webmanifest',
    [
      '{',
      '\t"name": "Pi Roam",',
      '\t"short_name": "Pi Roam",',
      '\t"icons": [',
      '\t\t{ "src": "/icons/icon-192.png", "sizes": "192x192", "type": "image/png", "purpose": "any" },',
      '\t\t{ "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "any" },',
      '\t\t{ "src": "/icons/icon-512.png", "sizes": "512x512", "type": "image/png", "purpose": "maskable" }',
      '\t]',
      '}',
      '',
    ].join('\n'),
  );
  write(roam, 'dist/src/server.js', 'const t = "<title>Pi Roam</title>";\n');
  write(
    roam,
    'dist/src/installable.js',
    [
      'const FILES = [',
      '    shown("/icons/icon-512.png", "icons/icon-512.png", "image/png"),',
      '];',
      'export const INSTALLABLE_HEAD = [',
      '    \'<link rel="icon" href="/icons/favicon.svg" type="image/svg+xml">\',',
      '    \'<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">\',',
      '    \'<meta name="apple-mobile-web-app-title" content="Pi Roam">\',',
      '];',
      '',
    ].join('\n'),
  );
  write(roam, 'plugins/sign-in/link-page.ts', '\t\t"<title>Pi Roam</title>",\n');
  write(roam, 'plugins/sign-in/relayed.ts', '\t\t"<title>Pi Roam</title>",\n');
  for (const rel of [...PATCHED, SESSIONS_HERE, 'plugins/home/hero.tsx']) write(roam, rel, upstream(rel));
  write(roam, 'src/web/public/icons/apple-touch-icon.png', Buffer.from([1, 2, 3]));
  write(roam, 'src/web/public/icons/icon-192.png', Buffer.from([4, 5, 6]));
  write(roam, 'src/web/public/icons/icon-512.png', Buffer.from([7, 8, 9]));
  write(roam, 'src/web/public/icons/favicon.svg', '<svg>upstream</svg>');
  return { root, roam };
}

test('applyBranding, verifyBranding, idempotency, drift detection, and restoreBranding work on isolated copy', t => {
  const { root, roam } = makeTempRoot(t);
  // The no-backup verifier counts each replacement, which must be nonempty.
  for (const { rel, rules } of appBoundaryUiTargets) {
    for (const rule of rules) assert.ok(rule.to.length, rel);
  }
  assert.equal(verifyBranding(root).ok, false);

  const first = applyBranding(root);
  assert.equal(first.updated.length, 10 + PATCHED.length);
  assert.equal(verifyBranding(root).ok, true);

  const manifest = readFileSync(join(roam, 'src/web/public/manifest.webmanifest'), 'utf8');
  assert.match(manifest, /"name": "PUI Roam"/);
  assert.match(manifest, /"short_name": "PUI Roam"/);
  assert.equal(ICON_VERSION, '2');
  assert.ok(manifest.includes(`"/icons/icon-192.png?v=${ICON_VERSION}"`));
  assert.ok(manifest.includes(`"/icons/icon-512.png?v=${ICON_VERSION}"`));
  assert.ok(manifest.includes(`"/icons/maskable-512.png?v=${ICON_VERSION}"`));

  const mainJs = readFileSync(join(roam, 'dist/main.js'), 'utf8');
  assert.ok(mainJs.includes('pui-session-navigation'));
  assert.ok(mainJs.includes('pui-app-sidebar'));
  assert.ok(mainJs.includes('pui-workspace-apps'));
  assert.ok(mainJs.includes('puiRegisteredApp('));
  assert.ok(mainJs.includes('puiMayMake('));
  assert.ok(mainJs.includes('transferToApp:method('));
  assert.ok(readFileSync(join(roam, 'plugins/coding/server.ts'), 'utf8').includes('appServer(self, CodingApp)'));
  assert.ok(readFileSync(join(roam, 'plugins/things/move-dialog.tsx'), 'utf8').includes('data-pui-transfer-review'));
  assert.ok(readFileSync(join(roam, 'dist/src/things/thing-page.js'), 'utf8').includes('navigationChildren('));
  assert.ok(readFileSync(join(roam, 'plugins/things/workspace-settings.tsx'), 'utf8').includes('data-pui-mixed-app-sessions'));
  assert.equal(existsSync(join(roam, SESSIONS_HERE + '.pui-original')), false);
  for (const source of [mainJs, readFileSync(join(roam, 'dist/worker.js'), 'utf8')]) {
    assert.ok(source.includes('navigationApp:opt(str2())'));
  }
  const web = readFileSync(join(roam, 'dist/src/api/v1/web.js'), 'utf8');
  assert.ok(web.includes('export { PuiAppGate, useRegistry }'));
  assert.ok(web.includes('export { useMessages } from "../../things/texts.js"'));
  assert.ok(mainJs.includes('function puiRecipients('));
  assert.ok(mainJs.includes('async function puiRequestSource('));
  assert.ok(readFileSync(join(roam, 'dist/worker.js'), 'utf8').includes('async function puiRequestSource('));
  assert.match(mainJs, /WINDOWS_IN_PROGRESS="pi-roam: Pi Roam on Windows is in progress/);
  assert.match(mainJs, /<title>PUI Roam<\/title>/);
  assert.match(mainJs, /apple-mobile-web-app-title" content="PUI Roam"/);
  assert.ok(mainJs.includes('shown3("/icons/maskable-512.png","icons/maskable-512.png","image/png")'));
  assert.ok(mainJs.includes(`href="/icons/favicon.svg?v=${ICON_VERSION}"`));
  assert.ok(mainJs.includes(`href="/icons/apple-touch-icon.png?v=${ICON_VERSION}"`));
  assert.equal((mainJs.match(/console\.log\(`PUI Roam on \$\{/g) ?? []).length, 3);

  assert.equal(readFileSync(join(roam, 'dist/src/server.js'), 'utf8'), 'const t = "<title>PUI Roam</title>";\n');
  const installable = readFileSync(join(roam, 'dist/src/installable.js'), 'utf8');
  assert.match(installable, /apple-mobile-web-app-title" content="PUI Roam"/);
  assert.ok(installable.includes('shown("/icons/maskable-512.png", "icons/maskable-512.png", "image/png"),'));
  assert.ok(installable.includes(`href="/icons/favicon.svg?v=${ICON_VERSION}"`));
  assert.ok(installable.includes(`href="/icons/apple-touch-icon.png?v=${ICON_VERSION}"`));

  assert.equal(readFileSync(join(roam, 'plugins/sign-in/link-page.ts'), 'utf8'), '\t\t"<title>PUI Roam</title>",\n');
  assert.equal(readFileSync(join(roam, 'plugins/sign-in/relayed.ts'), 'utf8'), '\t\t"<title>PUI Roam</title>",\n');
  assert.equal(readFileSync(join(roam, FIRST_RUN) + '.pui-original', 'utf8'), upstream(FIRST_RUN));
  assert.match(readFileSync(join(roam, FIRST_RUN), 'utf8'), /canCode = apps\?\.byId\.has\(CodingApp\)/);

  // Overwritten upstream icons match repo assets and have .pui-original backups.
  for (const name of ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'favicon.svg']) {
    const dest = join(roam, 'src/web/public/icons', name);
    assert.deepEqual(readFileSync(dest), readFileSync(join(REPO_ICONS, name)));
    assert.ok(existsSync(dest + '.pui-original'), `Expected .pui-original for ${name}`);
    assert.equal(existsSync(dest + '.pui-created'), false, `Did not expect .pui-created for ${name}`);
  }
  // Newly added maskable-512.png matches repo asset and has .pui-created marker (not .pui-original).
  const maskableDest = join(roam, 'src/web/public/icons/maskable-512.png');
  assert.deepEqual(readFileSync(maskableDest), readFileSync(join(REPO_ICONS, 'maskable-512.png')));
  assert.ok(existsSync(maskableDest + '.pui-created'));
  assert.equal(existsSync(maskableDest + '.pui-original'), false);

  // Idempotency.
  const second = applyBranding(root);
  assert.deepEqual(second.updated, []);
  assert.equal(verifyBranding(root).ok, true);

  // Both app overlays must be repairable without losing earlier patches to shared files.
  const appFiles = [join('dist', 'src', 'things', 'apps.js'), join('plugins', 'coding', 'commands.tsx')];
  for (const file of appFiles) writeFileSync(join(roam, file), upstream(file));
  assert.deepEqual(verifyBranding(root).problems.sort(), appFiles.map(file => 'Branding drift: ' + file).sort());
  assert.deepEqual(applyBranding(root).updated.sort(), appFiles);
  assert.equal(verifyBranding(root).ok, true);

  // Drift detection on an overwritten icon and a created icon.
  writeFileSync(join(roam, 'src/web/public/icons/icon-192.png'), Buffer.from([9, 9, 9]));
  const drift = verifyBranding(root);
  assert.equal(drift.ok, false);
  assert.ok(drift.problems.some(p => p.includes('icon-192.png')));
  // Re-applying heals drift without overwriting the original upstream backup.
  const healed = applyBranding(root);
  assert.deepEqual(healed.updated, [join('src', 'web', 'public', 'icons', 'icon-192.png')]);
  assert.deepEqual(readFileSync(join(roam, 'src/web/public/icons/icon-192.png.pui-original')), Buffer.from([4, 5, 6]));
  assert.equal(verifyBranding(root).ok, true);

  // Restore reverts all text files, restores overwritten icons, and removes created icons + markers.
  const restored = restoreBranding(root);
  assert.equal(restored.restored.length, 10 + PATCHED.length);
  for (const rel of new Set(APP_FILES)) assert.equal(readFileSync(join(roam, rel), 'utf8'), upstream(rel), rel);
  assert.equal(existsSync(join(roam, 'dist/main.js.pui-original')), false);
  assert.equal(existsSync(join(roam, 'plugins/home/first-run.tsx.pui-original')), false);
  assert.equal(readFileSync(join(roam, 'dist/main.js'), 'utf8'), upstream('dist/main.js'));
  assert.equal(readFileSync(join(roam, FIRST_RUN), 'utf8'), upstream(FIRST_RUN));
  assert.deepEqual(readFileSync(join(roam, 'src/web/public/icons/apple-touch-icon.png')), Buffer.from([1, 2, 3]));
  assert.deepEqual(readFileSync(join(roam, 'src/web/public/icons/icon-192.png')), Buffer.from([4, 5, 6]));
  assert.deepEqual(readFileSync(join(roam, 'src/web/public/icons/icon-512.png')), Buffer.from([7, 8, 9]));
  assert.equal(readFileSync(join(roam, 'src/web/public/icons/favicon.svg'), 'utf8'), '<svg>upstream</svg>');
  assert.equal(existsSync(maskableDest), false);
  assert.equal(existsSync(maskableDest + '.pui-created'), false);
  for (const name of ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'favicon.svg']) {
    assert.equal(existsSync(join(roam, 'src/web/public/icons', name + '.pui-original')), false);
  }
  assert.deepEqual(restoreBranding(root).restored, []);
});

test('empty branding anchors fail verification without looping', () => {
  // A regression here would block the test runner's own timeout.
  const probe = spawnSync(process.execPath, ['--input-type=module', '--eval', `
    import { applyRules } from ${JSON.stringify(new URL('../scripts/branding.js', import.meta.url).href)};
    applyRules('sample', 'probe.js', [{ from: '', to: 'app', count: 1 }]);
  `], { timeout: 5000, encoding: 'utf8' });
  assert.ifError(probe.error);
  assert.equal(probe.status, 1);
  assert.match(probe.stderr, /Branding assertion failed.*found 0/);
});

test('packed app caches all use the current transaction reader', t => {
  const { root, roam } = makeTempRoot(t);
  applyBranding(root);
  const bundle = readFileSync(join(roam, 'dist/main.js'), 'utf8');
  const start = bundle.indexOf('function readsOf(');
  const end = bundle.indexOf('function openCaches(', start);
  assert.ok(start >= 0 && end > start);
  const readsOf = Function(bundle.slice(start, end) + '; return readsOf;')();
  const keys = ['appKinds', 'workspaceApps', 'navigation', 'mixedAppSessions'];
  const caches = Object.fromEntries(keys.map(key => [key, {}]));
  const reads = readsOf(caches, cache => ({ cache }));
  for (const key of keys) assert.equal(reads[key].cache, caches[key], key);
});

test('role overlays upgrade the existing initiator patch, detect drift, and restore pristine files', t => {
  const { root, roam } = makeTempRoot(t);
  for (const { rel, rules } of approvalTargets) {
    const file = join(roam, rel);
    writeFileSync(file + '.pui-original', upstream(rel));
    writeFileSync(file, applyRules(upstream(rel), rel, rules));
  }
  applyBranding(root);
  for (const rel of ROLE_FILES) {
    assert.equal(readFileSync(join(roam, rel) + '.pui-original', 'utf8'), upstream(rel));
  }
  const rel = join('dist', 'src', 'things', 'request-store.js');
  const store = join(roam, rel);
  const content = readFileSync(store, 'utf8');
  assert.ok(content.includes('function puiRecipients('));
  assert.ok(content.includes('puiRespondLower('));
  const bundle = readFileSync(join(roam, 'dist/main.js'), 'utf8');
  assert.ok(bundle.includes('puiRespondLower('));
  assert.ok(bundle.includes('pui-role-grants'));
  writeFileSync(store, content.replace('puiRespondLower(', 'missing('));
  assert.deepEqual(verifyBranding(root).problems, ['Branding drift: ' + rel]);
  assert.deepEqual(applyBranding(root).updated, [rel]);
  assert.equal(readFileSync(store, 'utf8'), content);
  restoreBranding(root);
  for (const path of ROLE_FILES) assert.equal(readFileSync(join(roam, path), 'utf8'), upstream(path));
});

test('project defaults overlay preserves model filtering and restores all overlapping upstream files', t => {
  const { root, roam } = makeTempRoot(t);
  applyBranding(root);
  const read = rel => readFileSync(join(roam, rel), 'utf8');
  assert.ok(read('dist/main.js').includes('pui-project-defaults'));
  assert.match(read('plugins/things/workspace-settings.tsx'), /data-pui-project-defaults/);
  assert.match(read('plugins/coding/project-make.tsx'), /held.kind === "loading" \|\| policy.kind === "loading"/);
  restoreBranding(root);
  for (const rel of PROJECT_FILES) assert.equal(read(rel), upstream(rel), rel);
});

test('app roles install together in the server, worker and page, and detect partial permission drift', t => {
  const { root, roam } = makeTempRoot(t);
  applyBranding(root);
  const read = rel => readFileSync(join(roam, rel), 'utf8');
  const rel = join('dist', 'main.js');
  const bundle = read(rel);
  assert.ok(bundle.includes('pui-app-kinds'));
  assert.ok(bundle.includes('this.puiAppStep('));
  assert.ok(bundle.includes('await puiRootPermission('));
  assert.ok(bundle.includes('requests.puiRecoverElevations(tx)'));
  for (const source of [bundle, read('dist/worker.js')]) {
    assert.ok(source.includes('setAppRole:method('));
    assert.ok(source.includes('blockedApps:arr2(str2())'));
    assert.ok(source.includes('readOnlyRootKinds:arr2(str2())'));
    assert.ok(source.includes('revokeGrant:method(obj2({}))'));
  }
  assert.match(read('plugins/coding/rail-data.tsx'), /usePuiAppMove\(info\)/);
  assert.match(read('plugins/chrome/frame.tsx'), /<PuiAppGate>/);
  assert.match(read('plugins/things/person-manage.tsx'), /data-pui-app-role/);
  writeFileSync(join(roam, rel), bundle.replace('this.puiAppStep(', 'this.missingStep('));
  assert.deepEqual(verifyBranding(root).problems, ['Branding drift: ' + rel]);
  assert.deepEqual(applyBranding(root).updated, [rel]);
  assert.equal(read(rel), bundle);
});

test('provider app locks install with role inheritance and model filtering and detect partial drift', t => {
  const { root, roam } = makeTempRoot(t);
  applyBranding(root);
  const read = rel => readFileSync(join(roam, rel), 'utf8');
  const rel = join('dist', 'main.js');
  const bundle = read(rel);
  for (const source of [bundle, read('dist/worker.js')]) assert.ok(source.includes('PuiProviderApps=thingsPlugin.remote('));
  assert.ok(bundle.includes('this.puiProviderAllowed('));
  assert.ok(bundle.includes('rules.puiProviderAllowed(thing,workspace,false,moved2)'));
  assert.match(read('plugins/things/thing-settings.tsx'), /data-pui-provider-app/);
  assert.match(read('plugins/coding/project-make.tsx'), /!proposedAccount \? null : proposed && proposedAccount\?\.puiVisible/);
  writeFileSync(join(roam, rel), bundle.replace('this.puiProviderAllowed(', 'this.missingCheck('));
  assert.deepEqual(verifyBranding(root).problems, ['Branding drift: ' + rel]);
  assert.deepEqual(applyBranding(root).updated, [rel]);
  assert.equal(read(rel), bundle);
});

test('an unsupported late role target aborts before any runtime patches are written', t => {
  const { root, roam } = makeTempRoot(t);
  const { rel } = roleUiTargets.at(-1);
  writeFileSync(join(roam, rel), 'incompatible version');
  assert.throws(() => applyBranding(root), /Branding assertion failed/);
  assert.deepEqual(restoreBranding(root).restored, []);
  assert.equal(readFileSync(join(roam, 'dist/main.js'), 'utf8'), upstream('dist/main.js'));
});

test('upgrading retires the old session filter now that useWorkspace scopes the list', t => {
  const { root, roam } = makeTempRoot(t);
  const path = join(roam, SESSIONS_HERE);
  const original = upstream(SESSIONS_HERE);
  writeFileSync(path + '.pui-original', original);
  writeFileSync(path, original
    .replace('import { useErrorText,', 'import { useDrawingApp } from "@earendil-works/pi-roam/v1/web/kit";\nimport { useErrorText,')
    .replace('const errorText = useErrorText();', 'const app = useDrawingApp();\n\tconst errorText = useErrorText();')
    .replace('rows.push({ session:', 'if (row.presence.navigationApp && row.presence.navigationApp !== app) continue;\n\t\t\trows.push({ session:')
    .replace('[settled, error, children]', '[settled, error, children, app]'));
  assert.ok(verifyBranding(root).problems.includes('Branding drift: ' + join(SESSIONS_HERE)));
  assert.ok(applyBranding(root).updated.includes(join(SESSIONS_HERE)));
  assert.equal(readFileSync(path, 'utf8'), original);
  assert.ok(verifyBranding(root).ok);
  assert.deepEqual(applyBranding(root).updated, []);
  assert.ok(restoreBranding(root).restored.includes(join(SESSIONS_HERE)));
  assert.equal(existsSync(path + '.pui-original'), false);
  assert.equal(readFileSync(path, 'utf8'), original);
});

test('upgrading reverts the Hero redirect and versioned banners from pristine backups', t => {
  const { root, roam } = makeTempRoot(t);
  const home = join(roam, FIRST_RUN);
  const main = join(roam, 'dist/main.js');
  const originalHome = readFileSync(home, 'utf8');
  const originalMain = readFileSync(main, 'utf8');
  writeFileSync(home + '.pui-original', originalHome);
  writeFileSync(main + '.pui-original', originalMain);
  writeFileSync(home, originalHome.replace('./hero.tsx', './contract.web.ts'));
  writeFileSync(main, originalMain.replaceAll('Pi Roam on ${', 'PUI Roam v1.0.0 on ${'));
  const { problems } = verifyBranding(root);
  assert.ok(problems.includes('Branding drift: ' + join('plugins', 'home', 'first-run.tsx')));
  assert.ok(problems.includes('Branding drift: ' + join('dist', 'main.js')));
  applyBranding(root);
  const gate = appGateTargets.find(target => target.rel === join(FIRST_RUN));
  assert.equal(readFileSync(home, 'utf8'), applyRules(originalHome, gate.rel, gate.rules));
  assert.equal(readFileSync(main, 'utf8').split('PUI Roam on ${').length, 4);
  assert.equal(verifyBranding(root).ok, true);
  assert.deepEqual(applyBranding(root).updated, []);
  restoreBranding(root);
  assert.equal(readFileSync(home, 'utf8'), originalHome);
  assert.equal(readFileSync(main, 'utf8'), originalMain);
});

test('Home keeps the upstream wordmark and fitted phrases, changing only existing product labels', t => {
  const { root, roam } = makeTempRoot(t);
  applyBranding(root);
  const hero = readFileSync(join(roam, 'plugins/home/hero.tsx'), 'utf8');
  assert.equal(hero, upstream('plugins/home/hero.tsx'));
  assert.ok(hero.includes('SYMBOL.map('));
  assert.ok(hero.includes('ROAM_LETTERS.map('));
  assert.ok(hero.includes('useTaglineFit(lockup, line)'));
  for (const rel of CANVASES) {
    assert.equal(readFileSync(join(roam, rel), 'utf8'), upstream(rel).replace('aria-label="Pi Roam"', 'aria-label="PUI Roam"'));
  }
  for (const rel of CATALOGS) {
    assert.equal(readFileSync(join(roam, rel), 'utf8'), upstream(rel).replaceAll('Pi Roam', 'PUI Roam'));
  }
});

test('the composer, sidebar and tour share the 2A Stride logo in the bundle and source builds', async t => {
  const { root, roam } = makeTempRoot(t);
  applyBranding(root);
  const expected = [
    ['#44A579', 3, 1, 0, 0], ['#44A579', 1, 1, 2, 1],
    ['#E48A7A', 1, 1, 0, 1], ['#E48A7A', 2, 1, 0, 2], ['#E48A7A', 1, 1, 0, 3],
    ['#EAB65D', 2, 1, 2, 3],
  ];
  for (const rel of MARK_FILES) {
    // Load the component outside node_modules so Node also handles the source TypeScript.
    const module = join(root, rel.endsWith('.ts') ? 'mark.ts' : 'mark.mjs');
    const content = readFileSync(join(roam, rel), 'utf8');
    writeFileSync(module, content.replace('"react"', JSON.stringify(import.meta.resolve('react'))));
    const { PiMark } = await import(pathToFileURL(module));
    for (const size of [52, 20, 16]) {
      const { props } = PiMark({ size });
      assert.deepEqual([props.width, props.height, props.viewBox], [size, size, '0 0 4 4']);
      assert.deepEqual(props.children.map(({ props: { fill, x, y, width, height } }) =>
        [fill, width, height, x, y]), expected);
    }
  }
});

test('stepped and smooth intro pieces drop into the same 2A Stride cells and colors as the settled mark', async t => {
  const { root, roam } = makeTempRoot(t);
  applyBranding(root);
  const module = join(root, 'intro.ts');
  writeFileSync(module, readFileSync(join(roam, INTRO)));
  const intro = await import(pathToFileURL(module));
  const { frames } = intro.assembly();
  const colors = { G: '#44A579', Y: '#EAB65D', C: '#E48A7A' };
  const expected = new Map();
  ['GGG.', 'C.G.', 'CC..', 'C.YY'].forEach((row, y) => {
    [...row].forEach((c, x) => {
      if (c !== '.') expected.set(`${y + intro.SYMBOL_TOP}:${x + intro.SYMBOL_LEFT}`, colors[c]);
    });
  });
  const css = readFileSync(join(roam, HERO_CSS), 'utf8');
  const fills = new Map([...css.matchAll(/\.symbol \[data-color="(\w+)"\]\s*\{\s*background: (#[0-9A-F]+);/g)]
    .map(([, slot, fill]) => [slot, fill]));
  assert.deepEqual(new Map(intro.SYMBOL.map(([y, x, slot]) =>
    [`${y + intro.SYMBOL_TOP}:${x + intro.SYMBOL_LEFT}`, fills.get(slot)])), expected);
  const landed = new Set(expected.keys());
  const drop = intro.smoothAssembly().stretches.find(stretch => stretch.ms === 260);
  assert.deepEqual(new Set(drop.at(1).blocks.map(({ y, x }) => `${y}:${x}`)), landed);
  assert.deepEqual(new Set(frames.at(-3).cells.keys().map(k => {
    const [y, x] = k.split(':').map(Number);
    return `${y + 1}:${x}`;
  })), landed);
  const painted = new Map();
  const ctx = { fillRect(x, y) { painted.set(`${y}:${x}`, this.fillStyle); } };
  const grid = { left: 0, top: 0, cell: 1 };
  intro.paintCells(ctx, frames.at(-1).cells, grid, {});
  assert.deepEqual(painted, expected);
  painted.clear();
  intro.paintBlocks(ctx, intro.finalMoment().blocks, { ...grid, left: -intro.lockup().shift }, {});
  assert.deepEqual(painted, expected);
});

test('file-based OpenCode Go plan reads require a managed key-only provider', async t => {
  const { BACKGROUND_CONTEXT: ctx } = await import('@earendil-works/pi-roam/v1');
  const { testServer, owner } = await import('@earendil-works/pi-roam/v1/testing');
  const { Usage } = await import('../plugins/pui-usage/contract.ts');
  const { root, roam } = makeTempRoot(t);
  const builtIn = join(root, 'built-in');
  cpSync(resolve(import.meta.dirname, '../node_modules/@earendil-works/pi-roam/plugins'), builtIn, { recursive: true });
  const contract = join(builtIn, 'providers', 'contract.server.ts');
  writeFileSync(contract, upstream(PROVIDERS));
  // Real provider discovery, configuration, model binding and auth. No network or real sign-in.
  const fixture = 'synthetic-only';
  let requests = 0;
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests++;
    assert.equal(url, 'https://opencode.ai/zen/go/v1/usage');
    assert.equal(options.redirect, 'error');
    assert.ok(options.headers.authorization === 'Bearer ' + fixture);
    return Response.json({ usage: { rolling: { percent: 12 }, weekly: { percent: 24 }, monthly: { percent: 36 } } });
  });
  async function read(extra) {
    const dataDir = mkdtempSync(join(root, 'data-'));
    cpSync(resolve(import.meta.dirname, '../plugins/pui-usage'), join(dataDir, 'plugins', 'pui-usage'), { recursive: true });
    writeFileSync(join(dataDir, 'models.json'), JSON.stringify({ providers: { 'opencode-go': { apiKey: fixture, ...extra } } }));
    const server = await testServer({ builtIn, dataDir }, ctx);
    try {
      const client = await server.client(await owner(server, ctx), ctx);
      return await client.root(async context => {
        const usage = await context.get(Usage, {});
        await usage.refresh({}, context);
        assert.equal(usage.plans.value.length, 1);
        return usage.plans.value[0];
      }, ctx);
    } finally {
      await server.close(ctx);
    }
  }
  assert.equal((await read({})).problem, 'configured');
  applyBranding(root);
  writeFileSync(contract, readFileSync(join(roam, PROVIDERS)));
  for (const extra of [{ baseUrl: 'https://example.invalid' }, { headers: { extra: 'fixture' } }, { modelOverrides: {} }]) {
    assert.equal((await read(extra)).problem, 'configured');
  }
  assert.equal(requests, 0);
  const plan = await read({});
  assert.deepEqual(plan.windows.map(w => w.usedPercent), [12, 24, 36]);
  assert.equal(requests, 1);
});

test('the optional goals strip shares the composer header without replacing its notices or send path', t => {
  const { root, roam } = makeTempRoot(t);
  const rel = 'plugins/transcript/session-composer.tsx';
  applyBranding(root);
  const file = join(roam, rel);
  const source = readFileSync(file, 'utf8');
  assert.equal(source.match(/name: "pui\.goals\.strip-v1"/g)?.length, 1);
  assert.ok(source.includes('header={GoalStrip === undefined ? header : <>{header}<GoalStrip session={session} conversation={conversation} send={send} /></>}'));
  assert.ok(source.includes('send={send}'));
  assert.equal(readFileSync(file + '.pui-original', 'utf8'), upstream(rel));
});

test('the optional cost hook keeps the native trigger, cost detail and fallback', t => {
  const { root, roam } = makeTempRoot(t);
  const file = join(roam, FIGURES);
  const original = upstream(FIGURES);
  applyBranding(root);
  const source = readFileSync(file, 'utf8');
  assert.match(source, /name: "local\.usage\.cost-v1"/);
  assert.ok(source.includes('Extension === undefined ? render() : <Extension session={session} conversation={conversation} render={render} />'));
  assert.equal(source.match(/<CostDetail /g)?.length, 1);
  assert.ok(source.includes('{extra?.detail}<CostDetail '));
  assert.ok(source.endsWith(original.slice(original.indexOf('function shareOf('))));
  assert.equal(readFileSync(file + '.pui-original', 'utf8'), original);
});

test('native subagent discovery and child prompts agree with explicit PUI profiles', t => {
  const { root, roam } = makeTempRoot(t);
  applyBranding(root);
  const [tool, namespace, ...prompts] = PROFILE_FILES.map(rel => readFileSync(join(roam, rel), 'utf8'));
  assert.match(tool, /const SpawnArgs = obj\(\{[^}]*profile: described\(str/);
  assert.match(tool, /name: "dead-code-auth", profile: "explorer"/);
  assert.match(tool, /await tx\.forkConversation[^;]+;\s*\(await tx\.doc\(ProfileDoc, child\.id\)\)\.profile = args\.profile\.toLowerCase\(\);\s*const first:/);
  assert.match(tool, /profile: union\(\[str\(\), nul\(\)\]\)/);
  assert.doesNotMatch(tool, /all of yours|its model, location or tools|Promise\.all\(dirs/);
  const instructions = namespace.match(/instructions:\s*"([^"]+)"/)[1];
  assert.ok(instructions.length <= 400);
  assert.match(instructions, /profile/);
  assert.match(instructions, /background/);
  assert.doesNotMatch(namespace, /end your turn|Promise\.all fan-out/);
  for (const sender of prompts.slice(0, 2)) {
    assert.match(sender, /QUESTION:/);
    assert.match(sender, /reply/);
    assert.doesNotMatch(sender, /for questions and notes/);
  }
  for (const configure of prompts.slice(2)) {
    assert.match(configure, /Subagents cannot configure/);
    assert.doesNotMatch(configure, /as a subagent, only your own|as a subagent: the main agent/);
  }
});

test('foreground spawn and send register durable recovery alongside the carrier', t => {
  const { root, roam } = makeTempRoot(t);
  applyBranding(root);
  const read = name => readFileSync(join(roam, 'plugins/subagents', name + '.ts'), 'utf8');
  assert.match(read('worker'), /tasks: \[Anchor, Carrier, WaitRecovery\]/);
  assert.match(read('tasks'), /policy: "allSettled"/);
  const tool = read('tool');
  assert.doesNotMatch(tool, /nothing is reported to you/);
  assert.equal(tool.match(/If a restart interrupts the wait/g).length, 2);
  assert.match(tool, /await watchWait\(tx, api, carrier, first\)/);
  assert.match(tool, /await watchWait\(tx, api, carrier, input\)/);
});

test('managed runtime drift is detected, repaired and reversible', t => {
  const { root, roam } = makeTempRoot(t);
  applyBranding(root);
  for (const rel of PATCHED) {
    const path = join(roam, rel);
    writeFileSync(path, upstream(rel));
    assert.ok(verifyBranding(root).problems.some(p => p.includes(join(rel))));
    assert.deepEqual(applyBranding(root).updated, [join(rel)]);
  }
  restoreBranding(root);
  for (const rel of PATCHED) assert.equal(readFileSync(join(roam, rel), 'utf8'), upstream(rel));
});

test('applyBranding fails loudly on assertion mismatch without leaving backups', t => {
  const { root: workerRoot, roam: workerRoam } = makeTempRoot(t);
  const worker = join(workerRoam, 'dist/worker.js');
  writeFileSync(worker, upstream('dist/worker.js').replace('function withRequestInvocation(', 'function renamedInvocation('));
  assert.throws(() => applyBranding(workerRoot), /Branding assertion failed.*worker\.js/);
  assert.equal(existsSync(worker + '.pui-original'), false);

  const { root, roam } = makeTempRoot(t);
  writeFileSync(join(roam, 'dist/src/server.js'), 'const t = "<title>Changed</title>";\n');
  assert.throws(() => applyBranding(root), /Branding assertion failed/);
  assert.equal(existsSync(join(roam, 'dist/src/server.js.pui-original')), false);

  const { root: homeRoot, roam: homeRoam } = makeTempRoot(t);
  writeFileSync(join(homeRoam, FIRST_RUN), 'import { Other } from "./other.tsx";\n');
  assert.throws(() => applyBranding(homeRoot), /Branding assertion failed.*first-run\.tsx/);
  assert.equal(existsSync(join(homeRoam, 'plugins/home/first-run.tsx.pui-original')), false);

  const { root: providerRoot, roam: providerRoam } = makeTempRoot(t);
  const providers = join(providerRoam, PROVIDERS);
  writeFileSync(providers, upstream(PROVIDERS).replace('export { AccountCatalog,', 'export { NewCatalog,'));
  assert.throws(() => applyBranding(providerRoot), /Branding assertion failed.*contract\.server\.ts/);
  assert.equal(existsSync(providers + '.pui-original'), false);

  const { root: costRoot, roam: costRoam } = makeTempRoot(t);
  const figures = join(costRoam, FIGURES);
  writeFileSync(figures, upstream(FIGURES).replace('<CostDetail ', '<NewDetail '));
  assert.throws(() => applyBranding(costRoot), /Branding assertion failed.*figures\.tsx/);
  assert.equal(existsSync(figures + '.pui-original'), false);
});

test('model visibility filters picker, commands, mentions and fallback while preserving the current model', async t => {
  const { root, roam } = makeTempRoot(t);
  applyBranding(root);
  const source = rel => readFileSync(join(roam, rel), 'utf8');
  // Exercise the actual patched selection functions outside node_modules so Node loads their TypeScript.
  const load = async (name, body) => {
    const file = join(root, name);
    writeFileSync(file, body);
    return import(pathToFileURL(file));
  };
  writeFileSync(join(root, 'search.ts'), upstream('plugins/providers/search.ts'));
  const { listedProviders, rankedModels } = await load('model-list.ts', source('plugins/providers/model-list.ts'));
  const mention = source('plugins/providers/model-mention-web.ts');
  const { matchingModels } = await load('mentions.ts', [
    `import { rankLabel } from ${JSON.stringify(import.meta.resolve('@earendil-works/pi-roam/v1/mentions'))};`,
    'import { byName } from "./model-list.ts";',
    mention.slice(mention.indexOf('const MATCH_MIN'), mention.indexOf('function ModelSource')),
    mention.slice(mention.indexOf('export function matchingModels'), mention.indexOf('const THINKING_LABEL')),
  ].join('\n'));
  const models = [{ model: 'hidden', name: 'Hidden' }, { model: 'visible', name: 'Visible' }];
  const row = { provider: 'a', name: 'Account', providerName: 'Example', models };
  const shown = [{ ...row, puiVisible: [models[1]] }];
  const none = [{ ...row, puiVisible: [] }];
  const prior = listedProviders([row]);
  assert.equal(prior[0].models.length, 2);
  const groups = listedProviders(shown, prior);
  assert.deepEqual(groups[0].models.map(item => item.info.model), ['visible']);
  assert.deepEqual(rankedModels(groups, 'hidden'), []);
  assert.deepEqual(listedProviders(none, groups), []);
  assert.deepEqual(matchingModels(shown, '').map(item => item.subject.model), ['visible']);
  assert.deepEqual(matchingModels(shown, 'hidden'), []);
  for (const [dir, ext] of [['plugins/providers', 'ts'], ['dist/plugins/providers', 'js']]) {
    const { firstOffered } = await load(`first.${ext}`, source(`${dir}/first-offered.${ext}`));
    const { modelOffer } = await load(`offer.${ext}`, source(`${dir}/model-offer.${ext}`));
    assert.equal(firstOffered([row]).model, 'hidden');
    assert.equal(firstOffered(shown).model, 'visible');
    assert.equal(firstOffered(none), null);
    assert.equal(modelOffer(none, null), 'none');
    assert.equal(modelOffer(none, { provider: 'a', model: 'hidden' }), 'offered');
  }
});

test('hidden current choices cannot be saved as defaults and project creation follows model readiness', async t => {
  const { root, roam } = makeTempRoot(t);
  applyBranding(root);
  const source = file => readFileSync(join(roam, 'plugins', file), 'utf8');
  const project = source('coding/project-make.tsx');
  assert.match(project, /nearest.kind === "loading" \|\| held.kind === "loading"/);
  assert.match(project, /\[nearest, held.kind, location, shownModel, priv, policy, t\]/);
  const chosen = { provider: 'account', model: 'first', thinking: 'medium' };
  const row = { provider: 'account', models: [{ model: 'first' }, { model: 'second' }] };
  for (const file of ['transcript/session-composer.tsx', 'coding/start-composer.tsx']) {
    const command = source(file).match(/<MakeDefaultCommand models=\{\w+\} value=\{([\s\S]*?)\} workspace=/);
    assert.ok(command, file);
    const module = join(root, file.split('/')[0] + '.mjs');
    writeFileSync(module, `export function offered(models, shownModel) {
      const shownModels = models, choice = { chosen: shownModel };
      return ${command[1]};
    }`);
    const { offered } = await import(pathToFileURL(module));
    assert.equal(offered(undefined, chosen), null);
    assert.equal(offered([row], chosen), chosen);
    assert.equal(offered([{ ...row, puiVisible: [row.models[1]] }], chosen), null);
    assert.equal(offered([{ ...row, puiVisible: [row.models[0]] }], chosen), chosen);
  }
});

test('an open default confirmation follows live visibility for its original model', async t => {
  const { root, roam } = makeTempRoot(t);
  applyBranding(root);
  const page = readFileSync(join(roam, 'plugins/sessions/defaults-commands.tsx'), 'utf8');
  assert.match(page, /<MakeDefaultPage workspace=\{workspace\}/);
  const guard = page.match(/function MakeDefaultPage\(props: .*\) \{\n([\s\S]*?)\n\treturn \(/);
  assert.ok(guard);
  const module = join(root, 'confirmation.mjs');
  writeFileSync(module, `export function confirm(props, useSessionModels) {
    ${guard[1]}
    return props.write({ model: props.model });
  }`);
  const { confirm } = await import(pathToFileURL(module));
  const model = { provider: 'a', model: 'first' };
  const props = { workspace: 'here', model, write: value => value.model };
  const row = { provider: 'a', models: [model] };
  let offered = { kind: 'loading' };
  const show = () => confirm(props, (place, mode) => {
    assert.equal(place, 'here');
    assert.equal(mode, 'new');
    return offered;
  });
  assert.equal(show(), null);
  offered = { kind: 'ready', rows: [row] };
  assert.equal(show(), model);
  offered.rows = [{ ...row, puiVisible: [] }, { ...row, provider: 'b' }];
  assert.equal(show(), null);
  offered.rows = [row];
  assert.equal(show(), model);
});

test('new defaults show and submit the same choice as model visibility changes', async t => {
  const { root, roam } = makeTempRoot(t);
  applyBranding(root);
  const page = readFileSync(join(roam, 'plugins/sessions/defaults-form.tsx'), 'utf8');
  const form = page.slice(page.indexOf('function MakeForm('), page.indexOf('export const DEFAULTS'));
  const body = form.match(/opensWith: value.opensWith,\s*\}\)\);([\s\S]*?)\n\treturn \(/);
  const shown = form.match(/value=\{(\w+)\}/);
  assert.ok(body && shown);
  const module = join(root, 'form.mjs');
  writeFileSync(module, `export function create(defaults, useSessionModels) {
    let state;
    const workspace = 'here', onState = value => { state = value; };
    const useMakeState = (send, read) => send(read());
    ${body[1]}
    return { state, shown: ${shown[1]} };
  }`);
  const { create } = await import(pathToFileURL(module));
  const model = { provider: 'a', model: 'first' };
  const defaults = { model, shared: false, location: null };
  const row = { provider: 'a', models: [model] };
  const render = rows => create(defaults, () => rows ? { kind: 'ready', rows } : { kind: 'loading' });
  assert.equal(render().state.kind, 'waiting');
  for (const [rows, expected] of [[[row], model], [[{ ...row, puiVisible: [] }], null], [[row], model]]) {
    const { state, shown } = render(rows);
    assert.deepEqual(shown, { ...defaults, model: expected });
    assert.deepEqual(state, { kind: 'ready', input: { defaults: shown } });
  }
  assert.equal(defaults.model, model);
});
