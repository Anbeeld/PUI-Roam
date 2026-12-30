import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { transformSync } from 'esbuild';
import { appFixture } from './fixtures/app-registry.js';
import { installAppPolicy } from './fixtures/app-policy.js';
import { appBoundaryUiTargets } from '../scripts/app-boundary-ui.js';
import { appNavigationWebTargets } from '../scripts/app-navigation-web.js';
import { appProviderPolicyTargets } from '../scripts/app-provider-policy.js';
import { appTransferTargets } from '../scripts/app-transfer.js';
import { appTransferUiTargets } from '../scripts/app-transfer-ui.js';
import { appActionUiTargets } from '../scripts/app-action-ui.js';

const { hook, url, builtIns, sources } = installAppPolicy([
  ...appBoundaryUiTargets, ...appNavigationWebTargets, ...appProviderPolicyTargets,
  ...appTransferTargets, ...appTransferUiTargets, ...appActionUiTargets,
]);
const { BACKGROUND_CONTEXT: ctx, Workspace, ArchivedList, RolePlaces } = await import('@earendil-works/pi-roam/v1');
const { Things } = await import('@earendil-works/pi-roam/v1/server');
const { owner, person, testServer } = await import('@earendil-works/pi-roam/v1/testing');
const { PersonRoles } = await import(url('dist/src/things/lists.js'));
hook.deregister();

const coding = 'pi.coding.app', studio = 'test.studio.app';
const project = 'pi.coding.project', session = 'pi.sessions.session';

test('the drawing app narrows live Create offers without changing the raw hold or unrelated kinds', async () => {
  let app = coding;
  const kinds = [project, session, 'other.kind'];
  const makes = { value: kinds, watch: async () => ({ value: kinds, start: fn => fn({ kind: 'value', value: kinds }) }) };
  const data = { makes: kinds, info: { present: true, appActions: { make: [studio] } } };
  const held = { plain: {children:{}}, can: { present: { makes } }, data };
  const imports = {
    './plugin.js': { thingsPlugin: { registry() {} } },
    './view-host.js': { useDrawingApp: () => app },
    '../api/v1/web/answer-cache.js': { answerCache: fn => fn },
    '@earendil-works/pi-roam/v1/web': { useHeld: () => ({ kind:'ready', held }) },
    react: { useMemo: fn => fn() },
  };
  const module = {};
  const { code } = transformSync(sources.get(url('dist/src/things/thing-page.js')), { format: 'cjs' });
  Function('module','require',code)(module, name => imports[name] ?? {});
  const read = () => module.exports.useWorkspace('pi', ['makes']).held;
  assert.deepEqual(read().data.makes, ['other.kind']);
  const observed = read().can.present.makes;
  assert.deepEqual(observed.value, ['other.kind']);
  const watch = await observed.watch({});
  watch.start(event => assert.deepEqual(event.ops, [['r', ['other.kind']]]));
  app = studio;
  assert.equal(read().data.makes, kinds);
  assert.equal(held.can.present.makes, makes);
  app = undefined;
  data.info.appActions.makeDefault = false;
  assert.deepEqual(read().data.makes, ['other.kind']);
  assert.deepEqual(read().can.present.makes.value, ['other.kind']);
  assert.equal(read().plain.children, held.plain.children);
  data.info.appActions.makeDefault = true;
  assert.equal(read(), held);
  app = studio;
  data.info.appActions.make = [];
  assert.deepEqual(read().data.makes, ['other.kind']);
});


test('workspace commands and Move distinguish the actual source and destination without supplying missing ticks', () => {
  const source = { move:true, change:false, global:false, fixed:false, owner:studio };
  const info = { present:true, appActions:source, workspace:'session', kind:session, name:'Post', parent:'parent' };
  const destination = { present:true, parent:'pi', appActions:{ receive:true, owner:coding, change:true } };
  const ready = (info, can) => ({ kind:'ready', held:{ data:{info}, can } });
  const ticks = { move:{} };
  const kit = {};
  const imports = {
    react:{ useCallback:fn => fn, useMemo:fn => fn() },
    '@earendil-works/chord':{ defineRegistry:id => id },
    '@earendil-works/pi-roam/v1/web/kit':kit,
    '@earendil-works/pi-roam/v1/web':{
      useWorkspace:id => id === 'session' ? ready(info,{share:{}}) : ready(destination,ticks),
    },
  };
  function load(path) {
    const module = {};
    const { code } = transformSync(sources.get(url(path)), { format:'cjs', loader:'tsx' });
    Function('module','require',code)(module,name => imports[name] ?? {});
    return module.exports;
  }
  kit.usePuiAppMove = load('dist/src/api/v1/web-kit.js').usePuiAppMove;
  const { usePlaceActs } = load('plugins/sessions/place-acts.ts');
  const may = () => kit.usePuiAppMove(info)(project,session,destination);
  assert.equal(usePlaceActs('session').moveTo,true);
  assert.equal(may(),false);
  source.fixed = true;
  assert.equal(may(),true);
  destination.appActions.receive = false;
  assert.equal(may(),false);
  destination.appActions.receive = true;
  source.move = false;
  assert.equal(usePlaceActs('session').move,false);
  assert.equal(may(),false);
  source.move = true;
  ticks.move = undefined;
  assert.equal(usePlaceActs('session').moveTo,false);
  assert.equal(usePlaceActs('session').move,false);
});

// Both NoStart and PlacePicker request the same hook and session kind.
// Exercise the real page list key against the server's held list.
function where(under, app, kind = session) {
  let params;
  const imports = {
    './view-host.js': { useDrawingApp: () => app },
    '../api/v1/web/answer-cache.js': { answerCache: fn => fn },
    '@earendil-works/pi-roam/v1/web': {
      useHeld(type, value) { params = value; return { kind: 'loading' }; },
    },
  };
  const module = {};
  const { code } = transformSync(sources.get(url('dist/src/things/lists-page.js')), { format: 'cjs' });
  Function('module','require',code)(module, name => imports[name] ?? {});
  module.exports.useRolePlaces(under,{ makes: { name: kind } });
  return params;
}

test('live decisions distinguish identical kinds under Global, inherited owners, direct grants and archived rows', async t => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'pui-actions-'));
  let server;
  t.after(async () => { try { await server?.close(ctx); } finally { dir.remove(); } });
  const plugin = appFixture(join(dir.path, 'studio'));
  server = await testServer({ builtIn:builtIns(dir.path), plugins:[plugin] }, ctx);
  const root = await owner(server, ctx);
  const as = (principal, fn) => server.host.root(fn, ctx, {principal});
  const pi = await as(root, async c => (await c.get(Things, {})).pi({}, c));
  const editor = await person(server, {name:'Editor', in:[pi]}, ctx);
  const guest = await person(server, {name:'Guest'}, ctx);
  const at = (principal, workspace, fn) => as(principal, async c => fn(await c.get(Workspace,{workspace}), c));
  const set = (person, app, role) => as(root, async c =>
    (await c.get(PersonRoles, {person:person.person})).setAppRole({app,role}, c));
  await at(root, pi, (r,c) => r.setProjectDefaults({shared:true}, c));
  const make = (parent, app) => at(root, parent, async (r,c) =>
    (await r.makeWorkspace({kind:project, name:'Project', input:{folder:dir.path,...(app ? {navigationApp:app} : {})}}, c)).workspace);
  const primary = await make(pi);
  const other = await make(pi,studio);
  const nested = await make(other);
  const cross = await make(other,coding);
  const actions = (id, who = editor) => at(who, id, r => r.info.value.appActions);
  await set(editor, coding, 'viewer');
  assert.deepEqual((await actions(pi)).make,[studio]);
  await as(editor, async c => {
    const places = async app => (await c.get(RolePlaces, where(pi,app))).list;
    const primaryPlaces = await places(coding);
    const studioPlaces = await places(studio);
    const defaults = await places(undefined);
    const watches = [];
    const includes = (list,id) => list.value.rows.some(row => row.workspace === id);
    try {
      for (const list of [primaryPlaces, studioPlaces, defaults]) {
        const watch = await list.watch(c);
        watches.push(watch);
        watch.start(async () => {});
      }
      assert.equal(includes(primaryPlaces,pi),false);
      assert.equal(includes(studioPlaces,pi),true);
      assert.equal(includes(defaults,pi),false);
      assert.equal(includes(defaults,nested),true);
      assert.equal((await actions(pi)).makeDefault,false);
      assert.equal((await actions(nested)).makeDefault,true);
      assert.equal(where(pi,coding,'unrelated.kind').makes,'unrelated.kind');
      await set(editor,coding,'editor');
      assert.equal(includes(primaryPlaces,pi),true);
      assert.equal(includes(defaults,pi),true);
      assert.equal((await actions(pi)).makeDefault,true);
      await set(editor,coding,'viewer');
      assert.equal(includes(primaryPlaces,pi),false);
      assert.equal(includes(studioPlaces,pi),true);
      assert.equal(includes(defaults,pi),false);
    } finally { for (const watch of watches) await watch.stop(); }
  });
  assert.equal((await actions(primary)).move,false);
  assert.equal((await actions(other)).move,true);
  assert.equal((await actions(nested)).move,true);
  assert.equal((await actions(cross)).move,false);
  await at(root, other, (r,c) => r.setRole({party:{kind:'person',person:guest.person},role:'editor'}, c));
  assert.equal((await actions(nested,guest)).move,true);
  assert.deepEqual((await actions(other,guest)).make,[studio]);
  assert.equal((await actions(cross,guest)).move,false);
  await at(root,other,(r,c) => r.archiveWorkspace({workspace:cross,archived:true},c));
  await as(editor, async c => {
    const list = (await c.get(ArchivedList,{workspace:pi,screen:'restore'})).list;
    const watch = await list.watch(c);
    watch.start(async () => {});
    try {
      const row = () => list.value.rows.find(r => r.workspace === cross);
      assert.equal(row().appMove,false);
      await set(editor,coding,'editor');
      for (let i=0; i<50 && !row()?.appMove; i++) await delay(10);
      assert.equal(row().appMove,true);
      assert.equal((await actions(primary)).move,true);
    } finally { await watch.stop(); }
  });
});
