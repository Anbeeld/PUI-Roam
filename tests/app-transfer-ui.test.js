import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { transformSync } from 'esbuild';
import { applyRules } from '../scripts/branding.js';
import { appBoundaryUiTargets } from '../scripts/app-boundary-ui.js';
import { appNavigationWebTargets } from '../scripts/app-navigation-web.js';
import { appTransferUiTargets } from '../scripts/app-transfer-ui.js';

const web = '@earendil-works/pi-roam/v1/web';
const identity = x => x;
const nodes = el => !el ? [] : [el, ...(el.children ?? []).flatMap(nodes)];
const find = (tree, id, value) => nodes(tree).find(el =>
  (el.data ?? el)['data-pui-transfer-' + id] === value);

// Run the actual move sheet and its message catalog with a controlled parent
// capability. Keep each component's hooks while the user changes choices.
function fixture() {
  const state = {
    writes: [], previews: [], closed: false, denied: false, stale: false,
    registered: new Map(['coding','studio','unlisted','no-access'].map(id =>
      [id, { value: { id, icon: id + '-icon', title: id.toUpperCase(), listed: id !== 'unlisted' } }])),
    options: { source: 'coding', destinations: ['studio','unlisted','server-only'],
      siblings: [{ workspace: 'a', name: 'First' }, { workspace: 'b', name: 'Second' }] },
  };
  const move = {
    async appTransferOptions({ workspace }) {
      assert.equal(workspace, 'a');
      if (state.denied) throw { code: 'forbidden' };
      return state.options;
    },
    async previewAppTransfer(input) {
      state.previews.push(input);
      return { revision: 'rev-' + state.previews.length, archivedLeftOut: true,
        affected: 2, gained: 3, lost: 4, changed: 5, providersGained: 6, providersLost: 7 };
    },
    async transferToApp(input) {
      if (state.stale) throw new Error('Review again');
      state.writes.push(input);
    },
  };
  const action = {
    pending: false,
    async run(call) {
      action.error = undefined;
      try { return { kind: 'done', value: await call({}) }; }
      catch (e) { action.error = e.message; return { kind: 'failed', error: action.error }; }
    },
  };
  action.overlap = action.run;
  const hooks = new Map();
  let slots, index;
  const react = {
    memo: identity, useCallback: identity, useMemo: fn => fn(),
    useEffect(fn) { if (slots[index++] === undefined) slots[index-1] = fn() ?? true; },
    useState(initial) {
      const i = index++, current = slots;
      if (!(i in current)) current[i] = typeof initial === 'function' ? initial() : initial;
      return [current[i], v => { current[i] = typeof v === 'function' ? v(current[i]) : v; }];
    },
  };
  const imports = {
    react,
    '@earendil-works/pi-roam/v1': { isChordError: (e, code) => e.code === code },
    '@earendil-works/elanor-react': { Button: 'button', Stack: 'stack' },
    './plugin.ts': { thingsPlugin: { messages: x => x.en } },
    './error-line.tsx': { ErrorLine: 'error' },
    [web]: {
      useHeld: () => ({ kind: 'ready', held: { can: { move: state.noMove ? undefined : move } } }),
      useWorkspace: () => ({ kind: 'ready', held: { data: { info: { name: 'First' } } } }),
      useAction: () => action, useMessageText: () => identity, useNarrowViewport: () => false,
      useRegistry: () => ({ byId: state.registered }),
      useMessages: messages => ({ t: (key, ...args) =>
        typeof messages[key] === 'function' ? messages[key](...args) : messages[key] }),
    },
    [web + '/kit']: {
      useMove: () => ({}), useMoveRead: () => ({ kind: 'loading' }),
      useDialog: () => ({ open: true, sheet: { close: () => { state.closed = true; } } }),
    },
  };
  function load(file) {
    const rel = join('plugins', 'things', file);
    const path = join(import.meta.dirname, '../node_modules/@earendil-works/pi-roam', rel);
    const source = readFileSync(existsSync(path + '.pui-original') ? path + '.pui-original' : path, 'utf8');
    const rules = [...appBoundaryUiTargets,...appNavigationWebTargets,...appTransferUiTargets]
      .filter(t => t.rel === rel).flatMap(t => t.rules);
    const { code } = transformSync(applyRules(source, rel, rules),
      { loader: 'tsx', format: 'cjs', jsxFactory: 'node', jsxFragment: 'fragment' });
    const node = (type, props, ...children) => ({ type, ...props, children: children.flat() });
    const mod = {};
    Function('module','require','node','fragment',code)(mod, name => imports[name] ?? {}, node, 'fragment');
    return mod.exports;
  }
  imports['./page-messages.ts'] = load('page-messages.ts');
  const { MoveDialog } = load('move-dialog.tsx');
  function render(el) {
    if (!el || typeof el !== 'object') return el;
    if (typeof el.type === 'function' && el.type.name !== 'Level') {
      if (!hooks.has(el.type)) hooks.set(el.type, []);
      slots = hooks.get(el.type);
      index = 0;
      return render(el.type(el));
    }
    return { ...el, children: el.children.map(render) };
  }
  const draw = () => render(MoveDialog({ moving: 'workspace', workspace: 'a', parent: 'root',
    kind: state.kind ?? 'pi.sessions.session' }));
  const open = async () => { draw(); await new Promise(resolve => setImmediate(resolve)); return draw(); };
  return { draw, open, state, action };
}

test('only authorized listed app destinations complement the physical move picker', async () => {
  const { open, draw, state } = fixture();
  const root = await open();
  assert.ok(nodes(root).some(row => row['data-things-move-confirm'] === ''));
  const choices = nodes(root).filter(row => row.data?.['data-pui-transfer-app']);
  assert.deepEqual(choices.map(row => [row.name,row.Icon]), [['STUDIO','studio-icon']]);
  choices[0].onChoose();
  assert.ok(find(draw(),'review',''));
  state.registered.delete('studio');
  assert.equal(find(draw(),'review',''), undefined);
  for (const reason of ['denied','noMove']) {
    const f = fixture();
    f.state[reason] = true;
    const tree = await f.open();
    assert.equal(find(tree,'app','studio'), undefined);
    assert.ok(nodes(tree).some(row => row['data-things-move-confirm'] === ''));
  }
});

test('bulk transfer previews selected siblings and requires confirmation of the exact revision', async () => {
  const { open, draw, state, action } = fixture();
  find(await open(),'app','studio').onChoose();
  assert.equal(find(draw(),'session','a').disabled, true);
  assert.equal(find(draw(),'session','b').checked, false);
  find(draw(),'all','').onChange(true);
  assert.equal(find(draw(),'session','b').checked, true);
  const selection = { workspaces: ['a','b'], app: 'studio' };
  await find(draw(),'review','').onClick();
  assert.deepEqual(state.previews,[selection]);
  assert.deepEqual(state.writes,[]);
  const report = nodes(find(draw(),'report','')).filter(el => typeof el === 'string').join(' ');
  for (const count of [2,3,4,5,6,7]) assert.ok(report.includes(String(count)), report);
  assert.match(report,/Archived/);
  action.pending = true;
  assert.equal(find(draw(),'confirm','').disabled,true);
  action.pending = false;
  state.stale = true;
  await find(draw(),'confirm','').onClick();
  assert.equal(find(draw(),'confirm',''),undefined);
  assert.equal(state.closed,false);
  assert.deepEqual(state.writes,[]);
  assert.ok(nodes(draw()).some(row => row.type === 'error' && row.text === 'Review again'));
  state.stale = false;
  await find(draw(),'review','').onClick();
  await find(draw(),'confirm','').onClick();
  assert.deepEqual(state.writes,[{ ...selection, revision:'rev-2' }]);
  assert.equal(state.closed,true);
});

test('a project transfer keeps its physical parent and explicitly assigned descendants', async () => {
  const { open, draw, state } = fixture();
  state.kind = 'pi.coding.project';
  state.options.siblings.length = 1;
  find(await open(),'app','studio').onChoose();
  assert.equal(find(draw(),'all',''),undefined);
  await find(draw(),'review','').onClick();
  assert.deepEqual(state.previews,[{workspaces:['a'],app:'studio'}]);
  find(draw(),'back','').onChoose();
  assert.equal(find(draw(),'confirm',''),undefined);
  assert.deepEqual(state.writes,[]);
});

test('session filtering never silently includes hidden choices and the preview locks its selection', async () => {
  const { open, draw, state } = fixture();
  for (let i = 0; i < 10; i++) state.options.siblings.push({workspace:'s'+i, name:'Other '+i});
  find(await open(),'app','studio').onChoose();
  nodes(draw()).find(row => row.placeholder === 'Filter sessions').onChange('SECOND');
  assert.equal(find(draw(),'all',''),undefined);
  assert.equal(find(draw(),'session','s0'),undefined);
  find(draw(),'session','b').onChange(true);
  await find(draw(),'review','').onClick();
  assert.deepEqual(state.previews,[{workspaces:['a','b'],app:'studio'}]);
  assert.equal(find(draw(),'session','b').disabled,true);
  assert.equal(find(draw(),'session','a').checked,true);
  assert.equal(find(draw(),'session','s0'),undefined);
  assert.deepEqual(state.writes,[]);
});
