import assert from 'node:assert/strict';
import { mkdtempDisposableSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { appFixture } from './fixtures/app-registry.js';
import { installAppPolicy } from './fixtures/app-policy.js';
import { appProviderPolicyTargets } from '../scripts/app-provider-policy.js';
import { appTransferTargets } from '../scripts/app-transfer.js';

const { hook, url, builtIns } = installAppPolicy([...appProviderPolicyTargets,...appTransferTargets]);
const { BACKGROUND_CONTEXT: ctx, Workspace, callerKeyOf } = await import('@earendil-works/pi-roam/v1');
const { Things } = await import('@earendil-works/pi-roam/v1/server');
const { TEST_MODEL_PROVIDER, owner, person, testModelProvider, testServer } = await import('@earendil-works/pi-roam/v1/testing');
const { ThingsStore } = await import(url('dist/src/things/contract.server.js'));
const { PersonRoles, PuiProviderApps } = await import(url('dist/src/things/lists.js'));
hook.deregister();

const coding = 'pi.coding.app', studio = 'test.studio.app', board = 'test.studio.board';
const session = 'pi.sessions.session', project = 'pi.coding.project';
const forbidden = { code: 'forbidden' };
async function setup(t, withExport = false) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'pui-transfer-'));
  const plugin = appFixture(join(dir.path, 'studio'), 'test.studio', ['app', 'board']);
  if (withExport) {
    const path = join(plugin, 'server.ts');
    writeFileSync(path, readFileSync(path, 'utf8').replace('export default defineFacet((_host, self) => {', `
      import { obj } from '@earendil-works/pi-roam/v1';
      import { thingServer } from '@earendil-works/pi-roam/v1/server';
      const label = { namespace:'test.studio', key:'export', params:[] };
      const exporter = app.role('exporter', {label});
      const file = app.thing('file', {version:1, make:{atLeast:'editor',for:'people'}, input:obj({}),
        ticks:{ read:{label,atLeast:'viewer',gives:[]}, export:{label,atLeast:[exporter],gives:[]} }});
      export default defineFacet((_host, self) => {
        thingServer(_host,file,{implement:()=>({})});
    `));
  }
  let server = await testServer({ builtIn: builtIns(dir.path), plugins: [plugin, TEST_MODEL_PROVIDER] }, ctx);
  t.after(async () => { try { await server.close(ctx); } finally { dir.remove(); } });
  const me = await owner(server, ctx);
  const as = (principal, run) => server.host.root(run, ctx, {principal});
  const pi = await as(me, async c => (await c.get(Things, {})).pi({}, c));
  const at = (workspace, fn, principal = me) => as(principal, async c => fn(await c.get(Workspace,{workspace}), c));
  const client = async (principal = me) => {
    // During startup built-ins seed things asynchronously. Wait before
    // opening the form, since every placement invalidates pending previews.
    await server.host.root(async c => {
      const {requestAccessRevision} = await c.get(ThingsStore,{});
      for (let i=0; i<100; i++) {
        const before = requestAccessRevision.value;
        await delay(50);
        if (before === requestAccessRevision.value) return;
      }
      assert.fail('Access revision did not settle after setup');
    },ctx);
    const page = await server.client(principal, ctx);
    return (workspace, fn) => page.root(async c => fn(await c.get(Workspace,{workspace}), c), ctx);
  };
  const make = (name, parent = pi, kind = session, principal = me) => at(parent, async (r,c) =>
    (await r.makeWorkspace({kind,name,input:kind === session ? {location:null,model:null,shared:true} : {folder:dir.path}},c)).workspace,principal);
  const role = (p,app,role) => as(me, async c =>
    (await c.get(PersonRoles,{person:p.person})).setAppRole({app,role},c));
  const info = (id,p) => at(id, r => r.info.value, p);
  const restart = async () => { server = await server.restart(ctx); };
  await at(pi,(r,c) => r.setProjectDefaults({shared:true},c));
  const ticks = (workspace,thing,caller) => server.host.root(async c => (await (await c.get(ThingsStore,{}))
    .answerOf({workspace,thing,callerKey:callerKeyOf(caller)},c))?.ticks ?? [],ctx);
  return {server,me,pi,as,at,client,make,role,info,restart,plugin,ticks};
}

test('transfers a batch within Global once, keeping ids and grants, live role and provider counts and app opener', async t => {
  const {server,me,pi,client,as,at,make,role,info,restart} = await setup(t);
  const a = await make('A'), b = await make('B');
  const artist = await person(server, {name:'Artist'},ctx);
  const coder = await person(server, {name:'Coder'},ctx);
  const guest = await person(server, {name:'Guest'},ctx);
  await role(artist,studio,'viewer');
  await role(coder,coding,'editor');
  await at(a,(w,c) => w.setRole({party:{kind:'person',person:guest.person},role:'viewer'},c));
  const thing = await testModelProvider(server,{workspace:pi,name:'Provider A',by:me},ctx);
  const apps = list => as(me,async c => (await c.get(PuiProviderApps,{thing})).setApps({apps:list},c));
  await apps([coding]);
  const page = await client();
  const move = {workspaces:[a,b],app:studio};
  await page(pi,async (root,c) => {
    const options = await root.appTransferOptions({workspace:a},c);
    assert.equal(options.source,coding);
    assert.deepEqual(options.destinations.sort(),[studio,board].sort());
    assert.deepEqual(options.siblings.map(row => row.name).sort(),['A','B']);
    const preview = () => root.previewAppTransfer(move,c);
    const {revision,...counts} = await preview();
    assert.deepEqual(counts,{affected:2,gained:2,lost:2,changed:0,providersGained:0,providersLost:2,archivedLeftOut:false});
    assert.equal((await info(a)).opensWith,null);
    const commit = revision => root.transferToApp({...move, revision},c);
    await apps([studio]);
    await assert.rejects(commit(revision));
    assert.equal((await info(a)).opensWith,null);
    const second = await preview();
    assert.equal(second.providersGained,2);
    await commit(second.revision);
    await assert.rejects(commit(second.revision));
  });
  await restart();
  for (const id of [a,b]) {
    const row = await info(id,artist);
    assert.equal(row.workspace,id);
    assert.equal(row.parent,pi);
    assert.deepEqual(row.opensWith,{kind:'app',app:studio});
    await assert.rejects(info(id,coder),forbidden);
  }
  assert.equal((await info(a,guest)).present,true);
});

test('a nested session can retain a different app from its project',async t=>{
  const {server,pi,client,make,role,info,at} = await setup(t);
  const parent=await make('Work',pi,project);
  const pinned=await make('Pinned',parent), inherited=await make('Inherit',parent);
  const archived=await make('Archived',parent);
  // Session creation finishes its asynchronous made hook after returning the id.
  for (let attempt=0; ; attempt++) {
    try {
      await at(parent,(w,c)=>w.archiveWorkspace({workspace:archived,archived:true},c));
      break;
    } catch(error) {
      if (error.details?.message?.key !== 'stillMaking' || attempt >= 100) throw error;
      await delay(20);
    }
  }
  const artist=await person(server,{name:'Artist'},ctx);
  const designer=await person(server,{name:'Designer'},ctx);
  await role(artist,studio,'viewer');
  await role(designer,board,'viewer');
  const page=await client();
  const move=(from,id,app)=>page(from,async (w,c)=>{
    const args={workspaces:[id],app};
    const report=await w.previewAppTransfer(args,c);
    await w.transferToApp({...args,revision:report.revision},c);
    return report;
  });
  await move(parent,pinned,studio);
  const impact=await move(pi,parent,board);
  assert.equal(impact.affected,2);
  assert.equal(impact.archivedLeftOut,true);
  assert.equal((await info(pinned,artist)).opensWith.app,studio);
  assert.equal((await info(pinned,artist)).parent,parent);
  assert.equal((await info(parent,artist)).present,false);
  assert.equal((await info(parent,designer)).opensWith.app,board);
  assert.equal((await info(inherited,designer)).present,true);
  await assert.rejects(info(pinned,designer),forbidden);
});

test('app transfers reject unregistered or reserved apps, forged selections, stale previews and revoked rights without partial moves',async t=>{
  const {server,pi,client,at,make,info,role,plugin} = await setup(t);
  const editor=await person(server,{name:'Editor',in:[pi]},ctx);
  const a=await make('First',pi,session,editor);
  const b=await make('Second',pi,session,editor);
  const hidden=await make('Hidden');
  const projectId=await make('Project',pi,project);
  const page=await client(editor);
  const another=await client(editor);
  const move={workspaces:[a,b],app:studio};
  await assert.rejects(at(pi,(w,c)=>w.previewAppTransfer(move,c)),forbidden);
  await page(pi,async (w,c)=>{
    const options=await w.appTransferOptions({workspace:a},c);
    assert.deepEqual(options.siblings.map(item=>item.name).sort(),['First','Second']);
    for(const app of ['test.unknown.app','pi.home.app',coding])
      await assert.rejects(w.previewAppTransfer({...move,app},c));
    for(const workspaces of [[],[a,a],[a,hidden],[a,projectId]])
      await assert.rejects(w.previewAppTransfer({...move,workspaces},c));
    const preview=async()=>({...move,revision:(await w.previewAppTransfer(move,c)).revision});
    const first=await preview();
    await assert.rejects(another(pi,(other,k)=>other.transferToApp(first,k)));
    await assert.rejects(w.transferToApp({...first,app:board},c));
    await assert.rejects(w.transferToApp({...await preview(),workspaces:[a]},c));
    const beforeRename=await preview();
    await at(b,(q,k)=>q.setName({name:'Renamed'},k));
    await assert.rejects(w.transferToApp(beforeRename,c));
    const beforePolicy=await preview();
    await role(editor,studio,'none');
    await assert.rejects(w.transferToApp(beforePolicy,c));
    await assert.rejects(w.previewAppTransfer(move,c),forbidden);
    await role(editor,studio,'editor');
    const beforeDemotion=await preview();
    await at(b,(q,k)=>q.setRole({party:{kind:'person',person:editor.person},role:'viewer'},k));
    await assert.rejects(w.transferToApp(beforeDemotion,c));
    await assert.rejects(w.previewAppTransfer(move,c),forbidden);
    for(const id of [a,b]) assert.equal((await info(id)).opensWith,null);
  });
  const admin=await client();
  await admin(pi,async (w,c)=>{
    const {revision}=await w.previewAppTransfer(move,c);
    appFixture(plugin,'test.studio',['board']);
    await server.apply(ctx);
    await assert.rejects(w.transferToApp({...move,revision},c));
    await assert.rejects(w.previewAppTransfer(move,c),forbidden);
    for(const id of [a,b]) assert.equal((await info(id)).opensWith,null);
  });
});

test('a viewer losing a plugin role counts as changed even at the same rung',async t=>{
  const {server,pi,at,client,make,role,ticks}=await setup(t,true);
  const id=await make('Session');
  const viewer=await person(server,{name:'Viewer'},ctx);
  const party={kind:'person',person:viewer.person};
  const file=await at(id,async (w,c)=>(await w.makeThing({kind:'test.studio.file',name:'File',input:{}},c)).thing);
  // The role must be offered in Global to assign it there.
  await at(pi,(w,c)=>w.makeThing({kind:'test.studio.file',name:'Other file',input:{}},c));
  await at(pi,(w,c)=>w.setRole({party,role:'viewer'},c));
  const toggle=on=>at(pi,(w,c)=>w.setRoleExtra({party,extra:'test.studio.exporter',on},c));
  await toggle(true);
  await role(viewer,studio,'viewer');
  const move={workspaces:[id],app:studio};
  const page=await client();
  await page(pi,async(w,c)=>{
    const preview=()=>w.previewAppTransfer(move,c);
    const commit=({revision})=>w.transferToApp({...move,revision},c);
    assert.deepEqual(await ticks(id,file,party),['export','read']);
    const first=await preview();
    assert.equal(first.changed,1);
    await toggle(false);
    await assert.rejects(commit(first));
    assert.equal((await preview()).changed,0);
    await toggle(true);
    await commit(await preview());
    assert.deepEqual(await ticks(id,file,party),['read']);
  });
});

test('a provider denied to a session agent stays unavailable even in an allowed destination',async t=>{
  const {server,me,pi,as,at,client,make,ticks}=await setup(t);
  const parent=await make('Project',pi,project);
  const id=await make('Session',parent);
  const party={kind:'agent',session:id};
  const thing=await testModelProvider(server,{workspace:pi,name:'Provider',by:me},ctx);
  await as(me,async c=>(await c.get(PuiProviderApps,{thing})).setApps({apps:[studio]},c));
  const move={workspaces:[parent],app:studio};
  const page=await client();
  await page(pi,async(w,c)=>{
    const preview=()=>w.previewAppTransfer(move,c);
    const commit=({revision})=>w.transferToApp({...move,revision},c);
    const first=await preview();
    assert.equal(first.providersGained,2);
    await at(pi,(q,k)=>q.setRole({party,thing,role:'none'},k));
    await assert.rejects(commit(first));
    const next=await preview();
    // Only new sessions under the project gain the provider.
    assert.equal(next.providersGained,1);
    await commit(next);
    assert.equal((await ticks(id,thing,party)).includes('use'),false);
    assert.equal((await w.previewAppTransfer({...move,app:coding},c)).providersLost,1);
  });
});
