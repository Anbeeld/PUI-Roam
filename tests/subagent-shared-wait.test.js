import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { subagentFixture } from './subagent-fixture.js';

test('shared answer recovery depends on all waiting tools, independent of carrier order', async t => {
  const file = join(await subagentFixture(t), 'tasks.ts');
  const hook = registerHooks({
    resolve: (id, context, next) => id.startsWith('@earendil-works/')
      ? next(id, { ...context, parentURL: import.meta.url }) : next(id, context),
  });
  const { carrier, WaitRecovery } = await import(pathToFileURL(file).href).finally(() => hook.deregister());
  for (const [first, second, expected, priorAnswer = 0] of [
    ['aborted', 'failed', 1], ['failed', 'aborted', 1], ['failed', 'failed', 1],
    ['failed', 'failed', 0, 99], // A background report already delivered this answer.
    ['completed', 'failed', 0], ['failed', 'completed', 0], ['aborted', 'aborted', 0],
  ]) {
    const watchers = [1, 2].map(id => ({ input: { waiter: id, carrier: id + 2, to: 10, name: 'shared' } }));
    const doc = { senders: { main: { answer: priorAnswer, stops: 0 } } };
    const reports = [];
    const answer = { type: 'input', status: 'done', answer: 99 };
    const tx = {
      doc: () => doc,
      entry: () => ({ model: [{ role: 'assistant', content: [{ type: 'text', text: 'shared answer' }] }] }),
      submissionByRequest: (_, request) => request.endsWith(':1') ? answer : undefined,
      scanTasks: ({ status }) => ({ items: status === 'waiting' ? watchers : [] }),
    };
    const outcomes = { 1: { status: first }, 2: { status: second } };
    for (const { input } of watchers) {
      await carrier({}).definition.phases.settled({
        input: { to: 10, waits: { reply: false, archive: false } }, state: { checkpoint: { attempt: 1 } },
      }, {
        taskId: input.carrier, readSignal: () => ({ kind: 'value', value: answer }),
        commit: async change => { outcomes[input.carrier] = (await change(tx)).outcome; },
      }, {});
    }
    for (const watcher of watchers) {
      const runtime = {
        outcomes: ids => ids.map(id => outcomes[id]),
        conversation: () => ({ admit: (_, draft) => reports.push(draft) }),
        commit: change => change(tx),
      };
      let state = { checkpoint: { phase: 'deliver' } };
      do {
        state = await WaitRecovery.definition.phases.deliver({ ...watcher, state }, runtime, {});
      } while (state.status === 'waiting');
    }
    assert.equal(reports.length, expected, [first, second].join(', '));
  }
});
