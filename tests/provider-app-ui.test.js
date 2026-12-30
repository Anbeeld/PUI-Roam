import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { transformSync } from 'esbuild';
import { applyRules } from '../scripts/branding.js';
import { visibilityTargets } from '../scripts/model-visibility.js';
import { projectWebTargets } from '../scripts/project-web.js';
import { appRoleUiTargets } from '../scripts/app-role-ui.js';
import { providerAppUiTargets } from '../scripts/provider-app-ui.js';

function patched(file) {
  const rel = join('plugins', file);
  const path = join(import.meta.dirname, '../node_modules/@earendil-works/pi-roam', rel);
  const source = readFileSync(existsSync(path + '.pui-original') ? path + '.pui-original' : path, 'utf8');
  const rules = [...visibilityTargets, ...projectWebTargets, ...appRoleUiTargets, ...providerAppUiTargets]
    .filter(t => t.rel === rel).flatMap(t => t.rules);
  return applyRules(source, rel, rules);
}

function evaluate(source, imports) {
  const { code } = transformSync(source, { loader: 'tsx', format: 'cjs', jsxFactory: 'node', jsxFragment: 'fragment' });
  const mod = {};
  const node = (type, props, ...children) => ({ type, ...props, children: children.flat().filter(Boolean) });
  Function('module', 'require', 'node', 'fragment', code)(mod, name => imports[name] ?? {}, node, 'fragment');
  return mod.exports;
}
const words = evaluate(patched('things/page-messages.ts'), { './plugin.ts': { thingsPlugin: { messages: ({ en }) => en } } });
const coding = 'pi.coding.app', other = 'team.board';

// Follow the real Settings face through its provider controls, keeping unrelated parts inert.
function settings(registered = [coding, other]) {
  const apps = { byId: new Map([...registered, 'pi.home.app', 'pi.chrome.plugins', 'pi.onboarding.app']
    .map(id => [id, { value: { title: id === coding ? 'Coding' : id } }])) };
  const reads = [], calls = [];
  const row = { thing: 'login-2', from: null, letIn: true, implements: 'pi.providers.model-provider', kept: null, blocked: null };
  const me = { kind: 'person', owner: true };
  const data = { apps: null };
  let confirm;
  const plain = { setApps: (input, ctx) => {
    calls.push([input, ctx]);
    data.apps = input.apps;
  } };
  const { FaceRows } = evaluate(patched('things/thing-settings.tsx') + '\nexport { FaceRows };', {
    react: { useRef: () => ({}), useEffect() {}, useLayoutEffect() {}, useMemo: fn => fn(),
      useState: init => [confirm ?? init, next => { confirm = next; }] },
    './page-messages.ts': words, './file-policy-lines.tsx': { useLockedSeeds() {} },
    './title-scope.ts': { useThingTitleScope() {} }, './row-actions.ts': { useSheetActions: () => () => ({}) },
    './thing-row-sheet.tsx': { useThingRowNote() {} },
    '@earendil-works/pi-roam/v1/web/kit': { PuiProviderApps: 'access', useThingFaces: () => () => ({}) },
    '@earendil-works/pi-roam/v1/web': {
      Apps: 'apps', useRegistry: id => id === 'apps' ? apps : undefined, useNames() {}, useMe: () => me,
      useMessages: () => ({ t: key => words.page[key] }), useMessageText: () => s => s,
      CheckRow: 'check', ActionRow: 'action', ConfirmSheet: 'confirm', RowNote: 'note', RowList: 'list',
      useAction: () => ({ run: fn => fn('ctx') }),
      useHeld: (type, params, read) => {
        if (!params) return { kind: 'loading' };
        reads.push([type, params, read]);
        return { kind: 'ready', held: { data, plain } };
      },
    },
  });
  function all(node) {
    if (!node) return [];
    if (typeof node.type === 'function' && node.type.name.startsWith('ProviderApp')) return all(node.type(node));
    return [node, ...(node.children ?? []).flatMap(all)];
  }
  const draw = () => all(FaceRows({ workspace: 'global', path: [], row, titled: 'host', navigation: 'host' }));
  const checks = () => draw().filter(n => n.type === 'check');
  return { me, row, reads, calls, data, draw, checks };
}

test('only owners see the app restriction on the original provider, including a file-managed one', () => {
  const { me, row, reads, checks } = settings();
  me.owner = false;
  assert.deepEqual(checks(), []);
  me.owner = true;
  for (const changed of [{ from: 'global' }, { letIn: false }, { implements: 'other.interface' }]) {
    const original = { ...row };
    Object.assign(row, changed);
    assert.deepEqual(checks(), []);
    Object.assign(row, original);
  }
  assert.equal(reads.length, 0);
  row.kept = { layer: 'file' };
  assert.deepEqual(checks().map(n => n.label), ['Coding', other]);
  assert.deepEqual(reads, [['access', { thing: row.thing }, ['apps']]]);
});

test('the only app starts checked and unchecking it blocks the provider', async () => {
  const { checks, calls } = settings([coding]);
  assert.deepEqual(checks().map(n => [n.label, n.checked]), [['Coding', true]]);
  assert.deepEqual(calls, []);
  await checks()[0].onChange(false);
  assert.deepEqual(calls, [[{ apps: [] }, 'ctx']]);
  assert.equal(checks()[0].checked, false);
  await checks()[0].onChange(true);
  assert.deepEqual(calls[1], [{ apps: [coding] }, 'ctx']);
  assert.equal(checks()[0].checked, true);
});

test('unchecking one app keeps the others and clearing the final app stays locked until explicit confirmation', async () => {
  const { checks, draw, data, calls } = settings();
  const note = () => draw().find(n => n.type === 'note')?.children[0];
  assert.match(note() ?? '', /all apps/i);
  assert.deepEqual(checks().map(n => n.checked), [true, true]);
  await checks()[1].onChange(false);
  assert.deepEqual(checks().map(n => n.checked), [true, false]);
  await checks()[1].onChange(true);
  assert.deepEqual(checks().map(n => n.checked), [true, true]);
  data.apps = [coding, other, 'uninstalled.app'];
  assert.equal(checks()[2].label, 'uninstalled.app');
  await checks()[2].onChange(false);
  data.apps = [coding];
  await checks()[0].onChange(false);
  assert.deepEqual(checks().map(n => n.checked), [false, false]);
  assert.match(note(), /no apps/i);
  draw().find(n => n.type === 'action').onChoose();
  assert.equal(calls.length, 4);
  await draw().find(n => n.type === 'confirm').onConfirm('ctx');
  assert.deepEqual(checks().map(n => n.checked), [true, true]);
  assert.deepEqual(calls, [[coding], [coding, other], [coding, other], [], null].map(apps => [{ apps }, 'ctx']));
});

test('editing a restricted provider keeps saved missing apps checked', async () => {
  const { checks, data, calls } = settings();
  data.apps = [coding, 'uninstalled.app'];
  assert.deepEqual(checks().map(n => n.checked), [true, false, true]);
  await checks()[0].onChange(false);
  assert.deepEqual(calls, [[{ apps: ['uninstalled.app'] }, 'ctx']]);
  assert.deepEqual(checks().map(n => n.checked), [false, false, true]);
});

test('new project, session and defaults drafts clear blocked providers without choosing a different account', () => {
  const choice = { provider: 'blocked', model: 'm' }, offered = { provider: 'available', model: 'n' };
  const rows = [{ provider: 'available', models: [offered] }];
  for (const file of ['coding/start-composer.tsx', 'coding/project-make.tsx']) {
    const page = patched(file);
    transformSync(page, { loader: 'tsx' });
    const body = page.slice(page.indexOf('const proposed ='), page.indexOf(';', page.indexOf('const shownModel =')) + 1);
    const shown = Function('models', 'defaults', 'model', 'firstOffered', body + 'return shownModel;');
    assert.equal(shown(rows, { model: choice }, undefined, () => offered), null);
    assert.equal(shown(rows, {}, choice, () => offered), null);
    assert.equal(shown(rows, {}, offered, () => offered), offered);
    assert.equal(shown(rows, {}, undefined, () => offered), file.includes('start') ? offered : null);
  }
  const form = patched('sessions/defaults-form.tsx');
  const body = form.slice(form.indexOf('const choice = defaults.model;'), form.indexOf('useMakeState(onState, () => offered.kind'));
  const shown = Function('defaults', 'offered', body + 'return shown.model;');
  assert.equal(shown({ model: choice }, { kind: 'ready', rows }), null);
  assert.equal(shown({ model: offered }, { kind: 'ready', rows }), offered);
});
