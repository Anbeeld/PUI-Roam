import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { transformSync } from 'esbuild';
import { Translations } from '@earendil-works/pi-roam/v1';
import { PluginTexts } from '@earendil-works/pi-roam/v1/web';
import { sources } from '../node_modules/@earendil-works/pi-roam/plugins/translations/sources.ts';
import managed from '../plugins/pui-translations/web.ts';
import { applyRules } from '../scripts/branding.js';
import { roleUiTargets } from '../scripts/role-ui.js';
import { catalogSource, translationTargets } from '../scripts/ui-translations.js';
import { projectWebTargets } from '../scripts/project-web.js';
import { appRoleUiTargets } from '../scripts/app-role-ui.js';
import { providerAppUiTargets } from '../scripts/provider-app-ui.js';
import { appNavigationSettingsTargets } from '../scripts/app-navigation-settings.js';
import { appBoundaryUiTargets } from '../scripts/app-boundary-ui.js';
import { appTransferUiTargets } from '../scripts/app-transfer-ui.js';

const roam = join(import.meta.dirname, '../node_modules/@earendil-works/pi-roam');
const plugins = join(import.meta.dirname, '../plugins');
const locales = ['de', 'es', 'fr', 'ja', 'ko', 'ru', 'zh-Hans', 'zh-Hant'];

// Load the patched English messages and the built-in facet without touching the installation.
const targets = [...roleUiTargets, ...translationTargets, ...projectWebTargets, ...appRoleUiTargets,
  ...providerAppUiTargets, ...appNavigationSettingsTargets, ...appBoundaryUiTargets, ...appTransferUiTargets];

async function patched(file) {
  const path = join(roam, file);
  const url = pathToFileURL(path).href;
  const original = readFileSync(existsSync(path + '.pui-original') ? path + '.pui-original' : path, 'utf8');
  const rules = targets.filter(t => join(t.rel) === join(file)).flatMap(t => t.rules);
  const { code } = transformSync(applyRules(original, file, rules), { loader: 'ts', format: 'esm' });
  const hook = registerHooks({
    load(id, context, next) {
      return id === url ? { shortCircuit: true, format: 'module', source: code } : next(id, context);
    },
  });
  try {
    return await import(url);
  } finally {
    hook.deregister();
  }
}

const { default: builtIn } = await patched('plugins/translations/web.ts');
const entries = new Map();
for (const facet of [builtIn, managed]) {
  facet.setup({}, { contribute(key, values) { entries.set(key, [...(entries.get(key) ?? []), ...values]); } });
}

test('the installed Russian runtime additions stay in sync with the overlay', () => {
  const file = join(plugins, 'pui-translations/runtime.ts');
  assert.ok(existsSync(file), 'missing Russian runtime additions');
  assert.ok(readFileSync(file, 'utf8').replaceAll('\r\n', '\n').includes(catalogSource('ru')));
});

test('all languages register exactly one complete catalog per patched namespace', async () => {
  const english = new Map();
  for (const { file, messages } of sources) {
    let source = messages;
    if (targets.some(t => join(t.rel) === join(file))) {
      const module = await patched(file);
      source = module.messages ?? module.page;
    }
    english.set(source.namespace, source.translations[0].messages);
  }
  assert.equal(english.size, 41);
  assert.equal([...english.values()].reduce((n, catalog) => n + Object.keys(catalog).length, 0), 3537);
  const catalogs = entries.get(Translations);
  assert.deepEqual([...new Set(catalogs.map(c => c.locale))].sort(), locales);
  for (const locale of locales) {
    const byLanguage = catalogs.filter(c => c.locale === locale);
    assert.deepEqual(byLanguage.map(c => c.namespace).sort(), [...english.keys()].sort());
    for (const { namespace, messages } of byLanguage) {
      const expected = english.get(namespace);
      assert.deepEqual(Object.keys(messages).sort(), Object.keys(expected).sort(), locale + ' ' + namespace);
      for (const [key, value] of Object.entries(messages)) {
        const label = locale + ' ' + namespace + '.' + key;
        assert.equal(typeof value, typeof expected[key], label);
        if (typeof value === 'string') assert.ok(value.trim(), label);
      }
    }
  }
});

test('every built-in and managed plugin has one title and description per language', () => {
  const names = [join(roam, 'plugins'), plugins].flatMap(root =>
    readdirSync(root, { withFileTypes: true }).filter(entry => entry.isDirectory())
      .map(entry => JSON.parse(readFileSync(join(root, entry.name, 'plugin.json'))).name)).sort();
  assert.equal(names.length, 57);
  for (const locale of locales) {
    const texts = entries.get(PluginTexts).filter(entry => entry.locale === locale)
      .flatMap(entry => Object.entries(entry.plugins));
    assert.deepEqual(texts.map(([name]) => name).sort(), names, locale);
    for (const [name, { title, description }] of texts) {
      assert.ok(title?.trim() && description?.trim(), locale + ' ' + name);
    }
  }
});
