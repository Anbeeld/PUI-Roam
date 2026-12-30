import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { transformSync } from 'esbuild';
import { applyRules } from '../scripts/branding.js';
import { appRoleUiTargets } from '../scripts/app-role-ui.js';
import { roleUiTargets } from '../scripts/role-ui.js';
import { projectWebTargets } from '../scripts/project-web.js';
import { appNavigationTargets } from '../scripts/app-navigation.js';
import { appBoundaryUiTargets } from '../scripts/app-boundary-ui.js';

const pi = 'pi.things.pi', project = 'pi.coding.project';
const ready = (data, can = {}) => ({ kind: 'ready', held: { data, can } });
const web = '@earendil-works/pi-roam/v1/web';
const identity = value => value;
const all = tree => tree ? [tree, ...(tree.children ?? []).flatMap(all)] : [];

test('each boundary rule leaves a nonempty verification marker when backups are absent', () => {
  for (const { rel, rules } of appBoundaryUiTargets) {
    for (const { to } of rules) assert.ok(to.length > 0, rel);
  }
});

// Render the pinned controls with live reads supplied by the test.
function fixture() {
  const state = { policy: ready({ readOnlyRootKinds: [project] }), parentKind: pi, move: {}, inherit: null };
  const child = { workspace: 'child', name: 'Example', kind: project, parent: 'parent', present: true };
  const parent = () => ready({ info: { workspace: 'parent', kind: state.parentKind, name: 'Parent', opensWith: null },
    children: { rows: [] } }, { move: state.move });
  const useHeld = type => type === 'me' ? state.policy : ready({ inherited: state.inherit });
  const kit = { useModalRouteHref: () => identity };
  const imports = {
    react: { memo: identity, useMemo: fn => fn(), useCallback: identity, useState: x => [x], createContext: () => ({}) },
    '@earendil-works/chord': { defineRegistry: identity },
    '@earendil-works/elanor-react': { SideNavigation: { Item: 'item' } },
    '@earendil-works/pi-roam/v1': { Pi: { name: pi }, RUNGS: ['viewer','editor','admin'] },
    '@earendil-works/pi-roam/v1/sessions': { SessionWorkspace: { name: 'pi.sessions.session' } },
    '../../things/me.js': { Me: 'me' }, '../../things/workspace.js': { Pi: { name: pi } },
    './web/held.js': { useHeld },
    [web + '/kit']: kit,
    [web]: {
      useHeld, useMe: () => ({ kind: 'person', person: 'reader' }),
      useWorkspace: id => id === 'parent' ? parent() : ready({ info: child }, { share: {} }),
      useMessages: () => ({ t: identity }), useAction: () => ({}), useLinks: () => ({}),
      useKindIcon: () => identity, useNames: () => ({ place: identity, kind: identity }), useMessageText: () => identity,
      useNarrowViewport: () => false,
      plugin: () => ({ pageSlot: identity }), namedContext: () => ({}),
      PickRow: 'pick', ActionRow: 'action', ChoiceRow: 'choice',
    },
    './plugin.ts': { codingPlugin: { id: identity } }, './messages.ts': { messages: { message: identity } },
    './rail-menu.tsx': { useMenuState: () => ({}) },
    './party-label.ts': { usePartyLabel: () => identity, partyIcon: identity },
    './from-label.tsx': { useFromWords: () => identity },
    './opens-with-choice.tsx': { useOpensWithChoices: () => [] },
    './page-messages.ts': { RUNG_WORD: {} },
  };
  function load(file, expose = '') {
    const rel = join(file.startsWith('dist/') ? '' : 'plugins', file);
    const path = join(import.meta.dirname, '../node_modules/@earendil-works/pi-roam', rel);
    const source = readFileSync(existsSync(path + '.pui-original') ? path + '.pui-original' : path, 'utf8');
    const rules = [...roleUiTargets, ...appRoleUiTargets, ...projectWebTargets, ...appNavigationTargets,
      ...appBoundaryUiTargets].filter(t => t.rel === rel).flatMap(t => t.rules);
    const { code } = transformSync(applyRules(source, rel, rules) + (expose ? '\nexport { ' + expose + ' };' : ''),
      { loader: 'tsx', format: 'cjs', jsxFactory: 'node', jsxFragment: 'fragment' });
    const node = (type, props, ...children) => ({ type, ...props, children: children.flat().filter(Boolean) });
    const mod = {};
    Function('module', 'require', 'node', 'fragment', code)(mod, name => imports[name] ?? {}, node, 'fragment');
    return mod.exports;
  }
  kit.usePuiAppMove = load('dist/src/api/v1/web-kit.js').usePuiAppMove;
  imports['./share.ts'] = load('things/share.ts');
  return { state, child, parent, load };
}

test('commands and Settings honor the app boundary without changing nested actions or granting Move', () => {
  const { state, load } = fixture();
  const { usePlaceActs } = load('sessions/place-acts.ts');
  const { useParentMove, ArchivedItem, DeleteConfirm } = load('sessions/place-pages.tsx', 'useParentMove, ArchivedItem, DeleteConfirm');
  const { Manage } = load('things/workspace-settings.tsx', 'Manage');
  const actions = () => [
    usePlaceActs('child').move, usePlaceActs('child').moveTo, !!useParentMove('child'),
    !!DeleteConfirm({ deleting: { workspace: 'child', parent: 'parent' } }),
    !!ArchivedItem({ row: { parent: 'parent', kind: project }, pi: 'parent' }),
    all(Manage({ workspace: 'child', offered: ['archive', 'delete', 'move'] })).filter(n => n.type === 'action').length,
  ];
  const none = [false, false, false, false, false, 0], full = [true, true, true, true, true, 3];
  assert.deepEqual(actions(), none);
  state.policy = { kind: 'loading' };
  assert.deepEqual(actions(), none);
  state.parentKind = 'custom.hub';
  assert.deepEqual(actions(), full);
  state.parentKind = pi;
  state.policy = ready({ readOnlyRootKinds: ['custom.hub'] });
  assert.deepEqual(actions(), full);
  state.move = undefined;
  assert.deepEqual(actions(), none);
});

test('the Coding rail and workspace move destinations respect the parent and child kinds', () => {
  const { state, load, parent, child } = fixture();
  const { workspaceItems } = load('coding/rail-model.ts', 'workspaceItems');
  const { useFactsOf } = load('coding/rail-data.tsx', 'useFactsOf');
  const { ArchivedItem } = load('coding/rail-sections.tsx', 'ArchivedItem');
  const archived = () => all(ArchivedItem({ row: child, root: 'parent' })).find(n => n.menu);
  const { Level } = load('things/move-dialog.tsx', 'Level');
  const menu = () => workspaceItems({ ...child, kind: 'workspace', workspaceKind: child.kind, path: ['parent', 'child'] },
    { own: { makes: [], may: { share: true } }, parent: useFactsOf(parent().held, []) }, undefined,
    { root: 'parent', links: { href: identity } });
  const disabled = movingKind => all(Level({ at: 'parent', movingKind, check: item => item.move }))
    .find(n => n.type === 'choice' && n.data['data-things-move-here']).disabled;
  assert.equal(menu().end.length, 0);
  assert.equal(archived(), undefined);
  assert.equal(menu().items.some(({ item }) => item.id === 'pi.coding.move'), false);
  assert.equal(disabled(project), true);
  assert.equal(disabled('custom.hub'), false);
  assert.equal(disabled(undefined), false); // moving a thing
  state.parentKind = 'custom.hub';
  assert.equal(menu().end.length, 2);
  assert.equal(archived().menu.items[0].id, 'pi.coding.restore');
  assert.equal(disabled(project), false);
});

test('Share explains inherited Admin and keeps direct controls and temporary take-back', () => {
  const { load, state } = fixture();
  const { PartySheet } = load('things/share-rows.tsx', 'PartySheet');
  const sheet = overrides => PartySheet({ share: {}, roles: { people: [], agents: [] }, origins: new Map(),
    row: { party: { kind: 'person', person: 'other' }, partyKey: 'p', role: 'admin', set: 'admin',
      elevation: null, from: 'pui-app/pi.coding.app', extras: [], ...overrides } });
  const buttons = sheet => all(sheet.children[0]()).filter(n => n.type === 'action').map(n => n.label);
  assert.deepEqual(buttons(sheet({})), []);
  assert.equal(sheet({}).note, 'inheritedAdminNote');
  assert.deepEqual(buttons(sheet({ role: 'editor', set: 'editor' })), ['notHere']);
  assert.deepEqual(buttons(sheet({ from: null, rowHere: true })), ['remove']);
  state.inherit = { role: 'admin', from: 'pui-app/pi.coding.app' };
  const both = sheet({ from: null, rowHere: true });
  assert.deepEqual(buttons(both), []);
  assert.ok(all(both.children[0]()).some(n => n.type === 'pick'));
  assert.deepEqual(buttons(sheet({ from: null, elevation: { decides: true, from: null } })), ['temporaryRevoke']);
});
