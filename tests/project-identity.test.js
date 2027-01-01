import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { registerHooks, stripTypeScriptTypes } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { approvalTargets } from '../scripts/approval-routing.js';
import { grantTargets } from '../scripts/role-grants.js';
import { applyRules } from '../scripts/branding.js';
import { roleRequestTargets } from '../scripts/role-requests.js';
import { roleUiTargets } from '../scripts/role-ui.js';
import { projectPolicyTargets } from '../scripts/project-policy.js';
import { projectIdentityTargets } from '../scripts/project-identity.js';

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

// testHarness installs a minimal sessions facet. Load the real delivery RPC too.
const fixture = 'dist/src/api/v1/testing/test-harness.js';
const url = rel => pathToFileURL(resolve(root, rel)).href;
paths.set(url('dist/plugins/sessions/request-delivery.js'), stripTypeScriptTypes(
  paths.get(url('plugins/sessions/request-delivery.ts')).replaceAll('.ts"', '.js"')));
paths.set(url(fixture), 'import { serveRequestDeliveries } from "../../../../plugins/sessions/request-delivery.js";\n' +
  read(fixture).replace('sessionTools(host);', 'sessionTools(host); serveRequestDeliveries(host);'));
// Exercise the same project tool both directly and behind Code Mode.
const installed = 'dist/plugins/harness/installed-tool.js';
paths.set(url(installed), paths.get(url(installed)).replace('if (tool.direct !== true)', 'if (tool.direct !== true && tool.name !== "pi__coding__project__make")'));
const hook = registerHooks({
  resolve: (spec, context, next) => spec === '../../../../plugins/sessions/request-delivery.js'
    ? { url: url('dist/plugins/sessions/request-delivery.js'), shortCircuit: true }
    : next(spec, context),
  load: (url, context, next) => paths.has(url)
    ? { shortCircuit: true, format: 'module', source: paths.get(url) }
    : next(url, context),
});
const { Things, SessionDeliveries } = await import('@earendil-works/pi-roam/v1/server');
const { TEST_MODEL_PROVIDER, testHarness, testServer, owner, person } = await import('@earendil-works/pi-roam/v1/testing');
const { fauxAssistantMessage, fauxToolCall, InboxDoc } = await import('@earendil-works/pi-roam/v1/worker');
const { BACKGROUND_CONTEXT: ctx, Workspace, Request, withTicks, uuidv7 } = await import('@earendil-works/pi-roam/v1');
const { RequestDeliveries } = await import(url('dist/plugins/sessions/own.js'));
hook.deregister();

test('access expiry stays in idle context and steers an ongoing run', { timeout: 15_000 }, async t => {
  const server = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, ctx);
  t.after(() => server.close(ctx));
  const h = await testHarness(server, { plugins: [], settings: 'agent thing' }, ctx);
  t.after(() => h.close(ctx));
  const open = await h.harness(ctx);
  const root = await open.durable.root(ctx);
  const deliver = text => h.host.root(async c => (await c.get(RequestDeliveries, { session: h.session })).deliver({
    kind: 'elevation', id: 'elevation:' + text, conversation: String(root.id), why: 'expired', place: 'Root', text,
  }, c), ctx, { principal: { kind: 'server' } });
  const requests = [];
  const answer = ({ messages }) => {
    requests.push(messages.filter(m => m.role === 'user').map(m => m.content));
    return fauxAssistantMessage('done');
  };
  h.respond([answer, answer, answer]);
  assert.equal((await h.ask('hello', ctx)).status, 'done');
  await root.waitForIdle(ctx);
  const idle = await deliver('idle expiry');
  assert.equal(idle.kind, 'delivered');
  assert.deepEqual(await deliver('idle expiry'), idle);
  const record = text => root.commit(tx => tx.submissionByRequest(root.id, 'elevation:' + text), ctx);
  await root.waitForIdle(ctx);
  assert.equal(requests.length, 1);
  assert.equal((await record('idle expiry')).status, 'done');
  assert.equal((await h.ask('continue', ctx)).status, 'done');
  assert.equal(requests[1].filter(text => text === 'idle expiry').length, 1);

  // Hold the model response until the worker has admitted the steer.
  const queued = Promise.withResolvers();
  const watch = open.durable.observeCommits({
    advance: ({ changes }) => {
      if (changes.some(c => c.type === 'submission' && c.value.requestId === 'elevation:busy expiry'
          && c.value.status === 'queued')) queued.resolve();
    },
    end: () => {},
  });
  t.after(() => watch.detach());
  let placement, mode;
  h.respond([async request => {
    placement = deliver('busy expiry');
    await queued.promise;
    mode = (await open.durable.snapshot(InboxDoc, root.id, ctx)).items.at(-1).mode;
    return answer(request);
  }, answer]);
  assert.equal((await h.ask('work', ctx)).status, 'done');
  assert.equal((await placement).kind, 'delivered');
  const steer = await record('busy expiry');
  assert.equal(steer.type, 'input');
  assert.equal(mode, 'steer');
  await (await open.durable.submission(steer.id, ctx)).wait(ctx);
  assert.ok(requests.at(-1).includes('busy expiry'));
});

test('agent project follows the signed-in requester across Editor approval', { timeout: 45_000 }, async t => {
  const server = await testServer({ plugins: [TEST_MODEL_PROVIDER] }, ctx);
  let h;
  t.after(async () => {
    try { await h?.close(ctx); } finally { await server.close(ctx); }
  });
  const admin = await owner(server, ctx);
  h = await testHarness(server, { plugins: [resolve(root, 'plugins/coding')], settings: 'agent thing' }, ctx);
  const asOwner = fn => server.host.root(fn, ctx, { principal: admin });
  const workspace = await asOwner(async c => (await c.get(Things, {})).pi({}, c));
  const author = await person(server, { name: 'Editor', in: [workspace] }, ctx);
  await asOwner(async c => (await c.get(Workspace, { workspace })).setProjectDefaults({ shared: false }, c));
  const harness = await h.harness(ctx);
  const rpc = (session, call, context) => h.host.root(async c =>
    call(await c.get(RequestDeliveries, { session }), c), context, { principal: { kind: 'server' } });
  // Production routes to a child process. testHarness keeps its own worker in-process.
  const bridge = (await server.host.registry(SessionDeliveries, ctx)).value;
  bridge.projectAuthor = async (session, payload, context) => {
    assert.equal(session, h.session);
    return rpc(session, async (worker, c) => {
      const parsed = JSON.parse(payload);
      const other = JSON.stringify({ ...parsed, expected: { ...parsed.expected, name: 'Wrong invocation' } });
      assert.equal(await worker.projectAuthor({ payload: other }, c), null);
      if (parsed.invocation) {
        for (const change of [{ marker: uuidv7() }, { callId: 'other' }, { taskId: 0 }]) {
          const forged = JSON.stringify({ ...parsed, invocation: { ...parsed.invocation, ...change } });
          assert.equal(await worker.projectAuthor({ payload: forged }, c), null);
        }
      }
      const sender = await worker.projectAuthor({ payload }, c);
      assert.equal(await worker.projectAuthor({ payload }, c), null, 'cannot reuse a successful lookup');
      return sender;
    }, context);
  };
  const notice = Promise.withResolvers();
  bridge.deliver = async (session, delivery, context) => {
    const result = await rpc(session, (worker, c) => worker.deliver(delivery, c), context);
    if (delivery.kind === 'notice') notice.resolve();
    return result;
  };
  async function run(name, args, sender = author, claimed = sender) {
    const code = `console.log(await tools.${name}(${JSON.stringify(args)}))`;
    h.respond([fauxAssistantMessage(fauxToolCall('codemode', { code }), { stopReason: 'toolUse' }), fauxAssistantMessage('done')]);
    const id = await harness.submit(undefined, {
      text: 'Please do this', requestId: `sessions:${claimed.person}:${uuidv7()}`, author: sender,
    }, ctx);
    assert.equal((await (await harness.durable.submission(id, ctx)).wait(ctx)).status, 'done');
    return h.results().at(-1).text;
  }
  const receipt = await run('pi__things__workspace__ask_elevation', { workspace, role: 'editor', why: 'Create a project' });

  const request = receipt.match(/"request":"([^"]+)"/)[1];
  const project = 'pi__coding__project__make';
  const input = { workspace, name: 'Example', folder: '/tmp' };
  h.respond([fauxAssistantMessage(fauxToolCall(project, input), { stopReason: 'toolUse' }), fauxAssistantMessage('done')]);
  await server.host.root(async c => withTicks(await c.get(Request, { request }), 'respond')
    .answer({ answer: { until: Date.now() + 60_000 } }, c), ctx, { principal: author });
  await notice.promise;
  await harness.durable.waitForIdle(ctx);
  const result = h.results().at(-1);
  assert.equal(result.tool, project);
  assert.equal(result.isError, false, result.text);
  const outsider = await person(server, { name: 'Another editor', in: [workspace] }, ctx);
  const info = (workspace, principal) => server.host.root(async c =>
    (await c.get(Workspace, { workspace })).info.value, ctx, { principal });
  const direct = JSON.parse(result.text).workspace;
  const nested = (await run(project, input)).match(/"workspace":"([^"]+)"/)[1];
  assert.notEqual(direct, nested);
  for (const made of [direct, nested]) {
    assert.equal((await info(made, author)).private, true);
    assert.equal((await info(made, admin)).private, true);
    await assert.rejects(info(made, outsider), { code: 'forbidden' });
  }

  // Keep two identical calls running in separate ownerless conversations.
  const branch = await harness.durable.createConversation({ ownership: { kind: 'ownerless' } }, ctx);
  const lookup = bridge.projectAuthor;
  const both = Promise.withResolvers();
  const seen = new Map();
  bridge.projectAuthor = async (session, payload, context) => {
    const { invocation } = JSON.parse(payload);
    seen.set(invocation.conversationId, undefined);
    if (seen.size === 2) both.resolve();
    await both.promise;
    const crossed = JSON.stringify({ ...JSON.parse(payload), invocation: {
      ...invocation, conversationId: invocation.conversationId === 1 ? branch.id : 1,
    } });
    assert.equal(await lookup(session, crossed, context), null);
    const person = await lookup(session, payload, context);
    seen.set(invocation.conversationId, person);
    return person;
  };
  const call = () => fauxAssistantMessage(fauxToolCall(project, input), { stopReason: 'toolUse' });
  h.respond([call(), call(), fauxAssistantMessage('done'), fauxAssistantMessage('done')]);
  await Promise.all([[1, author], [branch.id, outsider]].map(async ([id, person]) => {
    const submission = await harness.submit(String(id), {
      text: 'Make Example', author: person, requestId: `sessions:${person.person}:${uuidv7()}`,
    }, ctx);
    assert.equal((await (await harness.durable.submission(submission, ctx)).wait(ctx)).status, 'done');
  }));
  assert.equal(seen.get(1), author.person);
  assert.equal(seen.get(branch.id), outsider.person);
  bridge.projectAuthor = lookup;

  // A stale invocation, a forged author namespace and model-supplied
  // identity fields cannot grant another editor access.
  assert.equal(await bridge.projectAuthor(h.session, JSON.stringify(input), ctx), null);
  assert.match(await run(project, input, author, outsider), /verified Editor/);
  assert.match(await run(project, { ...input, private: false }), /Only an Admin/);
  const spoof = await run(project, { ...input, puiInitiator: outsider.person });
  assert.match(spoof, /puiInitiator: unknown field/);
  assert.match(await run(project, { ...input, puiInvocation: {} }), /puiInvocation: unknown field/);

  h.respond([fauxAssistantMessage(fauxToolCall(project, input), { stopReason: 'toolUse' }), fauxAssistantMessage('done')]);
  await bridge.deliver(h.session, {
    kind: 'notice', conversation: '1', request: uuidv7(), status: 'resolved',
  }, ctx);
  await harness.durable.waitForIdle(ctx);
  assert.match(h.results().at(-1).text, /verified Editor/);
});
