import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { appProviderPolicyTargets } from '../scripts/app-provider-policy.js';
import { appTransferTargets } from '../scripts/app-transfer.js';
import { appRegistrySettingsTargets } from '../scripts/app-registry-settings.js';
import { installAppPolicy } from './fixtures/app-policy.js';
import { appFixture } from './fixtures/app-registry.js';

const { hook, url, builtIns } = installAppPolicy([
  ...appProviderPolicyTargets, ...appTransferTargets, ...appRegistrySettingsTargets,
]);
const { BACKGROUND_CONTEXT: ctx, Me } = await import('@earendil-works/pi-roam/v1');
const { Things } = await import('@earendil-works/pi-roam/v1/server');
const { TEST_MODEL_PROVIDER, TEST_PLACES, Place, testServer, testModelProvider, owner, person } =
  await import('@earendil-works/pi-roam/v1/testing');
const { PersonRoles, PuiProviderApps } = await import(url('dist/src/things/lists.js'));
hook.deregister();

const studio = 'test.studio.app', coding = 'pi.coding.app';
const missing = 'test.studio.unknown';

async function fixture(t) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'pui-registry-settings-'));
  const app = appFixture(join(dir.path, 'studio'));
  const server = await testServer({ builtIn: builtIns(dir.path), plugins: [
    app, TEST_MODEL_PROVIDER, TEST_PLACES,
  ] }, ctx);
  t.after(async () => {
    try { await server.close(ctx); } finally { dir.remove(); }
  });
  const by = await owner(server, ctx);
  const as = (principal, run) => server.host.root(run, ctx, { principal });
  const pi = await as(by, async c => (await c.get(Things, {})).pi({}, c));
  const user = await person(server, { name: 'Member', in: [pi] }, ctx);
  const admin = await person(server, { name: 'Global Admin', role: 'admin', in: [pi] }, ctx);
  const thing = await testModelProvider(server, { workspace: pi, name: 'Provider', by }, ctx);
  const manage = (run, who = by) => as(who, async c =>
    run(await c.get(PersonRoles, { person: user.person }), c));
  const provider = (run, who = by) => as(who, async c => run(await c.get(PuiProviderApps, { thing }), c));
  const grant = (app, role, who) => manage((r, c) => r.setAppRole({ app, role }, c), who);
  const bind = (app, who) => manage((r, c) => r.setAppKind({ kind: Place.name, app }, c), who);
  const lock = (apps, who) => provider((r, c) => r.setApps({ apps }, c), who);
  const withdraw = async () => {
    appFixture(app, 'test.studio', ['other']);
    await server.apply(ctx);
    await t.waitFor(async () => as(by, async c => {
      const entries = (await c.get(Me, {})).registeredApps.value;
      assert.equal(entries.some(({ id }) => id === studio), false);
    }));
  };
  return { admin, grant, bind, lock, manage, provider, withdraw };
}

test('only owners can grant, bind and allow registered business apps', async t => {
  const { admin, grant, bind, lock, manage, provider } = await fixture(t);
  await assert.rejects(grant(studio, 'admin', admin), { code: 'forbidden' });
  await assert.rejects(bind(studio, admin), { code: 'forbidden' });
  await assert.rejects(lock([studio], admin), { code: 'forbidden' });
  for (const id of [missing, 'pi.home.app']) {
    await assert.rejects(grant(id, 'viewer'), { code: 'invalid' });
    await assert.rejects(bind(id), { code: 'invalid' });
    await assert.rejects(lock([coding, id]), { code: 'invalid' });
  }
  await manage(r => {
    assert.deepEqual(r.appRoles.value, []);
    assert.deepEqual(r.appKinds.value, []);
  });
  await provider(r => assert.equal(r.apps.value, null));
});

test('registration withdrawal preserves saved policy and allows explicit cleanup only', async t => {
  const { grant, bind, lock, manage, provider, withdraw } = await fixture(t);
  await grant(studio, 'none');
  await bind(studio);
  await lock([studio, coding]);
  await withdraw();
  await assert.rejects(grant(studio, 'admin'), { code: 'invalid' });
  await manage(r => {
    assert.deepEqual(r.appRoles.value, [{ app: studio, role: 'none' }]);
    assert.deepEqual(r.appKinds.value, [{ app: studio, kind: Place.name }]);
  });
  await provider(r => assert.deepEqual(r.apps.value, [studio, coding]));
  await lock([studio]);
  await provider(r => assert.deepEqual(r.apps.value, [studio]));
  await lock([]);
  await bind(null);
  await grant(studio, null);
  await assert.rejects(bind(studio), { code: 'invalid' });
  await assert.rejects(lock([studio]), { code: 'invalid' });
  await manage(r => {
    assert.deepEqual(r.appRoles.value, []);
    assert.deepEqual(r.appKinds.value, []);
  });
  await provider(r => assert.deepEqual(r.apps.value, []));
});
