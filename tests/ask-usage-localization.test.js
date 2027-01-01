import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { transformSync } from 'esbuild';
import React from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';
import { createLanguage } from '@earendil-works/pi-roam/v1';
import { messages as ask } from '../plugins/jalco-ask/messages.ts';
import { messages as usage } from '../plugins/pui-usage/messages.ts';

const locales = ['de', 'es', 'fr', 'ja', 'ko', 'ru', 'zh-Hans', 'zh-Hant'];
const reader = (messages, locale) => messages.in(createLanguage(locale, {
  catalogs: new Map(), own: new Map(), locales,
}, assert.fail));

for (const messages of [ask, usage]) {
  test(messages.namespace + ' has matching entries and formatter signatures for all UI languages', () => {
    const catalogs = new Map(messages.translations.map(({ locale, messages }) => [locale, messages]));
    assert.deepEqual([...catalogs.keys()].sort(), [...locales, 'en'].sort());
    const en = catalogs.get('en');
    for (const locale of locales) {
      const catalog = catalogs.get(locale);
      assert.deepEqual(Object.keys(catalog).sort(), Object.keys(en).sort(), locale);
      for (const [key, source] of Object.entries(en)) {
        const value = catalog[key];
        assert.equal(typeof value, typeof source, locale + ' ' + key);
        if (typeof value === 'function') assert.equal(value.length, source.length, key);
        else assert.ok(value.trim(), key);
      }
    }
  });
}

test('Ask keeps names and answers intact and omits absent grant details', () => {
  for (const locale of locales) {
    const t = reader(ask, locale);
    assert.notEqual(t('statusOpen'), 'Waiting for you');
    assert.match(t('answeredWith', 'Ada', 'OK!'), /Ada.*OK!/);
    assert.match(t('granted', 'ROLE', 'HERE', 'Ada'), /HERE/);
    assert.doesNotMatch(t('granted', 'ROLE', '', ''), /undefined|null/);
  }
});

test('Ask localizes generated agent labels in card, dialog and sheet without changing personal names', () => {
  const source = readFileSync(new URL('../plugins/jalco-ask/request-card.tsx', import.meta.url), 'utf8');
  const { code } = transformSync(source, { format: 'cjs', loader: 'tsx', jsx: 'automatic' });
  const t = reader(ask, 'ru');
  const state = { renderDescription: () => 'Title', renderForm: () => null, canAnswer: true };
  const wrap = ({ children }) => children;
  const imports = {
    react: React, 'react/jsx-runtime': jsx,
    './messages.ts': { messages: ask },
    './contract.ts': { Questions: { name: 'questions' }, Confirm: { name: 'confirm' } },
    './kit/kit.js': {
      Badge: wrap, Button: wrap, Dialog: wrap, DialogContent: wrap, DialogDescription: 'aside',
      DialogHeader: wrap, DialogTitle: wrap, cn: () => '',
    },
    '@earendil-works/pi-roam/v1': { thingsMessages: { message: key => key } },
    '@earendil-works/pi-roam/v1/web': {
      useRequest: () => state, useSheet: () => ({ isOpen: () => true }), CloseIcon: () => null,
      useMessages: () => ({ t }), useMessageText: () => key => key === 'textAgent' ? 'Агент' : 'Закрыть',
    },
    '@earendil-works/pi-roam/v1/web/kit': {
      AskRole: { name: 'role' }, AskElevation: { name: 'admin' },
    },
  };
  const output = {};
  Function('module', 'require', code)(output, id => imports[id] ?? {});
  const { AskRequestCard, AskRequestSheet } = output.exports;
  function check(type, asker, expected) {
    state.shown = { type, asker, available: true, place: 'Global', outcome: null };
    const card = renderToStaticMarkup(React.createElement(AskRequestCard, { at: {} }));
    const sheet = renderToStaticMarkup(React.createElement(AskRequestSheet, { state }));
    assert.ok(card.includes(' · ' + expected + '</aside>'), card);
    assert.ok(sheet.includes('>' + expected + '</span>'), sheet);
    if (type === 'role' || type === 'admin') {
      const beneficiary = asker === 'Agent' ? t('hiddenAgent') : expected;
      const words = type === 'role' ? t('roleFor', beneficiary) : t('asksAdmin', beneficiary, 'Global');
      for (const html of [card, sheet]) assert.ok(html.includes(words), html);
    }
  }
  for (const type of ['role', 'admin', 'questions', 'confirm', 'pi.things.elevation-viewer',
    'pi.things.elevation-participant', 'pi.things.elevation-editor']) {
    check(type, "Demo's agent", 'Агент (Demo)');
    check(type, 'Agent', 'Агент');
  }
  check('role', "Demo's agent's agent", 'Агент (Demo&#x27;s agent)');
  check('question', "Demo's agent", 'Demo&#x27;s agent');
  check('question', 'Agent', 'Agent');
});

test('Usage localizes plan labels, footer limits, reset duration and provider notices', () => {
  for (const locale of locales) {
    const t = reader(usage, locale);
    for (const key of ['limit', 'shortLimit']) {
      assert.doesNotMatch(t(key, { id: 'secondary' }), /Second limit/);
      assert.match(t(key, { id: 'primary', hours: 168, model: 'Opus' }), /Opus/);
    }
    assert.doesNotMatch(t('resets', 2 * 86_400_000, 0), /Resets in|days/);
    assert.match(t('refused', 403), /403/);
    assert.match(t('consentCodex'), /chatgpt\.com\/backend-api\/wham\/usage/);
  }
  const t = reader(usage, 'ru');
  assert.match(t('shortLimit', { id: 'primary', hours: 5 }), /ч/);
  assert.match(t('resets', 2 * 86_400_000, 0), /2 дня/);
});

test('German reset times use the dative after in while standalone limits stay nominative', () => {
  const t = reader(usage, 'de');
  const hour = 3_600_000;
  assert.match(t('resets', 24 * hour, 0), /in 1 Tag /);
  assert.match(t('resets', 48 * hour, 0), /in 2 Tagen /);
  assert.match(t('resets', 73 * hour, 0), /in 3 Tagen 1 Std/);
  assert.match(t('resets', 2.5 * hour, 0), /in 2 Std.*30 Min/);
  assert.equal(t('limit', { id: 'primary', hours: 48 }), '2 Tage');
});

test('Ask and Usage route controls that bypassed catalogs through the page language', async () => {
  const { readFile } = await import('node:fs/promises');
  const source = path => readFile(new URL('../plugins/' + path, import.meta.url), 'utf8');
  const card = await source('jalco-ask/request-card.tsx');
  // The bundled dialog would otherwise add its own English-only screen-reader label.
  assert.match(card, /showCloseButton=\{false\}/);
  assert.match(card, /aria-label=\{text\(thingsMessages\.message\("close"\)\)\}/);
  assert.match(card, /namespace: "pi\.things\.page"/);
  assert.match(card, /toLocaleString\(locale\)/);
  assert.match(await source('pui-usage/cost-figure.tsx'), /t\("shortLimit", window\)/);
});
