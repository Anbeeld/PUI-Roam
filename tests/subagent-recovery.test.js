import test from 'node:test';
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { BACKGROUND_CONTEXT as ctx } from '@earendil-works/pi-roam/v1';
import { fauxAssistantMessage as message, fauxToolCall } from '@earendil-works/pi-roam/v1/worker';
import { testHarness, testServer, TEST_MODEL_PROVIDER, subagentFixture } from './subagent-fixture.js';

const call = method => message(fauxToolCall('codemode', {
  code: 'console.log(await tools.pi__subagents__tools__' + method + ')',
}), { stopReason: 'toolUse' });

async function fixture(t) {
  const plugins = [resolve('plugins/pui-agents'), await subagentFixture(t)];
  const server = await testServer({ plugins: [...plugins, TEST_MODEL_PROVIDER] }, ctx);
  t.after(() => server.close(ctx));
  const h = await testHarness(server, { plugins, settings: 'agent thing' }, ctx);
  t.after(() => h.close(ctx));
  return h;
}

// waitForIdle excludes background work. Join the finite tasks too, leaving
// the persistent child conversation's anchor alone.
async function reports(h) {
  const { durable } = await h.harness(ctx);
  const tasks = await durable.commit(async tx => (await tx.scanTasks({}, 100)).items, ctx);
  await Promise.all(tasks.filter(task => task.kind !== 'pi.subagents.anchor')
    .map(task => durable.waitForTask(task.id, ctx)));
  const root = await durable.root(ctx);
  await root.waitForIdle(ctx);
  const entries = (await root.entries({}, 100, undefined, ctx)).items;
  return entries.filter(entry => entry.kind === 'pi.harness.input' && entry.data.author.kind === 'subagent');
}

for (const mode of ['spawn', 'send', 'once', 'stop']) {
  const title = mode === 'stop' ? 'stopping the child after interruption suppresses recovery'
    : 'interrupted ' + mode + ' wait wakes the idle parent exactly once';
  test(title, { timeout: 30000 }, async t => {
    const h = await fixture(t);
    if (mode === 'send') {
      h.respond([call('spawn({name:"probe",profile:"explorer",task:"prepare",wait:true})'),
        message('ready'), message('prepared')]);
      await h.ask('prepare', ctx);
      assert.match(h.results().at(-1).text, /ready/);
    }
    const options = mode === 'once'
      ? 'once:true,schema:{type:"object",properties:{answer:{type:"string"}},required:["answer"]}'
      : 'wait:true';
    const action = mode === 'send'
      ? 'send({to:"probe",message:"CHILD_REQUEST",wait:true})'
      : 'spawn({name:"probe",profile:"explorer",task:"CHILD_REQUEST",' + options + '})';
    const starts = Array.from({ length: 3 }, () => Promise.withResolvers());
    const finish = Promise.withResolvers();
    let parentCalls = 0, childCalls = 0;
    const model = async ({ messages }, { signal }) => {
      if (messages.some(m => m.role === 'user' && JSON.stringify(m).includes('CHILD_REQUEST'))) {
        starts[childCalls++].resolve();
        if (childCalls < starts.length || mode === 'stop') {
          await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
          return message('cancelled');
        }
        await finish.promise;
        return mode === 'once'
          ? message(fauxToolCall('reply', { answer: 'COMPLETED_CHILD' }), { stopReason: 'toolUse' })
          : message('COMPLETED_CHILD');
      }
      return ++parentCalls === 1 ? call(action) : message('parent finished');
    };
    h.respond(Array(10).fill(model));
    const first = h.ask('delegate', ctx).catch(error => error);
    try {
      await starts[0].promise;
      await h.restart(ctx);
      assert.match((await first).message, /Harness is closed/);
      await starts[1].promise;
      const { durable } = await h.harness(ctx);
      const root = await durable.root(ctx);
      await root.waitForIdle(ctx);
      assert.match(h.results().at(-1).text, /was interrupted/);
      assert.equal(parentCalls, 2);
      await h.restart(ctx);
      await starts[2].promise;
      if (mode === 'stop') {
        h.respond([call('stop({name:"probe"})'), message('stopped')]);
        await h.ask('stop the child', ctx);
        assert.match(h.results().at(-1).text, /"stopped":true/);
        assert.deepEqual(await reports(h), []);
        return;
      }
      finish.resolve();

      const answers = await reports(h);
      assert.equal(answers.length, 1);
      assert.match(JSON.stringify(answers[0].model), /COMPLETED_CHILD/);
      assert.equal(parentCalls, 3);
      const ledger = h.sections().get('pui-delegation').split('Retained subagents: ')[1];
      assert.equal(JSON.parse(ledger.split('\n')[0])[0].archived, mode === 'once');
      await h.restart(ctx);
      assert.equal((await reports(h)).length, 1);
      assert.equal(parentCalls, 3);
      assert.equal(childCalls, 3);
    } finally {
      finish.resolve();
    }
  });
}

test('successful and explicitly cancelled waits do not notify the parent again', { timeout: 30000 }, async t => {
  const h = await fixture(t);
  h.respond([call('spawn({name:"probe",profile:"explorer",task:"prepare",wait:true})'),
    message('ready'), message('prepared')]);
  await h.ask('prepare', ctx);
  assert.match(h.results().at(-1).text, /ready/);
  assert.deepEqual(await reports(h), []);

  const started = Promise.withResolvers();
  const finish = Promise.withResolvers();
  h.respond([call('send({to:"probe",message:"more",wait:true})'), async () => {
    started.resolve();
    await finish.promise;
    return message('completed after cancellation');
  }, message('unexpected parent wake')]);
  const ask = h.ask('continue', ctx);
  try {
    await started.promise;
    const { durable } = await h.harness(ctx);
    const root = await durable.root(ctx);
    await root.abort(ctx);
    assert.equal((await ask).reason, 'aborted');
  } finally {
    finish.resolve();
  }
  assert.deepEqual(await reports(h), []);
});
