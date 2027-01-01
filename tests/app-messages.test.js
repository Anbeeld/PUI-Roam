import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { createElement as h } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { defineMessages } from '@earendil-works/chord';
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
const { appView, TextEditor, useMessages, useMessageText } = await import('@earendil-works/pi-roam/v1/web');
const { createLanguage, hostLanguage } = await import('@earendil-works/pi-roam/v1');
const { composeTranslations } = await import('../node_modules/@earendil-works/chord/dist/surfaces/translations.js');
const { messages: transcript } = await import('../node_modules/@earendil-works/pi-roam/dist/plugins/transcript/messages.js');
const { messages: providers } = await import('../node_modules/@earendil-works/pi-roam/dist/plugins/providers/messages.js');
hook.deregister();

const dictionary = {
  'pi.transcript': {
    en: {
      message: 'Prompt', placeholder: 'Describe your video…', attach: 'Attach references',
      chatMode: 'Studio chat', chatModeOff: 'Chat is off. Pi gets your prompt.',
    },
  },
  'pi.providers': {
    en: { thinkingLevel: 'Reasoning', pickedLevel: level => 'Selected ' + level },
    de: { pickedLevel: level => 'Gewählt ' + level },
  },
};

function language(locale, stop, report = assert.fail) {
  const own = new Map([transcript, providers].map(m => [m.namespace, { value: m.translations[0].declaration }]));
  const catalogs = new Map([['pi.transcript', new Map([[locale, { value: { messages: { stop } } }]])]]);
  return createLanguage(locale, { own, catalogs, locales: [locale] }, report);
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
    assert.match(studio, /aria-label="Prompt" placeholder="Describe your video…"/);
    assert.match(studio, /aria-label="Attach references"/);
    assert.match(studio, /aria-label="Studio chat" title="Chat is off\. Pi gets your prompt\."/);
    assert.match(studio, /aria-label="Reasoning">Stop now/);
    assert.match(coding, /aria-label="Message" placeholder="Message Pi…"/);
    assert.match(coding, /aria-label="Attach files"/);
    assert.match(coding, /aria-label="Chat mode" title="Chat mode off: messages go to Pi\."/);
    assert.match(coding, /aria-label="Thinking level">Stop now/);
    assert.equal(hostLanguage(host).read(), original);
    assert.deepEqual(original.translations.locales, ['en']);
    assert.equal(original.translations.catalogs.has('pi.providers'), false);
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
  assert.equal(t('pickedLevel', 'high'), 'Selected high');
  assert.equal(t.render(picked), 'Selected high');
  assert.equal(read(picked), 'Selected high');
  assert.equal(read(transcript.message('stop')), 'Stop now');
  hostLanguage(host).set(language('de', 'Anhalten'));
  assert.equal(read(transcript.message('stop')), 'Anhalten');
  assert.equal(t('pickedLevel', 'high'), 'Gewählt high');
  assert.equal(t.render(picked), 'Gewählt high');
  assert.equal(read(picked), 'Gewählt high');
});

test('each key prefers the exact app locale, then its parents, then host translations', () => {
  const host = {};
  const original = language('zh-Hant-TW', 'Host stop');
  const messages = original.translations.catalogs.get('pi.transcript').get(original.locale).value.messages;
  Object.assign(messages, { message: 'Host message', attach: 'Host attach', chatMode: 'Host chat' });
  hostLanguage(host).set(original);
  let t;
  const Studio = register('studio.video.app', () => {
    ({ t } = useMessages(transcript));
    return null;
  }, {
    'pi.transcript': {
      zh: { message: 'Base', attach: 'Base attach', chatMode: 'Base chat' },
      'zh-Hant': { message: 'Parent', attach: 'Parent attach' },
      'zh-hant-tw': { message: 'Exact' },
      en: { stop: 'English only' },
    },
  });
  renderToStaticMarkup(h(HostProvider, { host }, h(Studio)));
  assert.equal(t('message'), 'Exact');
  assert.equal(t('attach'), 'Parent attach');
  assert.equal(t('chatMode'), 'Base chat');
  assert.equal(t('stop'), 'Host stop');
  assert.equal(messages.message, 'Host message');
  hostLanguage(host).set(language('fr', 'Arrêter'));
  assert.equal(t('stop'), 'Arrêter');
});

test('a failing app formatter reports the failure and preserves the host contribution', () => {
  const host = {};
  const reports = [];
  const original = language('de', 'Anhalten', report => reports.push(report));
  const messages = { pickedLevel: level => 'Denkstufe: ' + level };
  original.translations.catalogs.set('pi.providers', new Map([['de', { plugin: 'pi.translations', value: { messages } }]]));
  hostLanguage(host).set(original);
  const error = new Error('broken formatter');
  let read, t;
  const Studio = register('studio.video.app', () => {
    ({ t } = useMessages(providers));
    read = useMessageText();
    return null;
  }, { 'pi.providers': { de: { pickedLevel: () => { throw error; } } } });
  renderToStaticMarkup(h(HostProvider, { host }, h(Studio)));
  const picked = providers.message('pickedLevel', 'high');
  assert.equal(t('pickedLevel', 'high'), 'Denkstufe: high');
  assert.equal(t.render(picked), 'Denkstufe: high');
  assert.equal(read(picked), 'Denkstufe: high');
  assert.deepEqual(reports, Array(3).fill({
    kind: 'failed', namespace: 'pi.providers', locale: 'de', key: 'pickedLevel', plugin: 'studio.video.app', error,
  }));
});

test('a throwing plugin catalog keeps Chord’s own fallback and attribution inside an app', () => {
  const host = {};
  const reports = [];
  const error = new Error('own de');
  const dual = defineMessages('dual', {
    en: { title: 'Title', body: 'English' },
    de: { title: 'Titel', body: () => { throw error; } },
  });
  const index = composeTranslations([{ plugin: 'dual', value: dual.translations }], { report: assert.fail });
  hostLanguage(host).set(createLanguage('de', index, report => reports.push(report)));
  const failure = { kind: 'failed', namespace: 'dual', locale: 'de', key: 'body', plugin: 'dual', error };
  const fallback = { kind: 'fallback', namespace: 'dual', locale: 'de', key: 'body', used: undefined };
  for (const overrideBody of [false, true]) {
    const appError = new Error('app de');
    const de = { title: 'Studio', ...(overrideBody && { body: () => { throw appError; } }) };
    let t;
    const Studio = register('studio.video.app', () => {
      ({ t } = useMessages(dual));
      return null;
    }, { dual: { de } });
    renderToStaticMarkup(h(HostProvider, { host }, h(Studio)));
    assert.equal(t('title'), 'Studio');
    assert.equal(t('body'), 'English');
    assert.deepEqual(reports.splice(0), overrideBody
      ? [{ ...failure, plugin: 'studio.video.app', error: appError }, failure, fallback]
      : [failure, fallback]);
  }
});

test('failures in both regional and parent app formatters report their own locales', () => {
  const host = {};
  const reports = [];
  const index = composeTranslations([
    { plugin: 'pi.providers', value: providers.translations },
    { plugin: 'pi.translations', value: [{
      namespace: 'pi.providers', locale: 'de', messages: { pickedLevel: level => 'Denkstufe: ' + level },
    }] },
  ], { report: assert.fail });
  hostLanguage(host).set(createLanguage('de-CH', index, report => reports.push(report)));
  const broken = locale => ({ pickedLevel: () => { throw new Error(locale); } });
  let read;
  const Studio = register('studio.video.app', () => {
    read = useMessageText();
    return null;
  }, { 'pi.providers': { 'de-CH': broken('de-CH'), de: broken('de') } });
  renderToStaticMarkup(h(HostProvider, { host }, h(Studio)));
  assert.equal(read(providers.message('pickedLevel', 'high')), 'Denkstufe: high');
  assert.deepEqual(reports.map(r => [r.kind, r.plugin, r.locale, r.error?.message, r.used]), [
    ['failed', 'studio.video.app', 'de-CH', 'de-CH', undefined],
    ['failed', 'studio.video.app', 'de', 'de', undefined],
    ['fallback', undefined, 'de-CH', undefined, 'de'],
  ]);
});

test('the shared text editor reads its unnamed agent cursor label inside the app', () => {
  const host = {};
  hostLanguage(host).set(language('en', 'Stop'));
  let calls = 0;
  const Editor = () => h(TextEditor, { text: {}, label: 'Document' });
  const Studio = register('studio.video.app', Editor, {
    'pi.things': { en: { textAgent: () => { calls++; return 'Studio agent'; } } },
  });
  renderToStaticMarkup(h(HostProvider, { host }, h(Studio), h(Editor)));
  assert.equal(calls, 1);
});
