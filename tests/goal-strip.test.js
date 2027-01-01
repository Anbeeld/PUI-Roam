import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { createLanguage } from '@earendil-works/pi-roam/v1';
import { messages } from '../plugins/pui-goals/messages.ts';
import { transformSync } from 'esbuild';
import * as react from 'react';
import * as jsx from 'react/jsx-runtime';
import { renderToStaticMarkup } from 'react-dom/server';

function load(file, imports) {
  const source = readFileSync(new URL('../plugins/pui-goals/' + file, import.meta.url), 'utf8');
  const { code } = transformSync(source, { loader: 'tsx', format: 'cjs', jsx: 'automatic' });
  const output = {};
  Function('module', 'require', code)(output, name => imports[name]);
  return output.exports;
}

test('goal strip shows active time, pauses for blocked goals and guards budget exhaustion', t => {
  t.mock.timers.enable({ apis: ['Date'], now: 100000 });
  let button, language;
  const { GoalStrip } = load('goal-strip.tsx', {
    react, './goal-strip.module.css': {},
    './messages.ts': { messages },
    '@earendil-works/pi-roam/v1/web': { useMessages: catalog => ({ t: catalog.in(language) }) },
    'react/jsx-runtime': { ...jsx, jsx(type, props) {
      if (type === 'button') button = props;
      return jsx.jsx(type, props);
    } },
  });
  const sent = [];
  const render = (status, extra = {}, pending = false) => renderToStaticMarkup(react.createElement(GoalStrip, {
    goal: { objective: 'Check <migration>', status, elapsedMs: 65000, runningSince: null, budgetExhausted: false, ...extra },
    pending, onCommand: command => sent.push(command),
  }));
  for (const [status, label] of [['working', 'Active'], ['review', 'Reviewing'], ['paused', 'Paused'], ['blocked', 'Blocked']]) {
    const active = status === 'working' || status === 'review';
    const html = render(status, active ? { runningSince: 97000 } : {});
    assert.ok(html.includes(label));
    assert.ok(html.includes(active ? '1:08' : '1:05'));
    assert.ok(html.includes('Check &lt;migration&gt;'));
    const action = active ? 'Pause' : 'Continue';
    assert.equal(button.children.type, 'svg');
    assert.equal(button.children.props['aria-hidden'], 'true');
    assert.equal(button['aria-label'], action);
    assert.equal(button.title, action);
    assert.equal(button.type, 'button');
    assert.ok(!button.disabled);
    button.onClick();
    assert.equal(sent.pop(), active ? '/goal pause' : '/goal resume');
  }
  assert.match(render('paused', { budgetExhausted: true }), /\/goal edit --tokens/);
  assert.ok(button.disabled);
  assert.match(render('review', { elapsedMs: 3661000 }, true), /1:01:01/);
  assert.ok(button.disabled);
  language = createLanguage('ru', { catalogs: new Map() }, assert.fail);
  const translated = render('blocked', { budgetExhausted: true });
  assert.match(translated, /aria-label="Цель"/);
  assert.match(translated, /aria-label="Время работы"/);
  assert.match(translated, /Заблокировано/);
  assert.match(translated, /Бюджет исчерпан/);
  assert.equal(button['aria-label'], 'Продолжить');
});

test('optional component reads only the current conversation and steers commands to its agent', () => {
  const session = 'session', conversation = 'conversation', context = {}, components = Symbol();
  const calls = [];
  const held = { data: { current: null } };
  const web = '@earendil-works/pi-roam/v1/web';
  const facet = load('web.ts', {
    react,
    '@earendil-works/pi-roam/v1': { defineFacet: fn => fn },
    [web]: {
      Components: components,
      plugin: name => ({ component: id => name + '.' + id }),
      componentOf: (token, component) => ({ token, component }),
      useHeld(remote, params, read) {
        assert.deepEqual([remote, params, read], ['status', { session, conversation }, ['current']]);
        return { kind: 'ready', held };
      },
      useAction: () => ({ run: fn => fn(context), pending: true, error: 'failed' }),
    },
    [web + '/transcript']: { composerPart() {} },
    './messages.ts': { messages },
    './contract.ts': { GoalStatus: 'status' },
    './goal-strip.tsx': { GoalStrip: 'strip' },
    './plugin.ts': { goalsPlugin: { id: String, messages: () => ({ message: String }) } },
  });
  let entry;
  facet.default(null, { contribute(slot, value) { if (slot === components) [entry] = value; } });
  assert.equal(entry.token, 'pui.goals.strip-v1');
  const render = () => entry.component({ session, conversation, send: (...args) => calls.push(args) });
  assert.equal(render(), null);
  held.data.current = { objective: 'Goal' };
  const { props } = render();
  assert.equal(props.goal, held.data.current);
  assert.equal(props.pending, true);
  assert.equal(props.error, 'failed');
  props.onCommand('/goal pause');
  assert.deepEqual(calls, [[['/goal pause'], { whenBusy: 'steer', to: 'agent' }, context]]);
  held.data.current = null;
  assert.equal(render(), null);
});
