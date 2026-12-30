import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { transformSync } from 'esbuild';
import { applyRules } from '../scripts/branding.js';
import { appBoundaryUiTargets } from '../scripts/app-boundary-ui.js';
import { appNavigationWebTargets } from '../scripts/app-navigation-web.js';

const root = join(import.meta.dirname, '../node_modules/@earendil-works/pi-roam');
const sources = new Map();
for (const { rel, rules } of [...appBoundaryUiTargets, ...appNavigationWebTargets]) {
  const path = join(root, rel);
  const file = existsSync(path + '.pui-original') ? path + '.pui-original' : path;
  sources.set(rel, applyRules(sources.get(rel) ?? readFileSync(file, 'utf8'), rel, rules));
}

function load(file, imports, extra = '') {
  const source = sources.get(join(file));
  const { code } = transformSync(source + extra, { loader: 'tsx', format: 'cjs', jsx: 'automatic' });
  const output = {};
  Function('module', 'require', code)(output, name => imports[name] ?? {});
  return output.exports;
}

const coding = 'pi.coding.app';
const studio = 'test.studio';
const project = 'pi.coding.project';
const session = 'pi.sessions.session';
const resource = Symbol('resource');
const row = (workspace, kind, navigationApp) => ({
  workspace, name: workspace, kind, leaf: kind === session,
  presence: { kind: 'present', navigationApp, marks: { pinned: true }, access: { count: 4 } },
});
const inert = { workspace: 'path', kind: project, name: 'path', leaf: false, presence: { kind: 'inert' } };
const snapshot = { rows: [
  row('Coding', project, coding), row('Studio', project, studio), row('Post', session, studio),
  row('Code', session, coding), { ...row('parent', project, coding), navigationPaths: [studio] },
  { ...inert, navigationPaths: [coding] }, { ...inert, workspace: 'hidden', navigationPaths: [] },
] };

function setup() {
  let app;
  let deliver;
  const calls = [];
  const source = {
    value: snapshot,
    async watch(context) {
      return {
        value: this.value, start(callback) { deliver = callback; }, closed: context.closed,
        stop: () => context.stopped,
      };
    },
  };
  const make = { makeWorkspace: (...args) => calls.push(args), children: source, [resource]: source };
  const held = { data: { children: snapshot }, plain: { children: source }, can: { make }, [resource]: source };
  const ready = { kind: 'ready', held };
  const imports = {
    './plugin.js': { thingsPlugin: { registry() {} } },
    './view-host.js': { useDrawingApp: () => app },
    './workspace.js': { Workspace: 'workspace' },
    '../api/v1/web/answer-cache.js': { answerCache: fn => fn },
    '@earendil-works/pi-roam/v1/web': {
      useScreenId: () => 'entry',
      useHeld(type, params) { if (type === 'workspace') return ready; calls.push(params); return { kind: 'loading' }; },
    },
    './texts.js': { useErrorText: () => String },
    react: { useMemo: fn => fn(), useState: () => [], useEffect() {} },
  };
  const workspace = load('dist/src/things/thing-page.js', imports);
  const lists = load('dist/src/things/lists-page.js', imports);
  return { change: id => { app = id; }, calls, held, source, send: (...args) => deliver(...args),
    read: () => workspace.useWorkspace('here', ['children']).held, ...lists };
}

test('the same workspace can be seen through different apps, preserving only required path names and ids', () => {
  const { change, read, held } = setup();
  assert.equal(read(), held);
  change(studio);
  const shown = read();
  assert.equal(shown[resource], held[resource]);
  assert.deepEqual(shown.data.children.rows, [snapshot.rows[1], snapshot.rows[2],
    { workspace: 'parent', name: 'parent', kind: project, leaf: false, presence: { kind: 'inert' } }]);
  assert.equal(shown.data.children, shown.plain.children.value);
  assert.equal(shown.can.make.children, shown.plain.children);
  change(coding);
  assert.deepEqual(read().data.children.rows.map(r => r.workspace), ['Coding', 'Code', 'parent', 'path']);
  assert.equal(held.data.children, snapshot);
  assert.equal(shown.plain.children.value.rows.length, 3);
});

test('live child watches switch to the unscoped server result without forwarding unfiltered deltas', async () => {
  const { read, change, send, source } = setup();
  change(studio);
  const live = read().plain.children;
  const context = { closed: Promise.resolve('closed'), stopped: Promise.resolve('stopped') };
  const watch = await live.watch(context);
  assert.equal(watch.value.rows.length, 3);
  const events = [];
  watch.start(async (...event) => events.push(event));
  const mixed = { rows: [row('c', session), row('s', session), inert] };
  source.value = mixed;
  await send({ kind: 'value', value: mixed, ops: [], retired: false }, context);
  assert.equal(live.value, mixed);
  source.value = snapshot;
  await send({ kind: 'value', value: snapshot, ops: [['r', snapshot]], retired: true }, context);
  assert.deepEqual(events.at(-1), [{ kind: 'value', value: live.value, ops: [['r', live.value]], retired: true }, context]);
  const error = { kind: 'failed', error: 'test' };
  await send(error, context);
  assert.equal(events.at(-1)[0], error);
  assert.equal(await watch.stop(), 'stopped');
  assert.equal(await watch.closed, 'closed');
});

test('creation records the drawing app for sessions and projects only, without changing other grants or inputs', () => {
  const { calls, read, change, held } = setup();
  for (const app of [coding, studio, undefined]) {
    change(app);
    const make = read().can.make;
    assert.equal(make[resource], held[resource]);
    for (const kind of [project, session, 'custom.space']) {
      const args = { kind, input: { shared: false } };
      make.makeWorkspace(args, 42);
      const [made, context] = calls.pop();
      assert.equal(context, 42);
      assert.equal(made.input.navigationApp, kind === 'custom.space' ? undefined : app);
      assert.equal(made.input.shared, false);
      assert.equal(args.input.navigationApp, undefined);
      const explicit = { kind, input: { navigationApp: 'other.app' } };
      make.makeWorkspace(explicit, 42);
      assert.equal(calls.pop()[0], explicit);
    }
  }
  change(studio);
  held.can = {};
  assert.equal(read().can.make, undefined);
});

test('the list screen separates app scopes and keeps global restore and move independent', () => {
  const { calls, change, useArchived, useSelection } = setup();
  change(studio);
  useArchived('here');
  useSelection({ name: 'pins' }, { workspace: 'here', screen: 'rail' });
  change(coding);
  useArchived('here', { screen: coding });
  useArchived('here', { allApps: true });
  change(undefined);
  useArchived('here');
  assert.deepEqual(calls.map(p => p.screen), ['pui-app/test.studio/entry', 'pui-app/test.studio/rail',
    'pui-app/pi.coding.app/pi.coding.app', 'entry', 'entry']);
  assert.match(sources.get(join('plugins/sessions/place-pages.tsx')), /useArchived\(pi, \{ allApps: true \}\)/);
  assert.match(sources.get(join('plugins/things/move-dialog.tsx')), /useHeld\(Workspace, \{ workspace: at \?\? PI_WORKSPACE \}, LEVEL\)/);
});

test('an inert ancestor renders its descendants without its own accessible contents or footer', () => {
  const { OwnLevel } = load('plugins/coding/rail-sections.tsx', {
    'react/jsx-runtime': { jsx: (_, props) => props },
    react: { createContext() {}, memo: fn => fn },
  }, '\nexport { OwnLevel };');
  const value = { present: true, children: [snapshot.rows[2]] };
  const model = { source: { useLevel: () => ({ kind: 'ready', value }) } };
  assert.equal(OwnLevel({ model }).answer.value.present, true);
  const path = OwnLevel({ model, inert: true }).answer.value;
  assert.equal(path.present, false);
  assert.equal(path.children, value.children);
  assert.match(sources.get(join('plugins/coding/rail-sections.tsx')), /<OwnLevel inert model=/);
});

const pathToSession = [
  { workspace: 'pi', kind: 'pi.root', present: false },
  { workspace: 'folder', kind: project, present: true },
  { workspace: 'child', kind: session, present: true },
];

test('a session that starts a new Coding run opens its own frame with its full navigation path', () => {
  const { CodingAppView } = load('plugins/coding/coding-app.tsx', {
    '@earendil-works/pi-roam/v1': { sessionOf: id => id, Pi: { name: 'pi.root' } },
    '@earendil-works/pi-roam/v1/sessions': { SessionWorkspace: { name: session } },
    '@earendil-works/pi-roam/v1/web': { useWorkspace: () => ({ kind: 'loading' }), useNarrowViewport() {} },
    '@earendil-works/pi-roam/v1/web/kit': { useViewOrder: () => ({ kind: 'none' }) },
    './settings-route.tsx': { useRailExit() {} },
    './session-frame.tsx': { RoutedSessionFrame: 'session' },
    react: { useEffect() {}, useMemo: fn => fn() },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
  });
  const frame = (root, focus, kind = 'main', path = pathToSession) => CodingAppView({
    root, path, focus, route: { value: { kind } },
  }).props;
  const target = { kind: 'workspace', workspace: 'child' };
  // page-view supplies null focus at the root of an Opens with run. This
  // changes from a project to the session when just the project transfers.
  for (const kind of ['main', 'message', 'side']) {
    const { children, path, focus, railRoot } = frame('child', null, kind);
    const view = children.type(children.props);
    assert.equal(view.type, 'session');
    assert.equal(view.props.session, 'child');
    assert.equal(view.props.route.value.kind, kind);
    assert.equal(railRoot, 'pi');
    assert.equal(path, pathToSession);
    assert.deepEqual(focus, target);
  }
  assert.deepEqual(frame('child', null, 'settings').children.props.overview, target);
  const thing = { kind: 'thing', workspace: 'child', thing: 'other' };
  assert.equal(frame('child', thing).focus, thing);
  assert.equal(frame('folder', target).railRoot, 'folder');
  assert.equal(frame('folder', null, 'main', pathToSession.slice(0, 2)).focus, null);
  assert.equal(frame(null, target).focus, target);
});

test('session commands skip an inert parent even for a user who can create in its own app', () => {
  const handlers = new Map();
  let presence;
  let added;
  let start;
  const { AppCommands, NewSession, NewThing } = load('plugins/coding/commands.tsx', {
    '@earendil-works/pi-roam/v1': { mayMake: () => false },
    '@earendil-works/pi-roam/v1/sessions': { SessionWorkspace: { name: session } },
    '@earendil-works/pi-roam/v1/web': {
      useCommand: (key, handler) => handlers.set(key, handler),
      useWorkspace: id => id === undefined ? { kind: 'loading' } : { kind: 'ready', held: { data: {
        makes: [session], children: { rows: id === 'pi' ? [{ workspace: 'folder', presence: { kind: presence } }] : [] },
      } } },
    },
    './plugin.ts': { codingPlugin: { id: id => id } },
    './messages.ts': { messages: { message: id => id } },
    './contract.ts': { Project: { name: project } },
    './start.tsx': { useNewSession() {} },
    react: { useState: () => [undefined, value => { added = value; }] },
  });
  for (presence of ['inert', 'present']) {
    const place = presence === 'present' ? 'folder' : 'pi';
    AppCommands({ railRoot: 'pi', focus: { kind: 'workspace', workspace: 'child' }, path: pathToSession,
      route: { go: value => { start = value; } } });
    handlers.get(NewSession)();
    handlers.get(NewThing)();
    assert.deepEqual(start, { kind: 'start', place });
    assert.equal(added.workspace, place);
  }
});
