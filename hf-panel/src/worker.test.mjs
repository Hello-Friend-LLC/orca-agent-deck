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
