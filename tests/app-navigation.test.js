import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { transformSync } from 'esbuild';
import { applyRules } from '../scripts/branding.js';
import { appNavigationTargets } from '../scripts/app-navigation.js';
import { approvalMainRules, approvalTargets } from '../scripts/approval-routing.js';
import { grantTargets } from '../scripts/role-grants.js';
import { roleRequestTargets } from '../scripts/role-requests.js';
import { projectPolicyTargets } from '../scripts/project-policy.js';
import { appNavigationSettingsTargets } from '../scripts/app-navigation-settings.js';
import { appRoleManagementTargets } from '../scripts/app-role-management.js';
import { appRoleTargets } from '../scripts/app-roles.js';
import { navigationChildren } from '../scripts/app-navigation-web.js';

const root = resolve(import.meta.dirname, '../node_modules/@earendil-works/pi-roam');
const url = rel => pathToFileURL(realpathSync(join(root, rel))).href;
const read = rel => {
  const path = join(root, rel);
  return readFileSync(existsSync(path + '.pui-original') ? path + '.pui-original' : path, 'utf8');
};

const sources = new Map();
const overlays = [{ rel: join('dist', 'main.js'), rules: approvalMainRules }, ...approvalTargets, ...grantTargets,
  ...roleRequestTargets, ...projectPolicyTargets, ...appRoleManagementTargets, ...appRoleTargets,
  ...appNavigationSettingsTargets, ...appNavigationTargets];
const plugins = new Map();
const patchedSources = new Map();
for (const { rel, rules } of overlays) {
  const patched = applyRules(patchedSources.get(rel) ?? read(rel), rel, rules);
  patchedSources.set(rel, patched);
  if (rel.startsWith(join('dist', 'src'))) sources.set(url(rel), patched);
  if (rel.startsWith('plugins')) plugins.set(rel, patched);
}
test('published project and session inputs and declarations match the plugin sources', () => {
  for (const [file, field] of [
    ['dist/plugins/coding/contract.js', 'navigationApp: opt(ViewId),'],
    ['dist/plugins/coding/contract.d.ts', 'navigationApp?: import("@earendil-works/pi-roam/v1").ViewId | undefined;'],
    ['dist/plugins/sessions/contract.js', 'navigationApp: opt(ViewId),'],
    ['dist/plugins/sessions/contract.d.ts', 'navigationApp?: ViewId | undefined;'],
  ]) {
    const rel = join(file);
    const target = appNavigationTargets.find(row => row.rel === rel);
    assert.ok(target, rel);
    assert.ok(applyRules(read(rel), rel, target.rules).includes(field), field);
  }
});

test('all public child list and server contract declarations expose the navigation scope', () => {
  for (const [file, field, count] of [
    ['lists.d.ts', 'kind: "present"; navigationApp?: string | undefined;', 3],
    ['lists.d.ts', 'navigationPaths?: string[] | undefined;', 2],
    ['workspace.d.ts', 'navigationPaths?: string[] | undefined;', 2],
    ['workspace.d.ts', 'kind: "present"; navigationApp?: string | undefined;', 2],
    ['contract.server.d.ts', 'readonly navigationApp: import("@earendil-works/pi-roam/v1").Method<Schema<{ workspace: WorkspaceId }>, Schema<ViewId | null>>;', 2],
  ]) {
    const rel = join('dist', 'src', 'things', file);
    const text = sources.get(url(rel)) ?? read(rel);
    assert.equal(text.split(field).length - 1, count, rel);
  }
});

const hook = registerHooks({
  load: (name, context, next) => name.endsWith('.js') && sources.has(name)
    ? { shortCircuit: true, format: 'module', source: sources.get(name) }
    : next(name, context),
});
const { BACKGROUND_CONTEXT: ctx, ArchivedList, Workspace, SelectionList, MyMarks } = await import('@earendil-works/pi-roam/v1');
const { Things, OneThing, SessionAccess, callerKey } = await import('@earendil-works/pi-roam/v1/server');
const { AgentKind, SessionWorkspace } = await import('@earendil-works/pi-roam/v1/sessions');
const { ThisDevice } = await import('@earendil-works/pi-roam/v1/environments');
const { TEST_PLACES, Place, testServer, owner, person } = await import('@earendil-works/pi-roam/v1/testing');
const { PersonRoles } = await import(url('dist/src/things/lists.js'));
const { RecentFolders } = await import(url('dist/plugins/sessions/own.js'));
const { arrivalOf, pickApp } = await import(url('dist/src/things/app-order.js'));
hook.deregister();

const coding = 'pi.coding.app', studio = 'test.studio';
const apps = { byId: new Map([coding, studio].map(id => [id, { value: { id } }])) };
const rail = join('plugins', 'coding', 'rail-model.ts');
const mod = {};
const { code } = transformSync((plugins.get(rail) ?? read(rail)) + '\nexport { levelModel };', { loader: 'ts', format: 'cjs' });
Function('module', 'require', code)(mod, name => ({
  '@earendil-works/pi-roam/v1/sessions': { SessionWorkspace },
  './plugin.ts': { CodingApp: coding },
})[name] ?? {});

function shown(children, app) {
  return navigationChildren({ rows: children }, app);
}
function switchable(children, app) {
  const spec = join('plugins', 'sessions', 'sessions-here.ts');
  const { code } = transformSync(plugins.get(spec) ?? read(spec), { loader: 'ts', format: 'cjs' });
  const module = {};
  Function('module', 'require', code)(module, name => ({
    './contract.ts': { SessionWorkspace },
    react: { useMemo: fn => fn() },
    '@earendil-works/pi-roam/v1/web': {
      useWorkspace: () => ({ kind: 'ready', held: { data: {
        info: { kind: 'pi.coding.project', workspace: 'here' }, children: shown(children, app),
      } } }),
      useErrorText: () => String,
    },
  })[name]);
  return module.exports.useSessionsHere('here').rows.map(row => row.name).sort();
}

async function rows(list, c) {
  const watched = await list.watch(c);
  watched.start(async () => {});
  try { return list.value.rows; } finally { await watched.stop(); }
}

test('project and session sidebars track the app, live access, mapping and installation policy', async t => {
  const tmp = mkdtempDisposableSync(join(tmpdir(), 'pui-navigation-'));
  let server;
  t.after(async () => {
    try { await server?.close(ctx); } finally { tmp.remove(); }
  });
  const builtIn = join(tmp.path, 'plugins');
  cpSync(join(root, 'plugins'), builtIn, { recursive: true });
  for (const [rel, source] of plugins) writeFileSync(join(tmp.path, rel), source);
  const [first, second, third] = ['coding', 'studio', 'moved'].map(name => {
    const path = join(tmp.path, name);
    mkdirSync(path);
    return realpathSync(path);
  });
  server = await testServer({ builtIn, plugins: [TEST_PLACES] }, ctx);
  const me = await owner(server, ctx);
  const pi = await server.host.root(async c => (await c.get(Things, {})).pi({}, c), ctx);
  const machine = await server.host.root(async c => (await c.get(OneThing, { kind: ThisDevice.name })).thing.value, ctx);
  const as = (principal, fn) => server.host.root(fn, ctx, { principal });
  const at = (workspace, fn) => as(me, async c => fn(await c.get(Workspace, { workspace }), c));
  const info = id => at(id, r => r.info.value);
  const make = (parent, kind, name, input) => at(parent, async (r,c) => (await r.makeWorkspace({ kind, name, input }, c)).workspace);
  const project = await make(pi, 'pi.coding.project', 'Project', { folder: first });
  const studioProject = await make(pi, 'pi.coding.project', 'Studio project', { folder: first, navigationApp: studio });
  assert.equal((await info(studioProject)).opensWith.app, studio);
  const session = (name, folder, input) => make(project, SessionWorkspace.name, name, {
    location: { kind: 'folder', location: { machine, folder } }, model: null, ...input,
  });
  const recent = () => as(me, async c => rows((await c.get(RecentFolders, { machine })).folders, c));
  const move = (id, folder) => as(me, async c => {
    const { answer } = await c.get(SessionAccess, { session: id, callerKey: callerKey(me) });
    const agent = await c.get(AgentKind.contract, { workspace: id, thing: answer.value.agentThing });
    return agent.moveLocation({ location: { machine, folder } }, c);
  });
  const normal = await session('Coding', first);
  await at(normal, (r,c) => r.setOpensWith({ opensWith: { kind: 'app', app: studio } }, c));
  await at(project, (r,c) => r.setOpensWith({ opensWith: { kind: 'app', app: studio } }, c));
  const scoped = await session('Studio', second, { navigationApp: studio, shared: false });
  await assert.rejects(session('Invalid', first, { navigationApp: 'bad?app' }));
  for (let tries = 0; tries < 100 && !(await recent()).length; tries++) await delay(20);
  assert.deepEqual(server.errors, []);
  assert.deepEqual(await recent(), [first]);
  const guest = await person(server, { name: 'Peer', in: [project] }, ctx);
  await assert.rejects(as(guest, c => c.get(Workspace, { workspace: scoped })), { code: 'forbidden' });
  assert.equal((await info(scoped)).private, true);
  server = await server.restart(ctx);
  const children = await at(project, (r,c) => rows(r.children, c));
  assert.equal(children.length, 2);
  assert.equal(children.find(r => r.workspace === scoped).presence.navigationApp, studio);
  assert.equal(children.find(r => r.workspace === normal).presence.navigationApp, coding);
  const level = mod.exports.levelModel({ path: [pi, project], children: shown(children, coding).rows });
  assert.deepEqual(level.sessions.map(s => s.name), ['Coding']);
  assert.deepEqual(switchable(children, coding), ['Coding']);
  assert.deepEqual(switchable(children, studio), ['Studio']);
  const path = [await info(project), await info(scoped)];
  assert.deepEqual(path.at(-1).opensWith, { kind: 'app', app: studio });
  for (const from of [undefined, coding, studio]) {
    const at = { target: { kind: 'workspace', workspace: scoped }, face: { kind: 'none' }, piece: [], from };
    const { face } = arrivalOf(at, path, apps);
    assert.equal(pickApp(face, path, apps).app.id, studio);
  }
  assert.equal((await move(scoped, third)).folder, third);
  assert.deepEqual(await recent(), [first]);
  await move(normal, second);
  assert.deepEqual(await recent(), [second, first]);
  await at(project, (r,c) => r.archiveWorkspace({ workspace: scoped, archived: true }, c));
  const archive = screen => as(me, async c => {
    const list = await c.get(ArchivedList, { workspace: pi, screen });
    return (await rows(list.list, c)).map(row => row.name).sort();
  });
  assert.deepEqual(await archive('pui-app/' + coding + '/main'), []);
  assert.deepEqual(await archive('restore'), ['Studio']);
  await at(project, (r,c) => r.archiveWorkspace({ workspace: normal, archived: true }, c));
  assert.deepEqual(await archive('pui-app/' + coding + '/main'), ['Coding']);
  assert.deepEqual(await archive('restore'), ['Coding', 'Studio']);
  await at(project, (r,c) => r.archiveWorkspace({ workspace: normal, archived: false }, c));
  await at(project, (r,c) => r.archiveWorkspace({ workspace: scoped, archived: false }, c));
  const restored = await at(project, (r,c) => rows(r.children, c));
  assert.deepEqual(switchable(restored, coding), ['Coding']);
  const screen = app => 'pui-app/' + app + '/main';
  const toggle = async enabled => (await server.client(me, ctx)).root(async c =>
    (await c.get(Workspace, { workspace: pi })).setMixedAppSessions({ enabled }, c), ctx);
  const pin = workspace => as(me, async c => (await c.get(MyMarks, {}))
    .set({ workspace, row: workspace, mark: 'pi.coding.pinned', value: true }, c));
  const pins = (app, c) => c.get(SelectionList, {
    workspace: pi, screen: screen(app), selection: 'pi.coding.pinned-sessions',
  });
  const setArchive = (parent, id, archived) => at(parent, (r,c) =>
    r.archiveWorkspace({ workspace: id, archived }, c));
  const names = list => list.value.rows.map(row => row.name).sort();
  const watch = async (list, c) => {
    const active = await list.watch(c);
    active.start(async () => {});
    return () => active.stop();
  };
  const rootRow = (ws, app, id) => navigationChildren(ws.children.value, app).rows.find(row => row.workspace === id);

  // The same parent can be a full project for one app, a path for another,
  // and invisible in a third. A private child cannot make a path for a peer.
  const board = 'test.board';
  const direct = await person(server, { name: 'Direct guest', in: [scoped] }, ctx);
  await as(direct, async c => {
    const root = await c.get(Workspace, { workspace: pi });
    const stop = await watch(root.children, c);
    try {
      const path = rootRow(root, studio, project);
      assert.deepEqual(path.presence, { kind: 'inert' });
      assert.equal(rootRow(root, coding, project), undefined);
      assert.equal(rootRow(root, board, project), undefined);
    } finally { await stop(); }
  });
  const all = await person(server, { name: 'Global reader', in: [pi] }, ctx);
  await at(pi, async (root, c) => {
    const stop = await watch(root.children, c);
    try {
      assert.equal(rootRow(root, coding, project).presence.kind, 'present');
      assert.equal(rootRow(root, studio, studioProject).presence.kind, 'present');
      assert.equal(rootRow(root, coding, studioProject), undefined);
      assert.deepEqual(rootRow(root, studio, project).presence, { kind: 'inert' });
      assert.equal(rootRow(root, board, project), undefined);
      await as(all, async peerCtx => {
        const peer = await peerCtx.get(Workspace, { workspace: pi });
        const done = await watch(peer.children, peerCtx);
        try {
          assert.equal(rootRow(peer, studio, project), undefined);
          const party = { kind: 'person', person: all.person };
          await at(scoped, (r,c) => r.setRole({ party, role: 'viewer' }, c));
          assert.deepEqual(rootRow(peer, studio, project).presence, { kind: 'inert' });
          await at(scoped, (r,c) => r.unsetRole({ party }, c));
          assert.equal(rootRow(peer, studio, project), undefined);
        } finally { await done(); }
      });
      await setArchive(project, scoped, true);
      assert.equal(rootRow(root, studio, project), undefined);
      await setArchive(project, scoped, false);
      assert.deepEqual(rootRow(root, studio, project).presence, { kind: 'inert' });
      const nested = await make(project, 'pi.coding.project', 'Nested', { folder: first, navigationApp: board });
      assert.deepEqual(rootRow(root, board, project).presence, { kind: 'inert' });
      await at(project, (r,c) => r.moveWorkspace({ workspace: nested, to: studioProject }, c));
      assert.equal(rootRow(root, board, project), undefined);
      assert.deepEqual(rootRow(root, board, studioProject).presence, { kind: 'inert' });
      await setArchive(studioProject, nested, true);
      assert.equal(rootRow(root, board, studioProject), undefined);
      assert.deepEqual(await archive(screen(board)), ['Nested']);
      assert.deepEqual(await archive(screen(studio)), []);
      await setArchive(studioProject, nested, false);
    } finally { await stop(); }
  });

  // A project mapping affects existing children, pins and archives, unless
  // the row has an explicit assignment (including explicit Coding).
  const custom = await make(pi, Place.name, 'Mapped', {});
  const unassigned = await make(custom, SessionWorkspace.name, 'Auto', { model: null, location: null });
  const explicit = await make(custom, SessionWorkspace.name, 'Specific', {
    model: null, location: null, navigationApp: coding, opensWith: 'pi.transcript.view',
  });
  assert.deepEqual((await info(explicit)).opensWith, { kind: 'view', view: 'pi.transcript.view' });
  const bind = app => as(me, async c => (await c.get(PersonRoles, { person: all.person }))
    .setAppKind({ kind: Place.name, app }, c));
  for (const id of [normal, scoped, unassigned, explicit]) await pin(id);
  await at(custom, async (place, c) => {
    const selected = (await pins(coding, c)).list;
    const other = (await pins(studio, c)).list;
    const archived = (await c.get(ArchivedList, { workspace: pi, screen: screen(studio) })).list;
    const stops = [];
    try {
      for (const list of [selected, other, place.children, archived]) stops.push(await watch(list, c));
      const local = app => switchable(place.children.value.rows, app);
      assert.deepEqual(names(selected), ['Auto', 'Coding', 'Specific']);
      assert.deepEqual(names(other), ['Studio']);
      await bind(studio);
      assert.deepEqual(local(coding), ['Specific']);
      assert.deepEqual(local(studio), ['Auto']);
      assert.deepEqual(names(other), ['Auto', 'Studio']);
      assert.deepEqual(names(selected), ['Coding', 'Specific']);
      await setArchive(custom, unassigned, true);
      await setArchive(custom, explicit, true);
      assert.deepEqual(await archive(screen(studio)), ['Auto']);
      await bind(board);
      assert.deepEqual(await archive(screen(board)), ['Auto']);
      await toggle(true);
      await move(scoped, first);
      assert.deepEqual(await recent(), [second, first]);
      assert.deepEqual(local(board), []);
      assert.deepEqual(names(selected), ['Coding', 'Studio']);
      assert.deepEqual(names(other), ['Coding', 'Studio']);
      assert.deepEqual(await archive(screen(studio)), ['Auto', 'Specific']);
      assert.deepEqual(names(archived), ['Auto', 'Specific']);
      await setArchive(custom, unassigned, false);
      assert.deepEqual(local(studio), ['Auto']);
      await toggle(false);
      assert.deepEqual(names(other), ['Studio']);
      assert.deepEqual(local(studio), []);
      assert.deepEqual(local(board), ['Auto']);
      assert.deepEqual(await archive('restore'), ['Specific']);
      assert.deepEqual(await archive(screen(studio)), []);
      assert.deepEqual(names(archived), []);
      await bind(null);
      assert.deepEqual(local(coding), ['Auto']);
    } finally { for (const stop of stops) await stop(); }
  });
  // More than a page of newer pins in another app must not crowd out
  // the older, readable rows in the first Coding page.
  const extras = [];
  for (let i = 0; i < 51; i++) {
    const extra = await make(studioProject, SessionWorkspace.name, 'Recent ' + i, { model: null, location: null });
    await pin(extra);
    extras.push(extra);
  }
  await as(me, async c => {
    const own = await rows((await pins(coding, c)).list, c);
    const others = await rows((await pins(studio, c)).list, c);
    assert.deepEqual(own.map(row => row.name).sort(), ['Auto', 'Coding']);
    assert.equal(others.length, 50);
    assert.ok(others.every(row => row.name.startsWith('Recent ')));
  });
  for (const id of extras) await setArchive(studioProject, id, true);
  assert.deepEqual(await archive(screen(coding)), ['Specific']);
  assert.equal((await archive(screen(studio))).length, 50);
  assert.deepEqual(server.errors, []);
});
