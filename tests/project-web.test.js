import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { transformSync } from 'esbuild';
import { applyRules } from '../scripts/branding.js';
import { visibilityTargets } from '../scripts/model-visibility.js';
import { projectWebTargets } from '../scripts/project-web.js';

function patched(file) {
  const rel = join('plugins', file);
  const path = join(import.meta.dirname, '../node_modules/@earendil-works/pi-roam', rel);
  const source = readFileSync(existsSync(path + '.pui-original') ? path + '.pui-original' : path, 'utf8');
  const rules = [...visibilityTargets, ...projectWebTargets].filter(t => t.rel === rel).flatMap(t => t.rules);
  return applyRules(source, rel, rules);
}

// Execute the installed forms' actual TSX with inert rows and deterministic holds.
function render(source, component, values) {
  const node = (type, props, ...children) => ({ type, ...props, children: children.flat().filter(Boolean) });
  const { code } = transformSync(source, { loader: 'tsx', jsxFactory: 'node', jsxFragment: 'fragment' });
  return Function('node', ...Object.keys(values), code + '\nreturn ' + component)(node, ...Object.values(values));
}

test('Project defaults is scoped to settings and inserted by stable kind before Session defaults', () => {
  const page = patched('things/workspace-settings.tsx');
  transformSync(page, { loader: 'tsx' });
  const source = page.slice(page.indexOf('const groups = ordered.map'), page.indexOf('{selected === undefined ? null : ('));
  assert.match(page, /projectDefaults=\{pi \|\| info.kind === "pi.coding.project"\}/);
  const build = render('function rows(ordered, projectDefaults) {' + source.split('return (\n\t\t<>')[0] + 'return groups;}', 'rows', {
    workspace: 'w', GroupRows: 'Group', ProjectDefaults: 'Defaults', kindAside: null, label: null, more: null,
    open: null, toggle: null, unfolded: new Set(),
  });
  const group = kind => ({ group: { key: kind }, rows: [{ kind }], name: 'localized' });
  const ordered = [group('a'), group('pi.sessions.defaults'), group('z')];
  assert.deepEqual(build(ordered, true).map(g => g.type), ['Group', 'Defaults', 'Group', 'Group']);
  assert.deepEqual(build(ordered, false).map(g => g.type), ['Group', 'Group', 'Group']);
  assert.deepEqual(build([group('a')], true).map(g => g.type), ['Group', 'Defaults']);
});

test('project make follows policy live, preserves both Admin overrides and drops a revoked override', () => {
  const page = patched('coding/project-make.tsx');
  const source = page.slice(page.indexOf('export function ProjectMake')).replace('export ', '');
  let policy = { kind: 'loading' }, state, override;
  const make = render(source, 'ProjectMake', {
    useMessages: () => ({ t: key => key }), messages: { message: key => key },
    useWorkspace: () => policy, useSessionModels: () => ({ kind: 'ready', rows: [] }),
    useNearestDefaults: () => ({ kind: 'ready' }),
    useMakeState: (_, read, deps) => { assert.ok(deps.includes(policy)); state = read(); },
    useState: value => value === null ? [{ machine: 'local', folder: '/tmp' }] : [override, next => { override = next; }],
    RowList: 'list', ValueRow: 'value', LocationPicker: 'location', ModelPicker: 'model', CheckRow: 'check', ErrorLine: 'error',
  });
  const draw = () => make({ workspace: 'w' }).children[0].children.find(row => row.type === 'check');
  assert.equal(draw(), undefined);
  assert.equal(state.kind, 'waiting');
  policy = { kind: 'unavailable' };
  assert.equal(draw(), undefined);
  assert.equal(state.kind, 'missing');
  for (const shared of [false, true]) {
    override = undefined;
    const projectDefaults = { shared, canEdit: false };
    policy = { kind: 'ready', held: { data: { projectDefaults } } };
    assert.equal(draw().checked, !shared);
    assert.equal(draw().onChange, undefined);
    assert.equal('private' in state.input, false);
    projectDefaults.canEdit = true;
    draw().onChange(shared);
    assert.equal(draw().checked, shared);
    assert.equal(state.input.private, shared);
    projectDefaults.canEdit = false;
    assert.equal(draw().checked, !shared);
    assert.equal('private' in state.input, false);
  }
});
