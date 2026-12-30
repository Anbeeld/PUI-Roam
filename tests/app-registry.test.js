import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdtempDisposableSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { appRegistryTargets } from '../scripts/app-registry.js';
import { appRoleManagementTargets } from '../scripts/app-role-management.js';
import { appRoleTargets } from '../scripts/app-roles.js';
import { applyRules } from '../scripts/branding.js';
import { appFixture } from './fixtures/app-registry.js';

const root = resolve(import.meta.dirname, '../node_modules/@earendil-works/pi-roam');
const sources = new Map(), plugins = new Map();
for (const { rel, rules } of [...appRoleManagementTargets, ...appRegistryTargets, ...appRoleTargets]) {
  const path = join(root, rel);
  const pristine = existsSync(path + '.pui-original') ? path + '.pui-original' : path;
  const url = pathToFileURL(realpathSync(path)).href;
  const source = applyRules(sources.get(url) ?? readFileSync(pristine, 'utf8'), rel, rules);
  sources.set(url, source);
  if (rel.startsWith('plugins')) plugins.set(rel, source);
}
const hook = registerHooks({
  load: (url, context, next) => sources.has(url)
    ? { shortCircuit: true, format: 'module', source: sources.get(url) }
    : next(url, context),
});
const { BACKGROUND_CONTEXT: ctx, Me, Workspace } = await import('@earendil-works/pi-roam/v1');
const { Things } = await import('@earendil-works/pi-roam/v1/server');
const { owner, person, testServer } = await import('@earendil-works/pi-roam/v1/testing');
const { PersonRoles } = await import('../node_modules/@earendil-works/pi-roam/dist/src/things/lists.js');
hook.deregister();

const studio = 'test.studio.app';
const coding = 'pi.coding.app';
const system = ['pi.chrome.plugins', 'pi.home.app', 'pi.onboarding.app'];

test('registration follows the applied plugin namespace, current roles and direct guest access', async t => {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'pui-registered-'));
  let server;
  t.after(async () => {
    try { await server?.close(ctx); } finally { dir.remove(); }
  });
  const builtIn = join(dir.path, 'plugins');
  cpSync(join(root, 'plugins'), builtIn, { recursive: true });
  for (const [file, source] of plugins) writeFileSync(join(dir.path, file), source);
  const registered = appFixture(join(dir.path, 'folder-not-namespace'), 'test.studio', ['app', 'design']);
  const imposter = appFixture(join(dir.path, 'other'), 'other.sample');
  writeFileSync(join(imposter, 'server.ts'), `
    import { defineFacet } from '@earendil-works/pi-roam/v1';
    import { appServer } from '@earendil-works/pi-roam/v1/server';
    export default defineFacet((_host, self) => {
      appServer(self, 'pi.coding.app');
      appServer(self, 'test.studio.hidden');
      appServer(self, 'other.sample.repeated');
      appServer(self, 'other.sample.repeated');
    });
  `);
  server = await testServer({ builtIn, plugins: [registered, imposter] }, ctx);
  const machine = await owner(server, ctx);
  const as = (principal, fn) => server.host.root(fn, ctx, { principal });
  const pi = await as(machine, async c => (await c.get(Things, {})).pi({}, c));
  const guest = await person(server, { name: 'Guest' }, ctx);
  const member = await person(server, { name: 'Member', in: [pi] }, ctx);
  const manage = (target, app, role) => as(machine, async c =>
    (await c.get(PersonRoles, { person: target.person })).setAppRole({ app, role }, c));
  const read = me => me.registeredApps.value.map(row => row.id).sort();
  const expected = [...system, coding, studio, 'test.studio.design'].sort();
  await as(machine, async c => {
    const me = await c.get(Me, {});
    assert.deepEqual(read(me), expected);
    assert.deepEqual(me.registeredApps.value.find(row => row.id === studio),
      { id: studio, plugin: 'folder-not-namespace' });
    assert.deepEqual(me.registeredApps.value.find(row => row.id === coding), { id: coding, plugin: 'coding' });
  });
  await as(member, async c => {
    const me = await c.get(Me, {});
    assert.deepEqual(read(me), expected);
    await manage(member, coding, 'none');
    assert.deepEqual(read(me), expected.filter(id => id !== coding));
    await manage(member, coding, null);
    assert.deepEqual(read(me), expected);
  });
  await as(guest, async c => {
    const me = await c.get(Me, {});
    assert.deepEqual(read(me), system);
    await manage(guest, studio, 'viewer');
    assert.deepEqual(read(me), [...system, studio]);
    await manage(guest, studio, null);
    assert.deepEqual(read(me), system);
    const project = await as(machine, async call =>
      (await call.get(Workspace, { workspace: pi })).makeWorkspace({
        kind: 'pi.coding.project', name: 'Shared with guest', input: { folder: dir.path },
      }, call));
    const grant = role => as(machine, async call =>
      (await call.get(Workspace, { workspace: project.workspace })).setRole({
        party: { kind: 'person', person: guest.person }, role,
      }, call));
    await grant('viewer');
    assert.deepEqual(read(me), [...system, coding].sort());
    await manage(guest, coding, 'none');
    assert.deepEqual(read(me), system);
    await manage(guest, coding, null);
    await grant('none');
    assert.deepEqual(read(me), system);
  });
  // A live page must lose a withdrawn registration even while the server
  // facet, its directory and the app's prior role rows still exist.
  const client = await server.client(member, ctx);
  await client.root(async c => {
    const me = await c.get(Me, {});
    assert.deepEqual(read(me), expected);
    appFixture(registered, 'test.studio', ['design']);
    await server.apply(ctx);
    await eventually(() => assert.deepEqual(read(me), expected.filter(id => id !== studio)));
    appFixture(registered, 'test.studio', ['app', 'design']);
    await server.apply(ctx);
    await eventually(() => assert.deepEqual(read(me), expected));
  }, ctx);
  assert.deepEqual(server.errors, []);
});

async function eventually(assertion) {
  for (let i = 0; i < 100; i++) {
    try { return assertion(); } catch (error) {
      if (!(error instanceof assert.AssertionError)) throw error;
      await delay(20);
    }
  }
  assertion();
}
