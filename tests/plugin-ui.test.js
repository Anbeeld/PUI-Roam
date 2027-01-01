import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createLanguage } from '@earendil-works/pi-roam/v1';
import { goalSuggestions } from '../plugins/pui-goals/suggestions.ts';
import { confirmation } from '../plugins/pi-roam-user-recovery/confirmation.ts';
import { linkOrigin } from '../plugins/pi-roam-user-recovery/server.ts';

const locales = ['de', 'en', 'es', 'fr', 'ja', 'ko', 'ru', 'zh-Hans', 'zh-Hant'];
for (const plugin of ['pui-goals', 'pui-native', 'pui-model-visibility', 'pi-roam-user-recovery', 'pui-updates']) {
  test(plugin + ' has complete UI catalogs in every supported language', async () => {
    const { messages } = await import('../plugins/' + plugin + (plugin === 'pui-updates' ? '/plugin.ts' : '/messages.ts'));
    const catalogs = new Map(messages.translations.map(item => [item.locale, item.messages]));
    assert.deepEqual([...catalogs.keys()].sort(), locales);
    const english = catalogs.get('en');
    for (const [locale, catalog] of catalogs) {
      assert.deepEqual(Object.keys(catalog).sort(), Object.keys(english).sort(), locale);
      for (const [key, value] of Object.entries(catalog)) {
        assert.equal(typeof value, typeof english[key], locale + '.' + key);
        if (typeof value === 'string') assert.ok(value.trim(), locale + '.' + key);
        else assert.equal(value.length, english[key].length, locale + '.' + key);
      }
    }
  });
}

test('goal hints use translated copy without altering slash commands', async () => {
  const { messages } = await import('../plugins/pui-goals/messages.ts');
  const ru = messages.in(createLanguage('ru', { catalogs: new Map() }, assert.fail));
  const [item] = goalSuggestions('pause', ru);
  assert.equal(item.insert, '/goal pause');
  assert.match(item.hint, /^Приостановить/);
});

test('recovery confirmation follows browser languages before sign-in', () => {
  for (const locale of locales) {
    const page = confirmation('nonce', locale);
    assert.ok(page.includes('<html lang="' + locale + '">'));
    const [, script] = page.match(/<script nonce="nonce">([\s\S]+)<\/script>/);
    assert.doesNotThrow(() => new Function(script));
  }
  assert.match(confirmation('nonce', 'it, ru-RU;q=0.9, en;q=0.3'), /<html lang="ru">/);
  assert.match(confirmation('nonce', 'zh-TW'), /<html lang="zh-Hant">/);
  assert.match(confirmation('nonce', 'ru;q=0, en'), /Sign in to Pi/);
  assert.doesNotMatch(confirmation('nonce', '"><script>'), /"><script>/);
});

test('recovery errors carry message data and activity labels translate', async () => {
  assert.throws(() => linkOrigin('bad', new Set()), error => error.details?.message?.key === 'invalidOrigin');
  const { messages } = await import('../plugins/pi-roam-user-recovery/messages.ts');
  const ru = messages.in(createLanguage('ru', { catalogs: new Map() }, assert.fail));
  assert.match(ru('count', 21), /21 активный вход/);
  assert.match(ru('count', 12), /12 активных входов/);
  assert.doesNotMatch(ru('event', 'revoked', 1234), /revoked/);
});

for (const [prop, key] of [['copiedLabel', 'copied'], ['errorLabel', 'copyError']]) {
  test('recovery link copy feedback localizes ' + prop, async () => {
    const page = readFileSync(new URL('../plugins/pi-roam-user-recovery/web.tsx', import.meta.url), 'utf8');
    const button = page.match(/<CopyButton\b[^>]*>/)[0];
    assert.ok(button.includes(prop + '={t("' + key + '")}'));
    const { catalogs } = await import('../plugins/pi-roam-user-recovery/messages.ts');
    for (const locale of locales) {
      assert.ok(catalogs[locale][key].trim());
      if (locale !== 'en') assert.notEqual(catalogs[locale][key], catalogs.en[key]);
    }
  });
}

test('new recovery sign-ins use the localized browser name and provider title', () => {
  const server = readFileSync(new URL('../plugins/pi-roam-user-recovery/server.ts', import.meta.url), 'utf8');
  assert.match(server, /sessions\.issue\(\{[^}]*label: "", kind: "browser"/);
  assert.match(server, /title: messages\.message\("recovery"\)/);
});
