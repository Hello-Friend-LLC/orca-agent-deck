import type { Snapshot } from './protocol.ts';

export const sample: Snapshot = {
  workspace: 'Build tools',
  selected: 'chat-a',
  sessions: [{ key: 'chat-a', title: 'Compile Codex tools', agent: 'codex', state: 'working' }],
  source: 'Live HF session store',
  sections: [
    {
      id: 'session',
      label: 'Session',
      empty: '',
      items: [{ id: 'state', title: 'State', detail: 'working' }],
    },
    {
      id: 'todos',
      label: 'Todos',
      empty: '',
      groups: [
        {
          id: 'main',
          label: 'Main agent',
          items: [
            { id: 'todo-1', title: 'Verify the build', state: 'open' },
            {
              id: 'todo-2',
              title: 'Confirm the release reached origin. ' + 'Deployment history. '.repeat(6),
              detail: 'Check run 42',
              state: 'open',
            },
          ],
        },
        {
          id: 'main/agent-1',
          label: 'Reviewer',
          items: [{ id: 'todo-3', title: 'Review the diff', state: 'open' }],
        },
      ],
    },
    {
      id: 'reports',
      label: 'Reports',
      empty: '',
      groups: [
        {
          id: 'main/agent-1',
          label: 'Reviewer',
          items: [
            {
              id: 'report-1',
              title: 'Unexpected shutdown',
              detail: 'See the captured run log',
              state: 'captured',
            },
          ],
        },
      ],
    },
    {
      id: 'memory',
      label: 'Memory',
      empty: '',
      groups: [
        {
          id: 'main',
          label: 'Main agent',
          items: [{ id: 'note-1', title: 'Build target', detail: 'Tools only' }],
        },
      ],
    },
    {
      id: 'agents',
      label: 'Sub-agents',
      empty: '',
      items: [{ id: 'agent-1', title: 'Reviewer', state: 'running' }],
    },
  ],
};
