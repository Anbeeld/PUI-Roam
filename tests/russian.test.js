import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const roam = join(import.meta.dirname, '../node_modules/@earendil-works/pi-roam');
const plugins = join(roam, 'plugins');
const managed = join(import.meta.dirname, '../plugins/pui-translations');

test('Russian covers every stock Pi Roam message and plugin description', async () => {
  assert.ok(existsSync(join(managed, 'plugin.json')), 'missing managed Russian translation plugin');
  // Compare stock catalogs even when setup has extended the installed English sources.
  const dist = pathToFileURL(join(roam, 'dist') + '/').href;
  const hook = registerHooks({
    load(url, context, next) {
      if (url.startsWith(dist) && url.endsWith('.js')) {
        const backup = fileURLToPath(url) + '.pui-original';
        if (existsSync(backup)) return { shortCircuit: true, format: 'module', source: readFileSync(backup, 'utf8') };
      }
      return next(url, context);
    },
  });
  const { sources, untranslated } = await import('../node_modules/@earendil-works/pi-roam/plugins/translations/sources.ts')
    .finally(() => hook.deregister());
  const { russian } = await import('../plugins/pui-translations/catalogs/ru.ts');
  const { catalogs, pluginTexts } = russian;
  assert.deepEqual(untranslated(catalogs).map(({ source, key }) => [source.catalog, key]), []);
  assert.equal(catalogs.length, sources.length);
  for (const { messages } of sources) {
    const translation = catalogs.find(c => c.namespace === messages.namespace);
    assert.equal(translation.locale, 'ru');
    const english = messages.translations[0].messages;
    assert.deepEqual(Object.keys(translation.messages).sort(), Object.keys(english).sort());
    for (const [key, value] of Object.entries(english)) {
      if (typeof value === 'function') {
        assert.equal(translation.messages[key].length, value.length, `${messages.namespace}.${key}`);
      }
    }
  }
  const names = readdirSync(plugins, { withFileTypes: true })
    .filter(entry => entry.isDirectory())
    .map(entry => JSON.parse(readFileSync(join(plugins, entry.name, 'plugin.json'))).name);
  assert.equal(pluginTexts.locale, 'ru');
  assert.deepEqual(Object.keys(pluginTexts.plugins).sort(), names.sort());
  for (const name of names) {
    assert.ok(pluginTexts.plugins[name].title.trim(), name);
    assert.ok(pluginTexts.plugins[name].description.trim(), name);
  }
});

test('the managed web facet contributes Russian messages and plugin texts', async () => {
  const { Translations } = await import('@earendil-works/pi-roam/v1');
  const { PluginTexts } = await import('@earendil-works/pi-roam/v1/web');
  const { default: web } = await import('../plugins/pui-translations/web.ts');
  const entries = new Map();
  web.setup({}, { contribute(key, values) { entries.set(key, [...(entries.get(key) ?? []), ...values]); } });
  const widgets = entries.get(Translations).find(c => c.locale === 'ru' && c.namespace === 'pi.html-widgets');
  assert.deepEqual([1, 3, 11, 21].map(n => widgets.messages.errors(n)), ['1 ошибка', '3 ошибки', '11 ошибок', '21 ошибка']);
  assert.ok(entries.get(PluginTexts).some(c => c.locale === 'ru' && c.plugins['pi.transcript']?.title));
});
