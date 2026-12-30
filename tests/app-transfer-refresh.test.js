import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { appFixture } from './fixtures/app-registry.js';
import { installAppPolicy } from './fixtures/app-policy.js';
import { appBoundaryUiTargets } from '../scripts/app-boundary-ui.js';
import { appNavigationWebTargets } from '../scripts/app-navigation-web.js';
import { appProviderPolicyTargets } from '../scripts/app-provider-policy.js';
import { appTransferTargets } from '../scripts/app-transfer.js';
import { appTransferUiTargets } from '../scripts/app-transfer-ui.js';
import { appActionUiTargets } from '../scripts/app-action-ui.js';

const { hook, builtIns, url } = installAppPolicy([
  ...appBoundaryUiTargets, ...appNavigationWebTargets, ...appProviderPolicyTargets,
  ...appTransferTargets, ...appTransferUiTargets, ...appActionUiTargets,
]);
const { BACKGROUND_CONTEXT: ctx, Workspace, ArchivedList, RolePlaces } = await import('@earendil-works/pi-roam/v1');
const { Things } = await import('@earendil-works/pi-roam/v1/server');
const { owner, person, testServer } = await import('@earendil-works/pi-roam/v1/testing');
const { ThingsStore } = await import(url('dist/src/things/contract.server.js'));
hook.deregister();

const coding = 'pi.coding.app', studio = 'test.studio.app';

test('a project transfer refreshes held lists for a direct editor without app roles', async t => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'pui-transfer-refresh-'));
  let server;
  t.after(async () => { try { await server?.close(ctx); } finally { dir.remove(); } });
  const plugin = appFixture(join(dir.path, 'studio'));
  server = await testServer({ builtIn:builtIns(dir.path), plugins:[plugin] }, ctx);
  const me = await owner(server, ctx);
  const guest = await person(server, {name:'Guest'}, ctx);
  const as = (principal, fn) => server.host.root(fn, ctx, {principal});
  const pi = await as(me, async c => (await c.get(Things, {})).pi({}, c));
  const at = (workspace, fn) => as(me, async c => fn(await c.get(Workspace,{workspace}), c));
  await at(pi, (r,c) => r.setProjectDefaults({shared:true}, c));
  const make = (parent, app) => at(parent, async (r,c) => (await r.makeWorkspace({
    kind:'pi.coding.project', name:'Project', input:{folder:dir.path,...(app ? {navigationApp:app} : {})},
  },c)).workspace);
  const project = await make(pi);
  const nested = await make(project);
  const archived = await make(project, coding);
  await at(project, (r,c) => r.setRole({party:{kind:'person',person:guest.person},role:'editor'},c));
  await at(project, (r,c) => r.archiveWorkspace({workspace:archived,archived:true},c));
  // Built-ins seed things asynchronously, invalidating transfer previews.
  await server.host.root(async c => {
    const {requestAccessRevision} = await c.get(ThingsStore,{});
    await t.waitFor(async () => {
      const before = requestAccessRevision.value;
      await delay(50);
      assert.equal(requestAccessRevision.value,before);
    }, {timeout:5000});
  },ctx);
  const page = await server.client(me, ctx);
  const move = app => page.root(async c => {
    const root = await c.get(Workspace,{workspace:pi});
    const args = {workspaces:[project],app};
    const {revision} = await root.previewAppTransfer(args,c);
    await root.transferToApp({...args,revision},c);
  },ctx);

  await as(guest, async c => {
    const watches = [];
    async function hold(type, params) {
      const {list} = await c.get(type,params);
      const watch = await list.watch(c);
      watches.push(watch);
      watch.start(async () => {});
      return id => list.value.rows.find(row => row.workspace === id);
    }
    const places = app => hold(RolePlaces,{
      under:pi,kind:'',containers:false,activity:false,makes:'pui-app/'+app+'/pi.sessions.session',
    });
    try {
      const from = await places(coding), to = await places(studio);
      const raw = await hold(ArchivedList,{workspace:pi,screen:'restore'});
      const scoped = await hold(ArchivedList,{workspace:pi,screen:'pui-app/'+coding+'/main'});
      const workspace = await c.get(Workspace,{workspace:project});
      function checkPlaces(app) {
        assert.deepEqual(workspace.info.value.appActions.make,[app]);
        for (const id of [project,nested])
          assert.deepEqual([!!from(id),!!to(id)],[app===coding,app===studio]);
      }
      const restore = () => [raw(archived)?.appMove,scoped(archived)?.appMove];
      checkPlaces(coding);
      assert.deepEqual(restore(),[true,true]);
      await move(studio);
      await t.test('creation follows the new owner for the project and inherited descendants', () => checkPlaces(studio));
      await t.test('both archive views reflect the restore restriction for the explicitly Coding child', async t => {
        await assert.rejects(workspace.archiveWorkspace({workspace:archived,archived:false},c), {code:'forbidden'});
        await t.waitFor(() => assert.deepEqual(restore(),[false,false]));
      });
      await move(coding);
      checkPlaces(coding);
      await t.waitFor(() => assert.deepEqual(restore(),[true,true]));
    } finally { for (const watch of watches) await watch.stop(); }
  });
});
