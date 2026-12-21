import { assert, mockHost, mountWorker, test } from 'orca/testing';
import * as main from './worker.mjs';

test('an empty desktop returns sections without probing HF hosts', async () => {
  const worker = await mountWorker(main, {
    host: mockHost({ results: { 'workspace.readContext': null } }),
  });
  const result = await worker.request('hf.snapshot', {});
  assert.equal(result.source, 'Select a workspace in Orca.');
  assert.deepEqual(
    result.sections.map((section) => section.id),
    ['session', 'todos', 'reports', 'memory', 'agents'],
  );
  assert.deepEqual(worker.refusals, []);
  await worker.deactivate();
});

test('same sub-agent identity is shown only once', () => {
  const agent = { id: 'reviewer', name: 'Reviewer', state: 'working' };
  const output = main.makeSections({ state: 'ok' }, { children: [agent], subagents: [agent] });
  assert.equal(output.find((section) => section.id === 'agents').items.length, 1);
});

test('todos follow the current owner chain, including nested and finished sub-agents', () => {
  const output = main.makeSections(
    {
      state: 'ok',
      todos: [
        {
          todo_id: 'moved',
          text: 'Review',
          actor: 'main',
          agent_chain: 'main/reviewer',
          state: 'open',
        },
        { todo_id: 'old', text: 'Keep going', actor: 'hook:plan_mirror', state: 'open' },
        {
          todo_id: 'nested',
          text: 'Check the logs',
          actor: 'reviewer',
          agent_chain: 'main/reviewer/agent-12345678',
          state: 'done',
        },
      ],
    },
    { children: [{ id: 'reviewer', name: 'Reviewer' }] },
  );
  assert.deepEqual(
    output
      .find((section) => section.id === 'todos')
      .groups.map((group) => [group.label, group.items.map((item) => item.id)]),
    [
      ['Main agent', ['old']],
      ['Reviewer', ['moved']],
      ['Reviewer / Sub-agent 12345678', ['nested']],
    ],
  );
});
