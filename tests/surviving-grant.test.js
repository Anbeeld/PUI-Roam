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
const { AskElevation } = await import('@earendil-works/pi-roam/v1/worker');
const { Things } = await import('@earendil-works/pi-roam/v1/server');
const { TEST_MODEL_PROVIDER, testServer, owner, person } = await import('@earendil-works/pi-roam/v1/testing');
const { PersonRoles } = await import('../node_modules/@earendil-works/pi-roam/dist/src/things/lists.js');
hook.deregister();

test('an issuer can revoke a narrowed Admin grant whose request disappeared with its original project', async t => {
  let server = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, ctx);
  t.after(() => server.close(ctx));
  const as = (principal, fn) => server.host.root(fn, ctx, { principal });
  const machine = await owner(server, ctx);
  const issuer = await person(server, { name: 'Issuer' }, ctx);
  const role = role => as(machine, async c => (await c.get(PersonRoles, { person: issuer.person }))
    .setAppRole({ app: 'pi.coding.app', role }, c));
  const pi = await server.host.root(async c => (await c.get(Things, {})).pi({}, c), ctx);
  const at = (workspace, fn) => as(machine, async c => fn(await c.get(Workspace, { workspace }), c));
  await at(pi, (r,c) => r.setProjectDefaults({ shared: true }, c));
  const make = (workspace, kind, input) => at(workspace, async (r,c) =>
    (await r.makeWorkspace({ kind, name: 'Test', input }, c)).workspace);
  const project = await make(pi, 'pi.coding.project', { folder: '/tmp' });
  const session = await make(project, 'pi.sessions.session', { model: null, location: null });
  const worker = { kind: 'worker', session };
  const elevated = () => as(worker, async c => (await c.get(Workspace, { workspace: session })).granted.has('share'));
  const inbox = (who, fn) => as(who, async c => fn(await c.get(RequestInbox, {}), c));
  const list = who => inbox(who, (r,c) => r.survivingGrants({}, c));
  const revoke = (who, request) => inbox(who, (r,c) => r.revokeSurvivingGrant({ request }, c));
  const issue = async (workspace, invocation) => {
    const { request } = await as(worker, async c => (await c.get(SessionRequestWrites, { session }))
      .raise({ workspace, type: AskElevation.name, input: {}, why: 'test',
        origin: { conversation: '1', toolCall: invocation }, invocation }, c));
    await as(issuer, async c => withTicks(await c.get(Request, { request }), 'respond')
      .answer({ answer: { until: 0, workspace: session } }, c));
    return request;
  };
  await role('admin');
  const stale = await issue(project, '1000');
  const request = await issue(project, '1001');
  await role('none');
  await at(project, (r,c) => r.moveWorkspace({ workspace: session, to: pi }, c));
  await at(pi, (r,c) => r.removeWorkspace({ workspace: project }, c));
  await assert.rejects(as(issuer, c => c.get(Workspace, { workspace: session })), { code: 'forbidden' });
  await t.waitFor(() => assert.rejects(as(issuer, c => c.get(Request, { request })), { code: 'forbidden' }));
  assert.equal(await elevated(), true);
  server = await server.restart(ctx);
  const rows = await list(issuer);
  assert.equal(rows.length, 1);
  assert.ok(rows[0].grantedAt > 0);
  assert.deepEqual(rows[0], { request, grantedAt: rows[0].grantedAt });
  assert.deepEqual(await list(machine), []);
  for (const [who, id] of [[issuer, stale], [issuer, ''], [machine, request]]) {
    assert.equal(await revoke(who, id), null);
    assert.equal(await elevated(), true);
  }
  await preferences(rows, id => revoke(issuer, id));
  assert.equal(await elevated(), false);
  assert.deepEqual(await list(issuer), []);
  await role('admin');
  const parent = await make(pi, 'pi.coding.project', { folder: '/tmp' });
  await at(pi, (r,c) => r.moveWorkspace({ workspace: session, to: parent }, c));
  const replacement = await issue(parent, '1002');
  await role(null);
  assert.deepEqual(await list(issuer), []);
  await revoke(issuer, request);
  await revoke(issuer, replacement);
  assert.equal(await elevated(), true);
});

// Run the actual account section while the ordinary history page is empty.
async function preferences(rows, revoke) {
  const source = sources.get(pathToFileURL(join(root, 'plugins/things/request-card.tsx')).href);
  const { code } = transformSync(source, { loader: 'tsx', format: 'cjs', jsxFactory: 'node', jsxFragment: 'fragment' });
  const inbox = { plain: {
    page: async () => ({ rows: [] }),
    survivingGrants: async () => rows,
    revokeSurvivingGrant: ({ request }) => revoke(request),
  } };
  const state = [], tasks = [];
  let index = 0;
  const modules = {
    '@earendil-works/pi-roam/v1': { RequestInbox },
    '@earendil-works/pi-roam/v1/web': {
      useMessages: () => ({ t: key => key }),
      useHeld: type => { assert.equal(type, RequestInbox); return { kind: 'ready', held: inbox }; },
      useAction: () => ({
        run: async fn => ({ kind: 'done', value: await fn(ctx) }),
        overlap: fn => {
          const action = fn(ctx).then(value => ({ kind: 'done', value }));
          tasks.push(action);
          return action;
        },
      }),
    },
    '@earendil-works/elanor-react': { Button: 'button' },
    './page-messages.ts': { page: { in: () => () => {} }, RUNG_WORD: {} },
    react: { useState: init => {
      const i = index++;
      return [state[i] ?? init, value => { state[i] = typeof value === 'function' ? value(state[i]) : value; }];
    }, useEffect: fn => { if (state.length === 0) fn(); } },
  };
  const mod = {};
  const node = (type, props, ...children) => ({ type, ...props, children: children.flat() });
  Function('module', 'require', 'node', 'fragment', code)(mod, name => modules[name] ?? {}, node, 'fragment');
  function buttons(item) {
    if (!item) return [];
    if (item.type === 'button') return [item];
    if (typeof item.type === 'function') return buttons(item.type(item));
    return (item.children ?? []).flatMap(buttons);
  }
  buttons(mod.exports.IssuedGrants());
  await Promise.all(tasks);
  index = 0;
  const controls = buttons(mod.exports.IssuedGrants());
  assert.equal(controls.length, 1);
  await controls[0].onClick();
  index = 0;
  assert.equal(buttons(mod.exports.IssuedGrants()).length, 0);
}
