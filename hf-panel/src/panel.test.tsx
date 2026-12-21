import { assert, mockHost, mount, test } from 'orca/testing';
import * as panel from './panel';
import { sample } from './fixture.ts';
import type { FilterQuery } from './filters.ts';

test('shows a useful session without a Stream Deck connection', async () => {
  const host = mockHost({ requests: { 'hf.snapshot': () => sample } });
  const view = await mount(panel, { host });
  try {
    assert.ok(view.find({ text: 'Build tools' }));
    assert.ok(view.find({ text: 'Live HF session store' }));
    await view.select({ label: 'HF Workspace sections' }, 'todos');
    assert.ok(view.find({ label: 'Main agent' }));
    assert.ok(view.find({ label: 'Reviewer' }));
    assert.ok(!view.find({ text: 'Verify the build' }));
    await view.toggle({ label: 'Main agent' });
    assert.ok(view.find({ text: 'Verify the build' }));
    const releaseGoal = { label: /^Confirm the release reached origin\..*…$/ };
    assert.ok(view.find(releaseGoal));
    assert.ok(!view.find({ text: 'Check run 42' }));
    await view.toggle(releaseGoal);
    assert.ok(view.find({ text: 'Check run 42' }));
    await view.toggle({ label: 'Reviewer' });
    assert.ok(view.find({ text: 'Review the diff' }));
    await view.select({ label: 'HF Workspace sections' }, 'reports');
    assert.ok(view.find({ label: 'Unexpected shutdown' }));
    assert.ok(!view.find({ text: 'See the captured run log' }));
    await view.toggle({ label: 'Unexpected shutdown' });
    assert.ok(view.find({ text: 'See the captured run log' }));
    await view.select({ label: 'HF Workspace sections' }, 'memory');
    assert.ok(view.find({ label: 'Main agent' }));
    await view.toggle({ label: 'Build target' });
    assert.ok(view.find({ text: 'Tools only' }));
    await view.select({ label: 'HF Workspace sections' }, 'agents');
    assert.ok(view.find({ text: 'Reviewer' }));
    assert.deepEqual(view.errors, []);
    assert.deepEqual(view.refusals, []);
  } finally {
    await view.unmount();
  }
});

test('applies AND and OR conditions for one tab and can reveal inactive sub-agents', async () => {
  const queries: FilterQuery[] = [];
  const host = mockHost({
    requests: {
      'hf.snapshot': ({ filter }) => {
        if (filter) queries.push(filter);
        if (filter?.section !== 'agents' || filter.groups.length) return sample;
        return {
          ...sample,
          sections: sample.sections.map((section) =>
            section.id === 'agents'
              ? {
                  id: section.id,
                  label: section.label,
                  empty: section.empty,
                  items: [{ id: 'finished', title: 'Finished reviewer', state: 'done' }],
                }
              : section,
          ),
        };
      },
    },
  });
  const view = await mount(panel, { host });
  try {
    await view.select({ label: 'HF Workspace sections' }, 'todos');
    await view.toggle({ label: 'Filters' });
    await view.press({ text: 'Add condition' });
    await view.type(view.findAll({ label: 'Value' })[0]!, 'build');
    await view.press({ text: 'Add AND condition' });
    await view.type(view.findAll({ label: 'Value' })[1]!, 'verify');
    await view.press({ text: 'Add OR group' });
    await view.type(view.findAll({ label: 'Value' })[2]!, 'review');
    await view.press({ text: 'Apply' });
    assert.deepEqual(queries.at(-1), {
      section: 'todos',
      groups: [
        [
          { field: 'title', operator: 'contains', value: 'build' },
          { field: 'title', operator: 'contains', value: 'verify' },
        ],
        [{ field: 'title', operator: 'contains', value: 'review' }],
      ],
    });
    await view.select({ label: 'HF Workspace sections' }, 'agents');
    assert.ok(!view.find({ text: 'Finished reviewer' }));
    await view.toggle({ label: 'Filters' });
    await view.press({ label: 'Remove condition' });
    await view.press({ text: 'Apply' });
    assert.deepEqual(queries.at(-1), { section: 'agents', groups: [] });
    assert.ok(view.find({ text: 'Finished reviewer' }));
    await view.press({ text: 'Reset' });
    assert.ok(!view.find({ text: 'Finished reviewer' }));
    assert.deepEqual(view.errors, []);
    assert.deepEqual(view.refusals, []);
  } finally {
    await view.unmount();
  }
});
