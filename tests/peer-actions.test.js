import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { resolve } from 'node:path';
import test from 'node:test';
import { BACKGROUND_CONTEXT as ctx, idOf, Request, ThingsList, uuidv7, withTicks, Workspace } from '@earendil-works/pi-roam/v1';
import { MessagesKind } from '@earendil-works/pi-roam/v1/agent-to-agent';
import { SessionDeliveries } from '@earendil-works/pi-roam/v1/server';
import { placeRequestDelivery } from '../node_modules/@earendil-works/pi-roam/plugins/sessions/request-delivery.ts';
import { SessionDefaultsKind } from '@earendil-works/pi-roam/v1/sessions';
import { TEST_MODEL_PROVIDER, testHarness, testServer, owner, thingsStore } from '@earendil-works/pi-roam/v1/testing';
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-roam/v1/worker';

async function fixture(plugins) {
  if (process.platform !== 'win32') return testServer({ plugins }, ctx);
  // The Roam fixture links plugin directories. Junctions also work without Developer Mode.
  const link = fs.symlink;
  try {
    fs.symlink = (target, path, type) => link(target, path, type === 'dir' ? 'junction' : type);
    syncBuiltinESMExports();
    return await testServer({ plugins }, ctx);
  } finally {
    fs.symlink = link;
    syncBuiltinESMExports();
  }
}

test('peer actions honor Roam access after an ordinary request and an Admin grant', { timeout: 45_000 }, async t => {
  const plugin = resolve('plugins/pui-native');
  const server = await fixture([plugin, TEST_MODEL_PROVIDER]);
  let h;
  t.after(async () => {
    try { await h?.close(ctx); } finally { await server.close(ctx); }
  });
  const author = await owner(server, ctx);
  const asOwner = fn => server.host.root(fn, ctx, { principal: author });
  const workspace = (await thingsStore(server.host, ctx)).pi;
  const edit = (kind, run) => asOwner(async c => {
    const things = await c.get(ThingsList, { workspace, kind: kind.name, from: '' });
    const list = await things.list.watch(c);
    const thing = idOf(kind, list.value.rows.findLast(row => !row.hidden));
    await list.stop();
    return run(withTicks(await c.get(kind.contract, { workspace, thing }), 'edit'), c);
  });
  const messaging = resolve('node_modules/@earendil-works/pi-roam/plugins/agent-to-agent');
  h = await testHarness(server, { plugins: [plugin, messaging], settings: 'agent thing' }, ctx);
  await edit(SessionDefaultsKind, (defaults, c) => defaults.setFields({ shared: false }, c));
  const harness = await h.harness(ctx);
  // A testHarness conversation is in-process. Route notices to it instead of spawning
  // a second source worker. The created session uses the real child worker.
  const deliveries = (await server.host.registry(SessionDeliveries, ctx)).value;
  const notice = Promise.withResolvers();
  deliveries.deliver = async (session, delivery, context) => {
    assert.equal(session, h.session);
    const result = await placeRequestDelivery(harness, delivery, () => false, context);
    if (delivery.kind === 'notice') notice.resolve(delivery);
    return result;
  };
  const respond = (name, args) => h.respond([
    fauxAssistantMessage(fauxToolCall(name, args), { stopReason: 'toolUse' }),
    fauxAssistantMessage('done'),
  ]);
  async function run(text, name, args) {
    respond(name, args);
    const id = await harness.submit(undefined, { text, requestId: `sessions:${author.person}:${uuidv7()}`, author }, ctx);
    assert.equal((await (await harness.durable.submission(id, ctx)).wait(ctx)).status, 'done');
    const result = h.results().at(-1);
    assert.equal(result.tool, name);
    return result;
  }
  async function action(text, name, args) {
    const result = await run(text, 'pui_session_' + name, args);
    assert.equal(result.isError, false, result.text);
    return JSON.parse(result.text);
  }
  const requestText = 'create new session and greet model there';
  const input = { name: 'Greeting', message: 'Hello!' };
  const denied = await run(requestText, 'pui_session_create', input);
  assert.match(denied.text, /ask_elevation/);
  assert.ok(denied.text.includes(workspace));
  assert.equal(denied.isError, true);
  assert.match(JSON.parse(denied.text).error, /"role":"admin"/);
  // Upstream Roam's unpatched ask_elevation takes no role argument and requests Admin.
  const code = `return tools.pi__things__workspace__ask_elevation(${JSON.stringify({ workspace, why: requestText })})`;
  const receipt = await run(requestText, 'codemode', { code });
  const request = receipt.text.match(/"request":\s*"([^"]+)"/)?.[1];
  assert.ok(request, receipt.text);
  assert.match((await run('Approved', 'pui_session_create', input)).text, /ask_elevation/);
  respond('pui_session_create', input);
  await asOwner(async c => withTicks(await c.get(Request, { request }), 'respond')
    .answer({ answer: { workspace, until: Date.now() + 60_000 } }, c));

  assert.equal((await notice.promise).request, request);
  await harness.durable.waitForIdle(ctx);
  const result = h.results().at(-1);
  assert.equal(result.tool, 'pui_session_create');
  assert.equal(result.isError, false, result.text);
  const created = JSON.parse(result.text);
  assert.equal(created.created, true);
  assert.equal(created.as, 'message');
  const session = created.session;
  assert.equal(await asOwner(async c => (await c.get(Workspace, { workspace: session })).info.value.private), true);
  const list = () => action('List the sessions', 'list', {});
  assert.deepEqual((await list()).sessions.map(s => s.session), [session]);
  const link = `/w/${workspace}/${session}?app=pi.coding.app`;
  const read = () => action('Read Greeting', 'read', { session: link });
  assert.equal((await read()).entries.filter(e => e.text.includes('Hello!')).length, 1);

  const combined = await run('Find Greeting and read its messages', 'codemode', { code: `
    const { sessions } = await tools.pui_session_list({ query: "greet" });
    const { entries } = await tools.pui_session_read({ session: sessions[0].session, query: "Hello!" });
    return { hits: entries.length, name: sessions[0].name };
  ` });
  assert.equal(combined.isError, false, combined.text);
  assert.match(combined.text, /"hits":\s*1/);
  assert.match(combined.text, /"name":\s*"Greeting"/);

  assert.equal((await action('Tell it thanks', 'message', { session: link, message: 'Thanks' })).as, 'message');
  assert.equal((await action(`session steer ${session}\nGo on`, 'steer', { session, message: 'Go on' })).as, 'message');
  const cancel = await action('Ask it to stop', 'cancel', { session });
  assert.equal(cancel.as, 'message');
  assert.match(cancel.note, /not confirm/i);

  await edit(MessagesKind, (messages, c) => messages.switchTool({ tool: 'send', on: false }, c));
  const partial = await run(requestText, 'pui_session_create', { ...input, name: 'Second' });
  assert.equal(partial.isError, true);
  const failed = JSON.parse(partial.text);
  assert.equal(failed.created, true);
  assert.match(failed.error, /do not recreate/i);
  assert.ok(failed.session && failed.session !== session);
  assert.deepEqual(new Set((await list()).sessions.map(s => s.session)), new Set([session, failed.session]));

  // Recovery retries only the message with the retained ID.
  await edit(MessagesKind, (messages, c) => messages.switchTool({ tool: 'send', on: true }, c));
  await action('Retry the greeting', 'message', { session: failed.session, message: input.message });
  assert.equal((await list()).sessions.length, 2);
  const revoke = `return tools.pi__things__workspace__drop_elevation({workspace:${JSON.stringify(workspace)}})`;
  const dropped = await run('Release access', 'codemode', { code: revoke });
  assert.equal(dropped.isError, false, dropped.text);
  assert.deepEqual((await list()).sessions, []);
  const hidden = await run('Read Greeting', 'pui_session_read', { session });
  assert.match(hidden.text, /ask_elevation.*viewer/);
  assert.doesNotMatch(hidden.text, /Hello!/);
});
