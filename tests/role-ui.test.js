import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { approvalTargets } from '../scripts/approval-routing.js';
import { grantTargets } from '../scripts/role-grants.js';
import { applyRules } from '../scripts/branding.js';
import { roleRequestTargets } from '../scripts/role-requests.js';
import { projectPolicyTargets } from '../scripts/project-policy.js';
import { projectIdentityTargets } from '../scripts/project-identity.js';
import { roleUiTargets } from '../scripts/role-ui.js';

const root = resolve(import.meta.dirname, '../node_modules/@earendil-works/pi-roam');
const paths = new Map();
const read = rel => {
  const path = resolve(root, rel);
  return readFileSync(existsSync(path + '.pui-original') ? path + '.pui-original' : path, 'utf8');
};
for (const { rel, rules } of [...approvalTargets, ...grantTargets, ...roleRequestTargets, ...roleUiTargets, ...projectPolicyTargets, ...projectIdentityTargets]) {
  if (!rel.includes('plugins') && !rel.replace(/\\/g, '/').startsWith('dist/src/')) continue;
  const url = pathToFileURL(resolve(root, rel)).href;
  paths.set(url, applyRules(paths.get(url) ?? read(rel), rel, rules));
}
const source = rel => paths.get(pathToFileURL(resolve(root, rel)).href);
const hook = registerHooks({
  load: (url, context, next) => paths.has(url)
    ? { shortCircuit: true, format: 'module', source: paths.get(url) }
    : next(url, context),
});
const { Things } = await import('@earendil-works/pi-roam/v1/server');
const { TEST_MODEL_PROVIDER, testHarness, testServer, owner } = await import('@earendil-works/pi-roam/v1/testing');
const { fauxAssistantMessage, fauxToolCall } = await import('@earendil-works/pi-roam/v1/worker');
const { BACKGROUND_CONTEXT: ctx, checkValue, Request, SessionElevations, until, withTicks, uuidv7 } = await import('@earendil-works/pi-roam/v1');
const { requestTools } = await import(pathToFileURL(resolve(root, 'dist/plugins/harness/request-tools.js')));
hook.deregister();

test('ask_elevation describes the minimum roles and keeps the legacy call valid', () => {
  const tools = requestTools('source');
  const ask = tools.find(tool => tool.name.endsWith('__ask_elevation'));
  const base = { workspace: 'target', why: 'Create a project' };
  assert.equal(checkValue(ask.parameters, base), undefined);
  for (const role of ['viewer', 'participant', 'editor', 'admin']) {
    assert.equal(checkValue(ask.parameters, { ...base, role }), undefined);
  }
  for (const role of ['owner', 'none', null, '']) assert.ok(checkValue(ask.parameters, { ...base, role }));
  assert.ok(checkValue(ask.parameters, { ...base, why: '' }));
  assert.match(ask.description, /approval/i);
  assert.match(ask.parameters.properties.role.description, /viewer.*participant.*editor.*project.*admin.*private/i);
  assert.match(ask.parameters.properties.workspace.description, /peer session/i);
  for (const name of ['role-fix', 'agent-make', 'agent-tools']) {
    assert.doesNotMatch(source('plugins/harness/' + name + '.ts'), /asks for Admin for your session|for Admin \(an elevation\)/);
  }
});

test('lower approval forms constrain duration and target, label grants and allow issuer revocation', () => {
  const actions = source('plugins/things/request-actions.tsx');
  const form = actions.slice(actions.indexOf('export function TemporaryForm'), actions.indexOf('function ElevationFields'));
  assert.match(form, /form\.input\.readers/);
  assert.match(form, /value !== "takeBack"/);
  assert.match(form, /form\.answer\(\{ until: epochPlus\(epochNow\(\), SPANS\[end\]\) \}\)/);
  assert.doesNotMatch(form, /where:|NO_TIME/);
  const card = source('plugins/things/request-card.tsx');
  assert.match(card, /useHeld\(Request, \{ request \}, \[\]\)/);
  assert.match(card, /access\.revokeGrant\(\{\}, ctx\)/);
  assert.match(source('plugins/things/web.tsx'), /requestForm\(self, PuiElevations\[role\], TemporaryForm/);
  assert.match(source('plugins/coding/session-elevated.tsx'), /row\.role \?\? "admin"/);
});

test('Code Mode requests Editor and drops it through the live session list', async t => {
  const server = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, ctx);
  let h;
  t.after(async () => {
    try { await h?.close(ctx); } finally { await server.close(ctx); }
  });
  const author = await owner(server, ctx);
  h = await testHarness(server, { plugins: [], settings: 'agent thing' }, ctx);
  const asOwner = fn => server.host.root(fn, ctx, { principal: author });
  const workspace = await asOwner(async c => (await c.get(Things, {})).pi({}, c));
  const roles = () => asOwner(async c => {
    const dock = await c.get(SessionElevations, { workspace: h.session });
    return (await until(dock.elevations, () => true, c)).rows.map(row => row.role);
  });
  async function run(name, args) {
    const code = `console.log(await tools.pi__things__workspace__${name}(${JSON.stringify(args)}))`;
    h.respond([fauxAssistantMessage(fauxToolCall('codemode', { code }), { stopReason: 'toolUse' }), fauxAssistantMessage('done')]);
    const harness = await h.harness(ctx);
    const id = await harness.submit(undefined, {
      text: 'Please do this', requestId: `sessions:${author.person}:${uuidv7()}`, author,
    }, ctx);
    assert.equal((await (await harness.durable.submission(id, ctx)).wait(ctx)).status, 'done');
    const { text } = h.results().at(-1);
    assert.match(text, /Script completed/);
    return text;
  }
  const receipt = await run('ask_elevation', { workspace, role: 'editor', why: 'Create a project' });
  const request = receipt.match(/"request":"([^"]+)"/)[1];
  assert.deepEqual(await roles(), []);
  await asOwner(async c => withTicks(await c.get(Request, { request }), 'respond')
    .answer({ answer: { until: Date.now() + 60_000 } }, c));
  assert.deepEqual(await roles(), ['editor']);
  await run('drop_elevation', { workspace });
  assert.deepEqual(await roles(), []);
  await run('drop_elevation', { workspace });
});
