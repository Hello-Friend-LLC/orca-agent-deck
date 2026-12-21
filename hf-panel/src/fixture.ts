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
      items: [{ id: 'todo-1', title: 'Verify the build', state: 'open' }],
    },
    {
      id: 'memory',
      label: 'Memory',
      empty: '',
      items: [{ id: 'note-1', title: 'Build target', detail: 'Tools only' }],
    },
    {
      id: 'agents',
      label: 'Sub-agents',
      empty: '',
      items: [{ id: 'agent-1', title: 'Reviewer', state: 'running' }],
    },
  ],
};
