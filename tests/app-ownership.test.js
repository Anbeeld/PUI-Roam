import assert from 'node:assert/strict';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { approvalMainRules, approvalTargets } from '../scripts/approval-routing.js';
import { grantTargets } from '../scripts/role-grants.js';
import { roleRequestTargets } from '../scripts/role-requests.js';
import { projectPolicyTargets } from '../scripts/project-policy.js';
import { applyRules } from '../scripts/branding.js';
import { appRoleManagementTargets } from '../scripts/app-role-management.js';
import { appRoleTargets } from '../scripts/app-roles.js';
import { providerAppTargets } from '../scripts/provider-apps.js';
import { appNavigationSettingsTargets } from '../scripts/app-navigation-settings.js';
import { appNavigationTargets } from '../scripts/app-navigation.js';
import { appBoundaryTargets } from '../scripts/app-boundary.js';
import { providerMoveTargets } from '../scripts/provider-move.js';
import { appOwnershipTargets } from '../scripts/app-ownership.js';

const base = resolve(import.meta.dirname, '../node_modules/@earendil-works/pi-roam');
const url = rel => pathToFileURL(realpathSync(join(base, rel))).href;
const sources = new Map();
for (const { rel, rules } of [
  { rel: join('dist', 'main.js'), rules: approvalMainRules }, ...approvalTargets, ...grantTargets,
  ...roleRequestTargets, ...projectPolicyTargets, ...appRoleManagementTargets, ...appRoleTargets,
  ...providerAppTargets, ...appNavigationSettingsTargets, ...appNavigationTargets,
  ...appBoundaryTargets, ...providerMoveTargets, ...appOwnershipTargets,
]) {
  if (!rel.endsWith('.js')) continue;
  const path = join(base, rel);
  const original = existsSync(path + '.pui-original') ? path + '.pui-original' : path;
  sources.set(url(rel), applyRules(sources.get(url(rel)) ?? readFileSync(original, 'utf8'), rel, rules));
}

// Exercise ownership writes independently of the transfer form. Only this
// in-memory test module exposes the store's write closure, never the plugin.
const store = url('dist/src/things/store.js');
sources.set(store, 'export let fixture;\n' + sources.get(store).replace('const writeRequest =', `
  fixture = {
    rules: () => world.rules,
    set: (workspace, app, ctx) => write(async tx => {
      if (app === null) tx.delete(t.workspaceApps, { workspace });
      else tx.put(t.workspaceApps, { workspace, app });
    }, ctx),
    label: (workspace, app, ctx) => write(async tx => tx.put(t.navigation, { workspace, app }), ctx),
  };
  const writeRequest =`));
const hook = registerHooks({
  load: (name, context, next) => sources.has(name)
    ? { shortCircuit: true, format: 'module', source: sources.get(name) }
    : next(name, context),
});
const { BACKGROUND_CONTEXT: ctx, Workspace, RolePlaces, ArchivedList, MovePreview, MyMarks, SelectionList, callerKeyOf } =
  await import('@earendil-works/pi-roam/v1');
const { Things } = await import('@earendil-works/pi-roam/v1/server');
const { TEST_MODEL_PROVIDER, person, testServer, owner, testModelProvider } =
  await import('@earendil-works/pi-roam/v1/testing');
const { ThingsStore } = await import(url('dist/src/things/contract.server.js'));
const { PersonRoles, PuiProviderApps } = await import(url('dist/src/things/lists.js'));
const module = await import(store);
hook.deregister();

const coding = 'pi.coding.app', studio = 'test.studio', board = 'test.board';
const project = 'pi.coding.project', session = 'pi.sessions.session';

test('the shipped role walk resolves a single app and never trusts a legacy navigation or opener', () => {
  const source = sources.get(url('dist/main.js'));
  const start = source.indexOf('AccessRules=class{');
  const end = source.indexOf(';function computeAccess(', start);
  assert.ok(start >= 0 && end > start);
  const Rules = Function('NO_PARENT', 'return ' + source.slice(start + 'AccessRules='.length, end))('');
  const lines = {
    pi: { workspace: 'pi', parent: '' },
    a: { workspace: 'a', parent: 'pi', kind: project, view: board, opensApp: true },
    b: { workspace: 'b', parent: 'a', kind: session },
    c: { workspace: 'c', parent: 'pi', kind: project, private: true },
  };
  const owners = new Map();
  const rules = new Rules({ reads: {
    workspaces: { get: ({workspace}) => lines[workspace] },
    workspaceApps: { get: ({workspace}) => owners.get(workspace) },
    navigation: { get: () => ({app: board}) },
  }});
  assert.equal(rules.puiOwner('b'), coding);
  owners.set('a', {app: studio});
  owners.set('c', {app: board});
  const path = walk => walk.map(row => row.at);
  assert.deepEqual(path(rules.walkOf('b')), ['b', 'a', 'pui-app/' + studio, 'pi']);
  assert.deepEqual(path(rules.puiPreviewWalk('b', 'a', coding)), ['b', 'a', 'pui-app/' + coding, 'pi']);
  assert.deepEqual(path(rules.puiWalk(lines.b, 'c')), ['b', 'c', 'pui-app/' + board, 'pi']);
  owners.set('b', {app: coding});
  assert.deepEqual(path(rules.puiPreviewWalk('b', 'a', board, 'c')), ['b', 'a', 'c', 'pui-app/' + coding, 'pi']);
  assert.equal(rules.puiPreviewWalk('b', 'a', board, 'c')[2].private, true);
  assert.deepEqual(path(rules.puiWalk(lines.b, 'c')), ['b', 'c', 'pui-app/' + coding, 'pi']);
  assert.deepEqual(path(rules.puiWalk(lines.b, 'c', null)), ['b', 'c', 'pui-app/' + board, 'pi']);
  assert.equal(rules.puiPreviewWalk('a', 'b', studio), undefined);
  assert.equal(rules.puiPreviewWalk('a', 'a', studio, 'b'), undefined);
  assert.equal(rules.walkOf('missing'), undefined);
});

async function watch(list, c, run) {
  const watched = await list.watch(c);
  watched.start(async () => {});
  try { await run(() => list.value.rows); } finally { await watched.stop(); }
}

test('same-parent transfers update app-only guests, held views, inheritance, providers and archives', async t => {
  let server = await testServer({plugins: [TEST_MODEL_PROVIDER]}, ctx);
  t.after(() => server.close(ctx));
  const pi = await server.host.root(async c => (await c.get(Things, {})).pi({}, c), ctx);
  const me = await owner(server, ctx);
  const artist = await person(server, {name:'Artist'}, ctx);
  const coder = await person(server, {name:'Coder'}, ctx);
  const as = (principal, fn) => server.host.root(fn, ctx, {principal});
  const at = (principal, workspace, fn) => as(principal, async c => fn(await c.get(Workspace, {workspace}), c));
  const make = (parent, kind) => at(me, parent, async (r,c) => (await r.makeWorkspace({
    kind, name:'Work', input:kind === project ? {folder:'/tmp'} : {model:null, location:null, shared:true},
  }, c)).workspace);
  const own = (id, app) => server.host.root(c => module.fixture.set(id, app, c), ctx);
  const role = (who, app, role) => as(me, async c => (await c.get(PersonRoles, {person:who.person})).setAppRole({app,role}, c));
  const ticks = (person, id) => at(person, id, r => [...r.granted]);
  await at(me, pi, (r,c) => r.setProjectDefaults({shared:true}, c));
  const root = await make(pi, project);
  const child = await make(root, session);
  const sibling = await make(root, session);
  const standalone = await make(pi, session);
  const provider = await testModelProvider(server, {workspace:pi, name:'Coding only', by:me}, ctx);
  await as(me, async c => (await c.get(PuiProviderApps, {thing:provider})).setApps({apps:[coding]}, c));
  const use = () => server.host.root(async c => (await (await c.get(ThingsStore, {})).answerOf({
    workspace:child, thing:provider, callerKey:callerKeyOf({kind:'agent',session:child}),
  }, c))?.ticks.includes('use') ?? false, ctx);
  await role(artist,studio,'editor');
  await role(coder,coding,'admin');
  await server.host.root(c => module.fixture.label(child, studio, c), ctx);
  assert.equal(module.fixture.rules().puiOwner(child), coding);
  assert.equal(await use(), true);
  const params = {under:pi,kind:'',containers:false,makes:'',activity:false};
  await assert.rejects(ticks(artist,child), {code:"forbidden"});
  const rules = module.fixture.rules();
  const designer = rules.who({kind:'person',person:artist.person});
  assert.equal(rules.puiRoleOnWalk(designer,rules.puiPreviewWalk(child,root,studio)).role,'editor');
  assert.equal(rules.puiRoleOnWalk(designer,rules.puiPreviewWalk(root,child,studio)).role,'none');
  await as(me, async c => {
    await (await c.get(MyMarks, {})).set({workspace:standalone,row:standalone,mark:'pi.coding.pinned',value:true}, c);
    const pins = await c.get(SelectionList, {workspace:pi,screen:'pui-app/'+coding+'/main',selection:'pi.coding.pinned-sessions'});
    await watch(pins.list,c,async rows => {
      assert.equal(rows().length,1);
      await own(standalone,studio);
      assert.deepEqual(rows(),[]);
    });
  });
  await as(artist, async c => watch((await c.get(RolePlaces,params)).list, c, async places => {
    const visible = () => places().map(row=>row.workspace).sort();
    assert.deepEqual(visible(), [standalone]);
    await at(coder,child,async (w, caller) => {
      assert.ok(w.granted.has('share'));
      const edit = w.setPrivate;
      await own(child,studio);
      assert.deepEqual(visible(), [child,standalone].sort());
      assert.equal(await use(), false);
      await assert.rejects(edit({private:true}, caller), { code:'forbidden' });
    });
    assert.ok((await ticks(artist,child)).includes('rename'));
    assert.ok(!(await ticks(artist,root)).includes('present'));
    await at(artist,pi,(r,c) => watch(r.children,c,rows=>{
      const path = rows().find(row=>row.workspace===root);
      assert.deepEqual(path.presence, {kind:'inert'});
      assert.deepEqual(path.navigationPaths,[studio]);
    }));
    await at(artist,root,(r,c) => watch(r.children,c,rows=>assert.deepEqual(rows().map(row=>row.workspace), [child])));
    await assert.rejects(ticks(coder,child), {code:'forbidden'});
    assert.ok((await ticks(coder,sibling)).includes('share'));
    await own(standalone,coding);
    assert.deepEqual(visible(), [child]);
    await own(standalone,studio);
    assert.deepEqual(visible(), [child,standalone].sort());
    await own(root,studio);
    assert.deepEqual(visible(), [child,sibling,root,standalone].sort());
    await own(root,coding);
    assert.deepEqual(visible(), [child,standalone].sort());
    assert.ok((await ticks(artist,child)).includes('rename'));
    await own(child,null);
    assert.deepEqual(visible(), [standalone]);
    assert.equal(await use(), true);
  }));
  await at(me,root,(r,c)=>r.archiveWorkspace({workspace:sibling,archived:true},c));
  await as(me, async c => {
    const archived = await c.get(ArchivedList,{workspace:pi,screen:'pui-app/'+studio+'/main'});
    await watch(archived.list,c,async rows=>{
      assert.deepEqual(rows(),[]);
      await own(root,studio);
      // Archive watchers reread the database asynchronously after the batch.
      await t.waitFor(() => assert.deepEqual(rows().map(row=>row.workspace),[sibling]));
      await own(root,coding);
      await t.waitFor(() => assert.deepEqual(rows(),[]));
    });
  });
  await own(child,studio);
  const losses = await as(me, async c => (await c.get(MovePreview, {parent:root,workspace:child,to:pi})).report.value);
  assert.equal(losses.parties.length + losses.unseenParties, 0);
  await at(me,root,(r,c)=>r.moveWorkspace({workspace:child,to:pi},c));
  assert.equal(module.fixture.rules().puiOwner(child), studio);
  await at(me,pi,(r,c)=>r.archiveWorkspace({workspace:child,archived:true},c));
  const archived = who => as(who,async c => watch((await c.get(ArchivedList,{workspace:pi,screen:'test'})).list,c,
    rows => assert.equal(rows().some(row=>row.workspace===child),who===artist)));
  await archived(artist);
  await archived(coder);
  await at(me,pi,(r,c)=>r.archiveWorkspace({workspace:child,archived:false},c));
  await at(me,child,(r,c)=>r.setPrivate({private:true},c));
  await assert.rejects(ticks(artist,child), {code:'forbidden'});
  await role(artist,studio,'admin');
  assert.ok((await ticks(artist,child)).includes('share'));
  await at(me,child,(r,c)=>r.setRole({party:{kind:'person',person:coder.person},role:'viewer'},c));
  await own(child,board);
  server = await server.restart(ctx);
  assert.equal(module.fixture.rules().puiOwner(child),board);
  assert.ok((await ticks(coder,child)).includes('present'));
  assert.ok(!(await ticks(coder,child)).includes('share'));
  await assert.rejects(ticks(artist,child), {code:'forbidden'});
});
