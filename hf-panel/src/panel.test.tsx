import { assert, mockHost, mount, test } from 'orca/testing';
import * as panel from './panel';
import { sample } from './fixture.ts';
import { defaultConditions } from './filters.ts';
import type { FilterQuery } from './filters.ts';

test('shows a useful session without a Stream Deck connection', async () => {
  const host = mockHost({ requests: { 'hf.snapshot': () => sample } });
  const view = await mount(panel, { host });
  try {
    assert.ok(view.find({ text: 'Build tools' }));
    assert.ok(view.find({ text: 'Live HF session store' }));
    await view.press({ text: 'Todos' });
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
    await view.press({ text: 'Reports' });
    assert.ok(view.find({ label: 'Unexpected shutdown' }));
    assert.ok(!view.find({ text: 'See the captured run log' }));
    await view.toggle({ label: 'Unexpected shutdown' });
    assert.ok(view.find({ text: 'See the captured run log' }));
    await view.press({ text: 'Memory' });
    assert.ok(view.find({ label: 'Main agent' }));
    await view.toggle({ label: 'Build target' });
    assert.ok(view.find({ text: 'Tools only' }));
    await view.press({ text: 'Sub-agents' });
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
    await view.press({ text: 'Todos' });
    assert.deepEqual(queries.at(-1), { section: 'todos', groups: defaultConditions('todos') });
    await view.toggle({ label: 'Filters' });
    await view.press({ text: 'Add AND condition' });
    await view.type(view.findAll({ type: 'Input', label: 'Value' })[0]!, 'build');
    await view.press({ text: 'Add AND condition' });
    await view.type(view.findAll({ type: 'Input', label: 'Value' })[1]!, 'verify');
    await view.press({ text: 'Add OR group' });
    await view.type(view.findAll({ type: 'Input', label: 'Value' })[2]!, 'review');
    await view.press({ text: 'Apply' });
    assert.deepEqual(queries.at(-1), {
      section: 'todos',
      groups: [
        [
          { field: 'state', operator: 'isNot', value: 'done' },
          { field: 'title', operator: 'contains', value: 'build' },
          { field: 'title', operator: 'contains', value: 'verify' },
        ],
        [{ field: 'title', operator: 'contains', value: 'review' }],
      ],
    });
    await view.press({ text: 'Sub-agents' });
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

test('keeps saved filters and cleared defaults separate across sidebar runs', async () => {
  const queries: FilterQuery[] = [];
  const host = mockHost({
    requests: {
      'hf.snapshot': ({ filter }) => {
        if (filter) queries.push(filter);
        return sample;
      },
    },
  });
  const first = await mount(panel, { host });
  let persisted: Record<string, unknown>;
  try {
    await first.press({ text: 'Todos' });
    await first.toggle({ label: 'Filters' });
    await first.press({ text: 'Add AND condition' });
    await first.type({ type: 'Input', label: 'Value' }, 'review');
    await first.press({ text: 'Apply' });
    await first.press({ text: 'Reports' });
    await first.toggle({ label: 'Filters' });
    await first.press({ label: 'Remove condition' });
    await first.press({ text: 'Apply' });
    persisted = { ...first.persisted.plugin };
  } finally {
    await first.unmount();
  }

  const reopened = await mount(panel, { host, persisted: { plugin: persisted } });
  try {
    await reopened.press({ text: 'Todos' });
    assert.deepEqual(queries.at(-1), {
      section: 'todos',
      groups: [
        [
          ...defaultConditions('todos')[0]!,
          { field: 'title', operator: 'contains', value: 'review' },
        ],
      ],
    });
    await reopened.press({ text: 'Reports' });
    await reopened.toggle({ label: 'Filters' });
    assert.ok(reopened.find({ text: 'Add condition' }));
    assert.ok(!reopened.find({ label: 'Remove condition' }));
    await reopened.press({ text: 'Memory' });
    assert.deepEqual(queries.at(-1), { section: 'memory', groups: defaultConditions('memory') });
    assert.deepEqual(reopened.errors, []);
    assert.deepEqual(reopened.refusals, []);
  } finally {
    await reopened.unmount();
  }
});
