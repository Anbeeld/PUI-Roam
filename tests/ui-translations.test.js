import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { transformSync } from 'esbuild';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import * as api from '@earendil-works/pi-roam/v1';
import { applyRules } from '../scripts/branding.js';
import { visibilityTargets } from '../scripts/model-visibility.js';
import { translationTargets, catalogSource } from '../scripts/ui-translations.js';
import { roleUiTargets } from '../scripts/role-ui.js';
import { projectWebTargets } from '../scripts/project-web.js';
import { appRoleUiTargets } from '../scripts/app-role-ui.js';
import { appTransferTargets } from '../scripts/app-transfer.js';
import { appTransferUiTargets } from '../scripts/app-transfer-ui.js';
import { providerAppUiTargets } from '../scripts/provider-app-ui.js';
import { appNavigationSettingsTargets } from '../scripts/app-navigation-settings.js';
import { appBoundaryUiTargets } from '../scripts/app-boundary-ui.js';

const root = resolve(import.meta.dirname, '../node_modules/@earendil-works/pi-roam/plugins');
const targets = [...visibilityTargets, ...roleUiTargets, ...translationTargets, ...projectWebTargets, ...appRoleUiTargets, ...providerAppUiTargets,
  ...appNavigationSettingsTargets, ...appBoundaryUiTargets, ...appTransferUiTargets];

function original(file) {
  const path = resolve(root, file);
  return readFileSync(existsSync(path + '.pui-original') ? path + '.pui-original' : path, 'utf8');
}

function patched(file, patches = targets) {
  const rel = join('plugins', file);
  return applyRules(original(file), rel, patches.filter(t => join(t.rel) === rel).flatMap(t => t.rules));
}

function load(source, imports) {
  const { code } = transformSync(source, { loader: 'ts', format: 'cjs' });
  const module = {};
  Function('module', 'require', code)(module, id => imports[id] ?? assert.fail(id));
  return module.exports;
}

test('project settings, temporary access and role names use catalogs', () => {
  assert.match(patched('things/workspace-settings.tsx'), /label=\{t\("projectDefaults"\)\}/);
  assert.match(patched('coding/project-make.tsx'), /label=\{t\("projectPrivate"\)\}/);
  assert.match(patched('things/request-actions.tsx'), /t\("temporaryReaders", readers\)/);
  assert.doesNotMatch(patched('things/request-card.tsx'), /Revoke if still active|This grant has ended/);
  assert.doesNotMatch(patched('coding/session-elevated.tsx'), /viewer: "Viewer"/);
  assert.match(patched('things/web.tsx'), /t\("temporaryRoleTitle", t\(RUNG_WORD\[role\]\)\)/);
  assert.match(patched('transcript/request-entries.tsx'), /key: "temporaryRoleTitle"/);
});

test('temporary access labels localize the generated agent designation and preserve session names', async () => {
  const { catalog } = await import(pathToFileURL(join(root, 'translations/catalogs/es/things-page.ts')));
  const objects = original('../dist/src/things/request-objects.js');
  const projection = objects.slice(objects.indexOf('async function projectRequest('), objects.indexOf('async function mayReadTranscript('));
  const projectRequest = Function(projection + '\nreturn projectRequest;')();
  const source = patched('things/request-card.tsx');
  const sheet = source.slice(source.indexOf('function RequestSheetView('), source.indexOf('function RoleDecision('));
  const { code } = transformSync(sheet.replace('export function IssuedGrants', 'function IssuedGrants'), { loader: 'tsx' });
  const t = (key, ...params) => {
    const entry = catalog.messages[key];
    return typeof entry === 'function' ? entry(...params) : entry;
  };
  const wrapper = ({ children }) => children;
  const bindings = {
    React, page: {}, useMessages: () => ({ t }), styles: {},
    Stack: wrapper, Text: wrapper, Heading: wrapper, AskRole: { name: 'role' }, AskElevation: { name: 'admin' },
    PuiElevations: { viewer: { name: 'viewer' }, participant: { name: 'participant' }, editor: { name: 'editor' } },
    sheetStatus: () => 'open', RoleDecision: () => null, ElevationDecision: () => null,
  };
  const Sheet = Function(...Object.keys(bindings), code + '\nreturn RequestSheetView;')(...Object.values(bindings));
  const render = async (row, readable = true) => {
    const shown = await projectRequest({ type: 'viewer', available: true, place: 'Global', ...row }, async () => readable);
    assert.ok(!('askingSession' in shown));
    const state = { shown, supported: true, renderDescription: () => ' | ', renderForm: () => null };
    return renderToStaticMarkup(React.createElement(Sheet, { state }));
  };
  const visible = { asker: "Demo's agent", askingSession: 'session' };
  const linked = { ...visible, conversation: { session: 'session' } };
  for (const type of ['viewer', 'participant', 'editor', 'role', 'admin']) {
    assert.match(await render({ ...visible, type }), /^<header>Agente \(Demo\) · Global \| .*Agente \(Demo\)/);
  }
  assert.equal(await render(linked), '<header>Agente · Global | Recibe el rol: Agente (Demo) · Global</header>');
  const hidden = '<header>Agente · Global | Recibe el rol: agente (nombre de sesión no disponible) · Global</header>';
  assert.equal(await render(linked, false), hidden);
  assert.equal(await render({ asker: 'Agent' }), hidden);
  assert.match(await render({ ...visible, asker: "Demo's agent's agent" }), /Agente \(Demo&#x27;s agent\)/);
  assert.equal(await render({ ...visible, available: false }), '<header>Agente (Demo) · Global | </header>');
  assert.equal(await render({ type: 'other', asker: "Demo's agent" }), '<header>Demo&#x27;s agent · Global | </header>');
  assert.equal(await render({ type: 'other', asker: 'Agent' }), '<header>Agent · Global | </header>');
});

test('server refusals supply message data for translation without changing the diagnostic', () => {
  const store = appTransferTargets.find(t => t.rel === join('dist', 'src', 'things', 'store.js'));
  const code = store.rules.find(rule => rule.from === 'const writeRequest =').to;
  const factory = code.slice(code.indexOf('function transferService'), code.indexOf(')({store:'));
  const service = Function('return (' + factory + ')')()({ invalid: api.invalid });
  assert.throws(() => service.confirm({ revision: 'expired' }), error => {
    assert.equal(error.code, 'invalid');
    assert.equal(error.message, 'The transfer changed. Review access again.');
    assert.deepEqual(error.details.message, { namespace: 'pi.things.page', key: 'transferStale', params: [] });
    return true;
  });
});

test('the registered translations cover every changed runtime message in all eight languages', async () => {
  const { languages } = await import(pathToFileURL(join(root, 'translations/languages.ts')));
  const web = load(patched('translations/web.ts', translationTargets), {
    '@earendil-works/pi-roam/v1': { ...api, defineFacet: f => f },
    '@earendil-works/pi-roam/v1/web': {}, './languages.ts': { languages },
  });
  let catalogs;
  web.default(null, { contribute(registry, values) { if (registry === api.Translations) catalogs = values; } });
  const ru = load('import { formatTime, formatNumber } from "@earendil-works/pi-roam/v1"; export const ru=' + catalogSource('ru'),
    { '@earendil-works/pi-roam/v1': api }).ru;
  for (const [plugin, file] of [['things', 'page-messages'], ['transcript', 'messages'], ['coding', 'messages'], ['harness', 'messages']]) {
    const path = plugin + '/' + file + '.ts';
    const imports = {
      '@earendil-works/pi-roam/v1': api,
      './plugin.ts': { [plugin + 'Plugin']: api.plugin('pi.' + plugin) },
    };
    const catalog = source => {
      const exports = load(source, imports);
      return (exports.messages ?? exports.page).translations[0];
    };
    const before = catalog(original(path)).messages;
    const { namespace, messages } = catalog(patched(path));
    const keys = Object.keys(messages).filter(key => !(key in before) || String(before[key]) !== String(messages[key]));
    assert.ok(keys.length, namespace);
    assert.deepEqual(Object.keys(ru[namespace]).sort(), keys.sort(), namespace);
    for (const locale of ['de','es','fr','ja','ko','zh-Hans','zh-Hant','ru']) {
      const translated = locale === 'ru' ? ru[namespace] : catalogs.find(c => c.namespace === namespace && c.locale === locale).messages;
      for (const key of keys) {
        const label = locale + ' ' + namespace + '.' + key;
        const value = translated[key];
        assert.equal(typeof value, typeof messages[key], label);
        if (typeof value === 'function') {
          assert.equal(value.length, messages[key].length, label);
          assert.ok(value(...Array(value.length).fill(1234)).trim(), label);
        } else assert.ok(value.trim(), label);
      }
    }
  }
});
