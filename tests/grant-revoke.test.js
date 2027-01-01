import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { join, resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { transformSync } from 'esbuild';
import { approvalTargets } from '../scripts/approval-routing.js';
import { grantTargets } from '../scripts/role-grants.js';
import { roleRequestTargets } from '../scripts/role-requests.js';
import { roleUiTargets } from '../scripts/role-ui.js';
import { projectPolicyTargets } from '../scripts/project-policy.js';
import { appRoleManagementTargets } from '../scripts/app-role-management.js';
import { appRoleTargets } from '../scripts/app-roles.js';
import { applyRules } from '../scripts/branding.js';
import { grantRevokeTargets } from '../scripts/grant-revoke.js';

const root = resolve(import.meta.dirname, '../node_modules/@earendil-works/pi-roam');
const sources = new Map();
for (const { rel, rules } of [...approvalTargets, ...grantTargets, ...roleRequestTargets,
  ...roleUiTargets, ...projectPolicyTargets, ...appRoleManagementTargets, ...appRoleTargets, ...grantRevokeTargets]) {
  if (!rel.includes('src') && !rel.endsWith('request-card.tsx') && !rel.endsWith(join('things', 'web.tsx'))) continue;
  const file = join(root, rel);
  const url = pathToFileURL(file).href;
  const before = sources.get(url) ?? readFileSync(existsSync(file + '.pui-original') ? file + '.pui-original' : file, 'utf8');
  sources.set(url, applyRules(before, rel, rules));
}
const hook = registerHooks({
  load: (url, context, next) => sources.has(url)
    ? { shortCircuit: true, format: 'module', source: sources.get(url) }
    : next(url, context),
});
const { BACKGROUND_CONTEXT: ctx, Workspace, Request, RequestInbox, SessionRequestWrites, withTicks } =
  await import('@earendil-works/pi-roam/v1');
const { AskElevation, PuiElevations } = await import('@earendil-works/pi-roam/v1/worker');
const { AskRole } = await import('@earendil-works/pi-roam/v1/web/kit');
const { Things } = await import('@earendil-works/pi-roam/v1/server');
const { TEST_MODEL_PROVIDER, testServer, owner, person } = await import('@earendil-works/pi-roam/v1/testing');
const { PersonRoles } = await import('../node_modules/@earendil-works/pi-roam/dist/src/things/lists.js');
hook.deregister();

for (const role of ['editor', 'admin']) {
  test('the original ' + role + ' issuer can revoke only their exact grant after losing app access', async t => {
    const server = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, ctx);
    t.after(() => server.close(ctx));
    const as = (principal, fn) => server.host.root(fn, ctx, { principal });
    const machine = await owner(server, ctx);
    const issuer = await person(server, { name: 'Issuer' }, ctx);
    const setRole = role => as(machine, async c => (await c.get(PersonRoles, { person: issuer.person }))
      .setAppRole({ app: 'pi.coding.app', role }, c));
    const pi = await server.host.root(async c => (await c.get(Things, {})).pi({}, c), ctx);
    await as(machine, async c => (await c.get(Workspace, { workspace: pi })).setProjectDefaults({ shared: true }, c));
    const make = (workspace, kind, input) => as(machine, async c =>
      (await (await c.get(Workspace, { workspace })).makeWorkspace({ kind, name: 'Test', input }, c)).workspace);
    const workspace = await make(pi, 'pi.coding.project', { folder: '/tmp' });
    const session = await make(workspace, 'pi.sessions.session', { model: null, location: null });
    const worker = { kind: 'worker', session };
    // Admin may be granted at a narrower workspace than the one requested.
    const target = role === 'admin' ? session : workspace;
    const elevated = () => as(worker, async c => {
      const ref = await c.get(Workspace, { workspace: target });
      return [...ref.granted].includes(role === 'admin' ? 'share' : 'rename');
    }).catch(error => {
      if (error.code === 'forbidden') return false;
      throw error;
    });
    const issue = async invocation => {
      const { request } = await as(worker, async c => (await c.get(SessionRequestWrites, { session }))
        .raise({ workspace, type: (role === 'admin' ? AskElevation : PuiElevations[role]).name,
          input: {}, why: 'test', origin: { conversation: '1', toolCall: invocation }, invocation }, c));
      const answer = { until: Date.now() + 60000, ...(role === 'admin' && { workspace: target }) };
      await as(issuer, async c => withTicks(await c.get(Request, { request }), 'respond').answer({ answer }, c));
      assert.equal(await elevated(), true);
      return request;
    };
    const revoke = (person, request) => as(person, async c =>
      withTicks(await c.get(Request, { request }), 'view').revokeGrant({}, c));
    await setRole(role);
    assert.equal(await elevated(), false);
    const old = await issue('123456');
    const current = await issue('123457');
    await setRole(role === 'admin' ? 'none' : null);
    await assert.rejects(as(issuer, c => c.get(Workspace, { workspace: pi })), { code: 'forbidden' });
    const denied = () => assert.rejects(as(issuer, c => c.get(Workspace, { workspace })), { code: 'forbidden' });
    await denied();
    const view = await as(issuer, async c => withTicks(await c.get(Request, { request: current }), 'view').read({}, c));
    assert.equal(view.youAnswered, true);
    if (role === 'admin') assert.equal(view.yourAnswer, undefined);
    assert.equal(await revoke(machine, current), null);
    assert.equal(await revoke(issuer, old), null);
    assert.equal(await elevated(), true);
    // The Coding Inbox is not reachable without Global. Enter through the
    // account section, backed only by this principal's real Inbox and Request.
    const account = accountRoute({
      page: args => as(issuer, async c => (await c.get(RequestInbox, {})).page(args, c)),
      revoke: id => revoke(issuer, id),
    });
    const [button] = await account();
    assert.equal(button.request, current);
    await button.onClick();
    assert.equal(await elevated(), false);
    await denied();
    assert.equal(await revoke(issuer, current), null);
    if (role === 'admin') {
      await setRole(role);
      const archivedGrant = await issue('123458');
      await setRole(null);
      const archive = archived => as(machine, async c =>
        (await c.get(Workspace, { workspace })).archiveWorkspace({ workspace: session, archived }, c));
      await archive(true);
      assert.equal(await revoke(issuer, archivedGrant), null);
      await archive(false);
      assert.equal(await elevated(), false);
    }
  });
}

function accountRoute({ page, revoke }) {
  let section, state, loading;
  const inbox = { data: { revision: '1' }, plain: { page } };
  const stub = () => {};
  const modules = {
    '@earendil-works/pi-roam/v1': { Request, RequestInbox, NO_TIME: 0, epochNow: Date.now, defineFacet: fn => fn },
    '@earendil-works/pi-roam/v1/web/kit': { PuiElevations, AskElevation },
    '@earendil-works/pi-roam/v1/web/preferences': { preferenceSection: (_, entry) => { section = entry; } },
    '@earendil-works/pi-roam/v1/web': {
      useMessages: () => ({ t: key => key }), componentOf: stub, pageHold: stub, requestForm: stub,
      personView: stub, groupView: stub,
      useHeld: (type, args) => {
        if (type === RequestInbox) return { kind: 'ready', held: inbox };
        assert.equal(type, Request);
        return { kind: 'ready', held: { can: { view: { revokeGrant: () => revoke(args.request) } } } };
      },
      useAction: () => ({
        run: async fn => ({ kind: 'done', value: await fn(ctx) }),
        overlap: fn => (loading = fn(ctx).then(value => ({ kind: 'done', value }))),
      }),
    },
    '@earendil-works/elanor-react': { Button: 'button' },
    './target-commands.tsx': { targetCommands: stub },
    './page-messages.ts': { page: { in: () => stub, message: key => key }, RUNG_WORD: {} },
    react: { useState: init => init === false ? [false, stub] : [state ?? init, next => { state = next; }],
      useEffect: fn => { if (!loading) fn(); } },
  };
  function load(file) {
    const source = sources.get(pathToFileURL(join(root, 'plugins/things', file)).href);
    const { code } = transformSync(source, { loader: 'tsx', format: 'cjs', jsxFactory: 'node', jsxFragment: 'fragment' });
    const mod = {};
    const node = (type, props, ...children) => ({ type, ...props, children: children.flat() });
    Function('module', 'require', 'node', 'fragment', code)(mod, name => modules[name] ?? {}, node, 'fragment');
    return mod.exports;
  }
  modules['./request-card.tsx'] = load('request-card.tsx');
  load('web.tsx').default({ serve: stub }, { contribute: stub });
  assert.equal(section?.name, 'temporary-grants');
  function buttons(item) {
    if (!item) return [];
    if (item.type === 'button') return [item];
    if (typeof item.type === 'function')
      return buttons(item.type(item)).map(button => ({ ...button, request: item.request ?? button.request }));
    return (item.children ?? []).flatMap(buttons);
  }
  return async () => {
    buttons(section.component({}));
    await loading;
    return buttons(section.component({}));
  };
}

test('resolved elevation cards offer exact revocation even with a redacted Admin decision', async () => {
  const source = sources.get(pathToFileURL(join(root, 'plugins/things/request-card.tsx')).href);
  const { code } = transformSync(source, { loader: 'tsx', format: 'cjs', jsxFactory: 'node', jsxFragment: 'fragment' });
  const calls = [];
  const modules = {
    '@earendil-works/pi-roam/v1': { Request, NO_TIME: 0, epochNow: () => 100 },
    '@earendil-works/pi-roam/v1/web/kit': { PuiElevations, AskElevation, AskRole },
    '@earendil-works/pi-roam/v1/web': {
      useMessages: () => ({ t: key => key }),
      useHeld: (type, args) => {
        assert.equal(type, Request);
        return { kind: 'ready', held: { can: { view: { revokeGrant: input => calls.push([args, input]) } } } };
      },
      useAction: () => ({ run: async fn => { await fn(ctx); return { kind: 'done' }; } }),
    },
    '@earendil-works/elanor-react': { Button: 'button' },
    './page-messages.ts': { page: { in: () => () => '' } },
    react: { useState: value => [value, () => {}] },
  };
  const mod = {};
  const node = (type, props, ...children) => ({ type, ...props, children });
  Function('module', 'require', 'node', 'fragment', code)(mod, name => modules[name] ?? {}, node, 'fragment');
  function buttons(item) {
    if (!item) return [];
    if (item.type === 'button') return [item];
    if (typeof item.type === 'function' && item.type.name === 'RevokeTemporary') return buttons(item.type(item));
    return (item.children ?? []).flatMap(buttons);
  }
  const draw = shown => buttons(mod.exports.RequestSheetView({ state: { shown, renderDescription() {}, renderForm() {} } }));
  for (const { name: type } of [AskElevation, PuiElevations.editor]) {
    const shown = { request: type, type, asker: 'Agent', place: 'Workspace', youAnswered: true, available: true, outcome: { kind: 'resolved' } };
    for (const change of [{ type: 'other' }, { youAnswered: false }, { youDeclined: true }, { outcome: null },
      { yourAnswer: { until: 50 } }])
      assert.deepEqual(draw({ ...shown, ...change }), []);
    assert.equal(draw({ ...shown, yourAnswer: { until: 0 } }).length, 1);
    const [button] = draw(shown);
    assert.ok(button);
    await button.onClick();
    assert.deepEqual(calls.pop(), [{ request: type }, {}]);
  }
});
