import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { installAppPolicy } from './fixtures/app-policy.js';
import { appFixture } from './fixtures/app-registry.js';

const { hook, url, builtIns } = installAppPolicy();
const { BACKGROUND_CONTEXT: ctx, Workspace } = await import('@earendil-works/pi-roam/v1');
const { Things } = await import('@earendil-works/pi-roam/v1/server');
const { owner, person, testServer } = await import('@earendil-works/pi-roam/v1/testing');
const { PersonRoles } = await import(url('dist/src/things/lists.js'));
hook.deregister();

const studio = 'test.studio.app', coding = 'pi.coding.app';
const session = 'pi.sessions.session', project = 'pi.coding.project';
const forbidden = { code: 'forbidden' };

async function fixture(t) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'pui-writes-'));
  let server;
  t.after(async () => {
    try { await server?.close(ctx); } finally { dir.remove(); }
  });
  const registered = appFixture(join(dir.path, 'studio'));
  server = await testServer({ builtIn: builtIns(dir.path), plugins: [registered] }, ctx);
  const root = await owner(server, ctx);
  const as = (principal, fn) => server.host.root(fn, ctx, { principal });
  const pi = await as(root, async c => (await c.get(Things, {})).pi({}, c));
  const editor = await person(server, { name: 'Editor', in: [pi] }, ctx);
  const guest = await person(server, { name: 'Guest' }, ctx);
  const set = (target, app, role) => as(root, async c =>
    (await c.get(PersonRoles, { person: target.person })).setAppRole({ app, role }, c));
  const at = (who, workspace, fn) => as(who, async c => fn(await c.get(Workspace, {workspace}), c));
  await at(root, pi, (r,c) => r.setProjectDefaults({ shared: true }, c));
  const make = (who, app, parent = pi, kind = project) => at(who, parent, async (r,c) =>
    (await r.makeWorkspace({ kind, name: 'Test', input: {
      ...(kind === project ? {folder:dir.path} : {shared:true,model:null,location:null}),
      ...(app ? {navigationApp:app} : {}),
    }}, c)).workspace);
  return { server, root, pi, editor, guest, set, at, make };
}

test('a registered assignment decides app authority independently of Coding and of its parent', async t => {
  const { editor, pi, guest, set, at, make } = await fixture(t);
  await set(guest, studio, 'viewer');
  const scoped = await make(editor, studio);
  const present = id => at(guest, id, r => assert.ok(r.granted.has('present')));
  await present(scoped);
  const ordinary = await make(editor);
  await assert.rejects(present(ordinary), forbidden);
  const independent = await make(editor, studio, ordinary, session);
  await present(independent);
  await at(guest, ordinary, r => assert.equal(r.granted.has('present'), false));
  await set(editor, coding, 'none');
  await present(await make(editor, studio, pi, session));
  await assert.rejects(make(editor), forbidden);
  await assert.rejects(make(editor, coding), forbidden);
  await assert.rejects(make(editor, studio, ordinary, session), forbidden);
  for (const app of ['pi.home.app','absent.app']) await assert.rejects(make(editor, app), forbidden);
  await set(editor, studio, 'viewer');
  await assert.rejects(make(editor, studio), forbidden);
  await assert.rejects(make(editor, undefined, scoped, session), forbidden);
});

test('a direct project grant permits ordinary creation but cannot bypass a foreign app restriction', async t => {
  const { root, pi, guest, set, at, make } = await fixture(t);
  const parent = await make(root);
  await at(root, parent, (r,c) => r.setRole({ party:{kind:'person', person:guest.person}, role:'editor' }, c));
  await make(guest, undefined, parent, session);
  await make(guest, coding, parent, session);
  await assert.rejects(make(guest, studio, parent, session), forbidden);
  await set(guest, studio, 'editor');
  await make(guest, studio, parent, session);
  await at(guest, pi, r => assert.equal(r.makeWorkspace, undefined));
  await set(guest, coding, 'viewer');
  await assert.rejects(make(guest, studio, parent, session), forbidden);
});

test('archive, restore and removal check the actual assigned apps including archived descendants', async t => {
  const { root, pi, editor, set, at, make } = await fixture(t);
  const nested = await make(root);
  const scoped = await make(root, studio, nested);
  const independent = await make(root, studio);
  const archive = (who,parent,workspace,archived) => at(who,parent,(r,c) => r.archiveWorkspace({workspace,archived},c));
  const remove = (parent,workspace) => at(editor,parent,(r,c) => r.removeWorkspace({workspace},c));
  await set(editor, coding, 'none');
  await archive(editor,pi,independent,true);
  await archive(editor,pi,independent,false);
  await set(editor, coding, null);
  await set(editor, studio, 'participant');
  for (const [parent,id] of [[pi,independent],[nested,scoped],[pi,nested]]) {
    await assert.rejects(archive(editor,parent,id,true), forbidden);
    await assert.rejects(remove(parent,id), forbidden);
  }
  await archive(root, pi, nested, true);
  await assert.rejects(archive(editor, pi, nested, false), forbidden);
  await assert.rejects(archive(editor, pi, scoped, false), forbidden);
  await assert.rejects(remove(pi, nested), forbidden);
  await set(editor, studio, 'editor');
  await archive(editor, pi, nested, false);
  await archive(root, nested, scoped, true);
  await set(editor, studio, 'none');
  await assert.rejects(remove(nested,scoped), forbidden);
  await assert.rejects(remove(pi,nested), forbidden);
  // A previously archived descendant stays out of both operations.
  await archive(editor, pi, nested, true);
  await archive(editor, pi, nested, false);
});

test('move uses existing and prospective app boundaries for explicit roots, both parents and descendants', async t => {
  const { root, pi, editor, set, at, make } = await fixture(t);
  const parent = await make(editor);
  const destination = await make(editor, studio);
  const pinned = await make(editor, studio, parent);
  const move = (workspace, from, to) => at(editor,from,(r,c) => r.moveWorkspace({workspace,to},c));
  const admin = id => at(root,id,(r,c) =>
    r.setRole({party:{kind:'person',person:editor.person},role:'admin'},c));
  for (const id of [parent,destination,pinned]) await admin(id);
  await set(editor, studio, 'none');
  await assert.rejects(move(pinned,parent,pi), forbidden);
  await assert.rejects(move(parent,pi,destination), forbidden);
  const ordinary = await make(editor);
  await assert.rejects(move(parent,pi,ordinary), forbidden);
  await set(editor, studio, null);
  await move(pinned,parent,pi);
  await set(editor, coding, 'none');
  await move(pinned,pi,destination);
  await move(pinned,destination,pi);
  const inherited = await make(editor, undefined, destination);
  await admin(inherited);
  await assert.rejects(move(inherited,destination,pi), forbidden);
});

test('a worker may still create under a direct grant but cannot select a different app', async t => {
  const { root, pi, at, make } = await fixture(t);
  const worker = { kind:'worker', session:await make(root, coding, pi, session) };
  const parent = await make(root);
  await at(root, parent, (r,c) => r.setRole({ party:{kind:'agent',session:worker.session}, role:'editor' }, c));
  await make(worker, undefined, parent);
  await assert.rejects(make(worker, studio, parent), forbidden);
});

test('Global makes stay available for a second app and react to role changes', async t => {
  const { pi, editor, set, at } = await fixture(t);
  await at(editor, pi, async r => {
    const offered = () => [project,session].map(kind=>r.makes.value.includes(kind));
    await set(editor, coding, 'none');
    assert.deepEqual(offered(), [true,true]);
    await set(editor, studio, 'viewer');
    assert.deepEqual(offered(), [false,false]);
    await set(editor, studio, 'editor');
    assert.deepEqual(offered(), [true,true]);
  });
});
