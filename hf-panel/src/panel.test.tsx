import { assert, mockHost, mount, test } from 'orca/testing';
import * as panel from './panel';
import { sample } from './fixture.ts';

test('shows a useful session without a Stream Deck connection', async () => {
  const host = mockHost({ requests: { 'hf.snapshot': () => sample } });
  const view = await mount(panel, { host });
  try {
    assert.ok(view.find({ text: 'Build tools' }));
    assert.ok(view.find({ text: 'Live HF session store' }));
    await view.select({ label: 'HF Workspace sections' }, 'todos');
    assert.ok(view.find({ text: 'Verify the build' }));
    await view.select({ label: 'HF Workspace sections' }, 'memory');
    assert.ok(view.find({ text: 'Tools only' }));
    await view.select({ label: 'HF Workspace sections' }, 'agents');
    assert.ok(view.find({ text: 'Reviewer' }));
    assert.deepEqual(view.errors, []);
    assert.deepEqual(view.refusals, []);
  } finally {
    await view.unmount();
  }
});
