import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { transformSync } from 'esbuild';
import { applyRules } from '../scripts/branding.js';
import { roleUiTargets } from '../scripts/role-ui.js';
import { appRoleUiTargets } from '../scripts/app-role-ui.js';

function patched(file) {
  const rel = join('plugins', 'things', file);
  const path = join(import.meta.dirname, '../node_modules/@earendil-works/pi-roam', rel);
  const source = readFileSync(existsSync(path + '.pui-original') ? path + '.pui-original' : path, 'utf8');
  const rules = [...roleUiTargets, ...appRoleUiTargets].filter(t => t.rel === rel).flatMap(t => t.rules);
  return applyRules(source, rel, rules);
}

// Exercise the actual person sheet and controls with deterministic Chord reads.
const coding = 'pi.coding.app', custom = 'acme.board';
const apps = { byId: new Map([coding, custom, 'pi.home.app', 'pi.chrome.plugins', 'pi.onboarding.app']
  .map(id => [id, { value: { title: id === coding ? 'Coding' : id } }])) };
function evaluate(source, imports) {
  const { code } = transformSync(source, { loader: 'tsx', format: 'cjs', jsxFactory: 'node', jsxFragment: 'fragment' });
  const mod = {};
  const node = (type, props, ...children) => typeof type === 'function' ? type(props)
    : { type, ...props, children: children.flat().filter(Boolean) };
  Function('module', 'require', 'node', 'fragment', code)(mod, name => imports[name] ?? {}, node, 'fragment');
  return mod.exports;
}

const words = evaluate(patched('page-messages.ts'), { './plugin.ts': { thingsPlugin: { messages: ({ en }) => en } } });
const t = (key, ...args) => typeof words.page[key] === 'function' ? words.page[key](...args) : words.page[key];

function sheet() {
  const calls = [];
  const data = { appRoles: [{ app: custom, role: 'none' }, { app: 'old.app', role: 'editor' }],
    appKinds: [{ kind: 'old.kind', app: 'old.app' }] };
  const kinds = { workspaceKinds: { 'pi.things.pi': {}, 'pi.sessions.session': {}, 'pi.coding.project': {}, 'acme.team': {} } };
  const plain = {
    setAppRole: (...args) => calls.push(['role', ...args]),
    setAppKind: (...args) => calls.push(['kind', ...args]),
  };
  let state;
  const { PersonRoles } = evaluate(patched('person-manage.tsx'), {
    react: { useMemo: fn => fn(), useState: () => [state, next => { state = next; }] },
    './page-messages.ts': words, './row-sheet.tsx': { ConfirmSheet: 'confirm' },
    '@earendil-works/pi-roam/v1': { RUNGS: ['viewer', 'participant', 'editor', 'admin'], ThingKindsView: 'kinds' },
    '@earendil-works/pi-roam/v1/web/kit': { PuiPersonRoles: 'roles', usePlaceAt: () => {},
      usePersonRoles: () => ({ kind: 'ready', rows: [] }) },
    '@earendil-works/pi-roam/v1/web': {
      Apps: 'apps', useRegistry: id => id === 'apps' ? apps : undefined, useMessages: () => ({ t }), useMessageText: () => s => s,
      useAction: () => ({ run: fn => fn('ctx') }), RowList: 'list', RowNote: 'note', RowHeading: 'heading', PickRow: 'pick',
      useHeld: (type, params, read) => {
        if (type === 'kinds') return { kind: 'ready', held: { data: kinds } };
        assert.equal(type, 'roles');
        assert.deepEqual(params, { person: 'guest' });
        assert.deepEqual(read, ['appRoles', 'appKinds']);
        return { kind: 'ready', held: { data, plain } };
      },
    },
  });
  function all(node) { return [node, ...(node.children ?? []).flatMap(all)]; }
  const draw = (owner = false) => all(PersonRoles({ row: { person: 'guest', owner } }));
  return { draw, calls, data, pick: id => draw().find(n => Object.values(n.data ?? {}).includes(id)) };
}

test('owners assign app roles even without workspace roles and can clear stale grants', async () => {
  const { draw, calls, pick, data } = sheet();
  assert.equal(draw(true).some(n => n.type === 'pick'), false);
  assert.deepEqual(draw().filter(n => n.data?.['data-pui-app-role']).map(n => n.data['data-pui-app-role']),
    [coding, custom, 'old.app']);
  assert.equal(pick(coding).label, 'Coding');
  assert.equal(pick(custom).value, 'none');
  const role = pick(coding);
  assert.deepEqual(role.options.map(o => o.value), ['inherit', 'viewer', 'participant', 'editor', 'admin', 'none']);
  await role.onPick('admin');
  data.appRoles.push({ app: coding, role: 'admin' });
  assert.equal(pick(coding).value, 'admin');
  await pick(custom).onPick('inherit');
  data.appRoles = data.appRoles.filter(row => row.app !== custom);
  await pick(custom).onPick('none');
  await pick('old.app').onPick('inherit');
  assert.deepEqual(calls, [
    ['role', { app: coding, role: 'admin' }, 'ctx'],
    ['role', { app: custom, role: null }, 'ctx'],
    ['role', { app: custom, role: 'none' }, 'ctx'],
    ['role', { app: 'old.app', role: null }, 'ctx'],
  ]);
});

test('global kind binding requires confirmation, omits fixed kinds and supports unbinding unloaded kinds', async () => {
  const { draw, calls, pick } = sheet();
  assert.deepEqual(draw().filter(n => n.data?.['data-pui-app-kind']).map(n => n.data['data-pui-app-kind']),
    ['acme.team', 'old.kind']);
  const confirm = () => draw().find(n => n.type === 'confirm');
  assert.deepEqual(pick('acme.team').options.map(o => o.value), ['', coding, custom]);
  assert.deepEqual(pick('old.kind').options.map(o => o.value), ['', 'old.app']);
  pick('acme.team').onPick(custom);
  assert.equal(calls.length, 0);
  assert.match(confirm().text, /everyone/);
  await confirm().onConfirm('ctx');
  confirm().onClose();
  pick('old.kind').onPick('');
  await confirm().onConfirm('ctx');
  assert.deepEqual(calls, [
    ['kind', { kind: 'acme.team', app: custom }, 'ctx'],
    ['kind', { kind: 'old.kind', app: null }, 'ctx'],
  ]);
});

test('Share and Why show app origins, retaining physical path names and absent app IDs', () => {
  const source = patched('share-rows.tsx');
  transformSync(source, { loader: 'tsx' });
  transformSync(patched('share-why.tsx'), { loader: 'tsx' });
  const start = source.indexOf('const origins = useMemo(');
  const body = source.slice(start, source.indexOf('const fromWords =', start));
  const origins = Function('useMemo', 'path', 'placeNames', 'apps', 'text', 't', body + 'return origins;')(
    fn => fn(), [{ workspace: 'w', name: 'First project' }], { place: (_, name) => name }, apps, s => s, t);
  assert.equal(origins.get('w'), 'First project');
  assert.equal(origins.get('pui-app/' + coding), 'Coding app');
  assert.equal(origins.get('pui-app/old.app'), 'old.app app');
  assert.equal(origins.get('missing'), undefined);
});
