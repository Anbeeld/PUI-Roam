import assert from 'node:assert/strict';
import { mkdtempDisposableSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { transformSync } from 'esbuild';
import { appProviderPolicyTargets } from '../scripts/app-provider-policy.js';
import { installAppPolicy } from './fixtures/app-policy.js';
import { appFixture } from './fixtures/app-registry.js';

const { hook, url, builtIns, sources } = installAppPolicy(appProviderPolicyTargets);
const { BACKGROUND_CONTEXT: ctx, Workspace } = await import('@earendil-works/pi-roam/v1');
const { Things } = await import('@earendil-works/pi-roam/v1/server');
const { SessionModels } = await import('@earendil-works/pi-roam/v1/providers');
const { TEST_MODEL_PROVIDER, testServer, testModelProvider, owner, person } = await import('@earendil-works/pi-roam/v1/testing');
const { PersonRoles, PuiProviderApps } = await import(url('dist/src/things/lists.js'));
const { modelOfferedCheck } = await import(url('dist/plugins/sessions/choice-checks.js'));
const { checkRequirements } = await import(url('dist/src/things/requires.js'));
hook.deregister();

const studio = 'test.studio.app', coding = 'pi.coding.app';
async function fixture(t) {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'pui-provider-policy-'));
  let server;
  t.after(async () => {
    try { await server?.close(ctx); } finally { dir.remove(); }
  });
  server = await testServer({ builtIn: builtIns(dir.path), plugins: [
    appFixture(join(dir.path, 'studio')), TEST_MODEL_PROVIDER,
  ] }, ctx);
  const by = await owner(server, ctx);
  const as = (principal, fn) => server.host.root(fn, ctx, { principal });
  const pi = await as(by, async c => (await c.get(Things, {})).pi({}, c));
  const provider = (workspace, name) => testModelProvider(server, { workspace, name, by }, ctx);
  const lock = (thing, apps) => as(by, async c => (await c.get(PuiProviderApps, { thing })).setApps({ apps }, c));
  const make = (workspace, kind, navigationApp, provider) => as(by, async c => {
    const model = provider ? { provider, model: 'faux-1', thinking: 'off' } : null;
    const args = kind === 'pi.coding.project' ? { folder: dir.path } : { location: null };
    const input = { ...args, model, ...(navigationApp && { navigationApp }) };
    return (await (await c.get(Workspace, { workspace })).makeWorkspace({ kind, name: 'New', input }, c)).workspace;
  });
  const studioModel = await provider(pi, 'Studio');
  const codingModel = await provider(pi, 'Coding');
  await lock(studioModel, [studio]);
  await lock(codingModel, [coding]);
  return { server, pi, by, as, provider, make, lock, studioModel, codingModel };
}

test('new sessions and projects validate the selected model in their actual destination', async t => {
  const { make, pi, studioModel, codingModel } = await fixture(t);
  const session = 'pi.sessions.session', project = 'pi.coding.project';
  await assert.rejects(make(pi, session, studio, codingModel), { code: 'forbidden' });
  await assert.rejects(make(pi, project, studio, codingModel), { code: 'forbidden' });
  await make(pi, session, studio, studioModel);
  const parent = await make(pi, project, studio, studioModel);
  await make(parent, session, undefined, studioModel);
  await make(parent, session, coding, codingModel);
  await assert.rejects(make(parent, session, coding, studioModel), { code: 'forbidden' });
});

test('held previews stay independent by app and obey workspace availability and live locks', async t => {
  const { pi, by, as, provider, make, lock, studioModel, codingModel } = await fixture(t);
  const parent = await make(pi, 'pi.coding.project', coding);
  const local = await provider(parent, 'Local');
  await lock(local, [studio]);
  const listed = (r, expected) => t.waitFor(() => {
    assert.ok(r.complete.value);
    assert.deepEqual(new Set(r.providers.value), new Set(expected));
    assert.deepEqual(new Set(r.listed.value.rows.map(row => row.provider)), new Set(expected));
  });
  await as(by, async c => {
    const models = (workspace, agents) => c.get(SessionModels, { workspace, agents });
    const global = await models(pi, 'new');
    const other = await models(pi, 'new:' + studio);
    const nested = await models(parent, 'new:' + studio);
    const watches = await Promise.all([global, other, nested].map(r => r.listed.watch(c)));
    for (const watch of watches) watch.start(async () => {});
    try {
      await listed(global, [codingModel]);
      await listed(other, [studioModel]);
      await listed(nested, [studioModel, local]);
      await lock(studioModel, [coding]);
      await listed(other, []);
      await listed(global, [codingModel, studioModel]);
      await listed(nested, [local]);
    } finally { await Promise.all(watches.map(w => w.stop())); }
  });
});

test('a preview cannot bypass presence, app denial or worker admission', async t => {
  const { server, pi, by, as, make } = await fixture(t);
  const guest = await person(server, { name: 'Guest' }, ctx);
  const member = await person(server, { name: 'Member', in: [pi] }, ctx);
  const deny = app => as(by, async c => (await c.get(PersonRoles, { person: member.person })).setAppRole({ app, role: 'none' }, c));
  const preview = (who, agents, workspace = pi) => as(who, async c => {
    const offered = await c.get(SessionModels, { workspace, agents });
    assert.equal(offered.definition, undefined);
    assert.equal(offered.list, undefined);
  });
  const session = await make(pi, 'pi.sessions.session', coding);
  await preview(member, 'new:' + studio);
  await assert.rejects(preview(member, 'own:' + studio), { code: 'invalid' });
  const project = await make(pi, 'pi.coding.project', studio);
  await as(by, async c => (await c.get(Workspace, { workspace: project })).setRole({
    party: { kind: 'person', person: guest.person }, role: 'editor',
  }, c));
  await preview(guest, 'new', project);
  const foreign = await make(pi, 'pi.coding.project', coding);
  await as(by, async c => (await c.get(Workspace, { workspace: foreign })).setRole({
    party: { kind: 'person', person: guest.person }, role: 'editor',
  }, c));
  await preview(guest, 'new', foreign);
  await assert.rejects(preview(guest, 'new:' + coding, project), { code: 'forbidden' });
  await preview({ kind: 'worker', session }, 'new:' + coding, session);
  await assert.rejects(preview({ kind: 'worker', session }, 'new:' + studio, session), { code: 'forbidden' });
  await deny(studio);
  await deny(coding);
  for (const [who, agents] of [[member, 'new:' + studio], [member, 'new'], [by, 'new:missing.app'],
    [by, 'new:pi.home.app'], [{ kind: 'worker', session }, 'new:' + studio], [guest, 'new:' + studio]])
    await assert.rejects(preview(who, agents), { code: 'forbidden' });
});

test('a provider blocked between offer lookup and commit fails the make requirement', () => {
  const requirement = modelOfferedCheck('parent', { provider: 'vendor', model: 'faux-1' }, studio);
  let usable = true;
  const checks = [];
  const rules = { newAgentsTicks(...args) { checks.push(args); return usable ? ['use'] : []; } };
  checkRequirements(rules, [requirement]);
  usable = false;
  assert.throws(() => checkRequirements(rules, [requirement]), { code: 'forbidden' });
  assert.deepEqual(checks, [['parent', 'vendor', studio], ['parent', 'vendor', studio]]);
});

test('web hooks use the drawing app only for prospective agents', () => {
  for (const file of ['plugins/providers/contract.web.ts', 'dist/plugins/providers/contract.web.js', 'plugins/sessions/first-login.tsx']) {
    const login = file.endsWith('.tsx');
    const code = transformSync(sources.get(url(file)) + (login ? '\nexport { FirstLoginAt };' : ''),
      { loader: 'tsx', format: 'cjs', jsx: 'automatic' }).code;
    let app, params;
    const output = {}, stop = Symbol('read');
    const imports = {
      '@earendil-works/pi-roam/v1/web/kit': { useDrawingApp: () => app },
      '@earendil-works/pi-roam/v1/web': {
        plugin: () => ({ component() {}, registry() {} }), useMessages: () => ({}),
        useHeld(_type, input) { params = input; throw stop; },
      },
      react: { useMemo: fn => fn() },
    };
    Function('module', 'require', code)(output, name => imports[name] ?? {});
    for (const id of [undefined, 'pi.home.app', studio, coding]) {
      app = id;
      const call = agents => login ? output.exports.FirstLoginAt({ workspace: 'here' })
        : output.exports.useSessionModels('here', agents);
      assert.throws(() => call('new'), err => err === stop);
      assert.deepEqual(params, { workspace: 'here', agents: id === studio || id === coding ? 'new:' + id : 'new' });
      if (!login) {
        assert.throws(() => call('own'), err => err === stop);
        assert.deepEqual(params, { workspace: 'here', agents: 'own' });
      }
    }
  }
});
