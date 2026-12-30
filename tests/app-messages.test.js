import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { HostProvider } from '@earendil-works/chord/react';
import { applyRules } from '../scripts/branding.js';
import { appGateTargets } from '../scripts/app-gate.js';
import { appMessagesTargets } from '../scripts/app-messages.js';

test('the dictionary overlay also preserves the stock useRegistry export', () => {
  const rel = join('dist', 'src', 'api', 'v1', 'web.js');
  const { rules } = appMessagesTargets.find(target => target.rel === rel);
  const file = join(import.meta.dirname, '../node_modules/@earendil-works/pi-roam', rel);
  const pristine = existsSync(file + '.pui-original') ? file + '.pui-original' : file;
  const web = applyRules(readFileSync(pristine, 'utf8'), rel, rules);
  assert.ok(web.includes('export { useMessages } from "../../things/texts.js"'));
  assert.ok(web.includes('useHost, useRegistry, useWatch'));
});

// Load the installed web API with the same ordered overlays as the page bundle.
const sources = new Map();
for (const { rel, rules } of [...appGateTargets, ...appMessagesTargets]) {
  if (!rel.startsWith('dist')) continue;
  const path = join(import.meta.dirname, '../node_modules/@earendil-works/pi-roam', rel);
  const url = pathToFileURL(realpathSync(path)).href;
  const pristine = existsSync(path + '.pui-original') ? path + '.pui-original' : path;
  sources.set(url, applyRules(sources.get(url) ?? readFileSync(pristine, 'utf8'), rel, rules));
}
const hook = registerHooks({
  load: (url, context, next) => sources.has(url)
    ? { shortCircuit: true, format: 'module', source: sources.get(url) }
    : next(url, context),
});
const { appView, useMessages, useMessageText } = await import('@earendil-works/pi-roam/v1/web');
const { createLanguage, hostLanguage } = await import('@earendil-works/pi-roam/v1');
const { messages: transcript } = await import('../node_modules/@earendil-works/pi-roam/dist/plugins/transcript/messages.js');
const { messages: providers } = await import('../node_modules/@earendil-works/pi-roam/dist/plugins/providers/messages.js');
hook.deregister();

const dictionary = {
  'pi.transcript': {
    message: 'Сообщение', placeholder: 'Напишите Pi…', attach: 'Прикрепить файлы',
    chatMode: 'Режим чата', chatModeOff: 'Чат выключен. Сообщения получает Pi.',
  },
  'pi.providers': { thinkingLevel: 'Уровень рассуждения', pickedLevel: level => 'Выбрано ' + level },
};

function language(locale, stop) {
  const own = new Map([transcript, providers].map(m => [m.namespace, { value: m.translations[0].declaration }]));
  const catalogs = new Map([['pi.transcript', new Map([[locale, { value: { messages: { stop } } }]])]]);
  return createLanguage(locale, { own, catalogs, locales: [locale] }, assert.fail);
}

function register(id, component, dictionary) {
  let entry;
  appView({ contribute(_, [app]) { entry = app; } }, { id, component, dictionary });
  return entry.component;
}

test('one page can render Studio and Coding with independent prompts, hints and accessible names', () => {
  const host = {};
  const original = language('en', 'Stop now');
  hostLanguage(host).set(original);
  function Controls() {
    const { t } = useMessages(transcript);
    const { t: model } = useMessages(providers);
    return h('section', null,
      h('input', { 'aria-label': t('message'), placeholder: t('placeholder') }),
      h('button', { 'aria-label': t('attach') }),
      h('button', { 'aria-label': t('chatMode'), title: t('chatModeOff') }),
      h('button', { 'aria-label': model('thinkingLevel') }, t('stop')));
  }
  const Studio = register('studio.video.app', Controls, dictionary);
  const Coding = register('pi.coding.app', Controls);
  for (const theme of ['light', 'dark']) {
    const html = renderToStaticMarkup(h(HostProvider, { host }, h('div', { 'data-theme': theme }, h(Studio), h(Coding))));
    const [studio, coding] = html.split('</section>');
    assert.match(studio, /aria-label="Сообщение" placeholder="Напишите Pi…"/);
    assert.match(studio, /aria-label="Прикрепить файлы"/);
    assert.match(studio, /aria-label="Режим чата" title="Чат выключен\. Сообщения получает Pi\."/);
    assert.match(studio, /aria-label="Уровень рассуждения">Stop now/);
    assert.match(coding, /aria-label="Message" placeholder="Message Pi…"/);
    assert.match(coding, /aria-label="Attach files"/);
    assert.match(coding, /aria-label="Chat mode" title="Chat mode off: messages go to Pi\."/);
    assert.match(coding, /aria-label="Thinking level">Stop now/);
    assert.equal(hostLanguage(host).read(), original);
  }
});

test('message data and retained callbacks use the app dictionary and follow host fallback changes', () => {
  const host = {};
  hostLanguage(host).set(language('en', 'Stop now'));
  let read, t;
  const Studio = register('studio.video.app', () => {
    read = useMessageText();
    ({ t } = useMessages(providers));
    return null;
  }, dictionary);
  renderToStaticMarkup(h(HostProvider, { host }, h(Studio)));
  const picked = providers.message('pickedLevel', 'high');
  assert.equal(t('pickedLevel', 'high'), 'Выбрано high');
  assert.equal(t.render(picked), 'Выбрано high');
  assert.equal(read(picked), 'Выбрано high');
  assert.equal(read(transcript.message('stop')), 'Stop now');
  hostLanguage(host).set(language('de', 'Anhalten'));
  assert.equal(read(transcript.message('stop')), 'Anhalten');
  assert.equal(read(picked), 'Выбрано high');
});
