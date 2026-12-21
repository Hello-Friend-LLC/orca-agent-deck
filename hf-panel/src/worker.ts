import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { OrcaWorkerApi } from 'orca/worker';
import { makeExec } from '../../packages/adapter-cli/src/index.ts';
import {
  activeWorkspace,
  openPluginPanel,
  RuntimeClient,
  selectedChat,
} from '../../packages/adapter-runtime/src/index.ts';
import type { Item, ItemGroup, Section, Snapshot } from './protocol.ts';

type AgentRow = {
  paneKey: string;
  orcaSessionId?: string;
  agentType?: string;
  state?: string;
  conversationName?: string;
  displayName?: string;
  taskTitle?: string;
  children?: Child[];
  subagents?: Child[];
};

type Child = {
  id?: string;
  name?: string;
  description?: string;
  agentType?: string;
  state?: string | { kind?: string };
};

type Worktree = {
  worktreeId: string;
  displayName?: string;
  agents?: AgentRow[];
};

interface Store {
  state: string;
  session?: { host?: string; work_id?: string; state?: string; updated_at?: number } | null;
  todos?: {
    todo_id: string;
    text: string;
    state: string;
    actor?: string;
    agent_chain?: string;
    tracker_id?: string;
    detail?: string;
  }[];
  memory?: { mem_id: string; mem_key?: string; text: string }[];
  reports?: {
    report_id: string;
    kind: string;
    title: string;
    detail?: string;
    state: string;
    actor?: string;
  }[];
}

const HF_HELPER = fileURLToPath(new URL('../provider/snapshot.py', import.meta.url));

const SOURCE_MESSAGES: Record<string, string> = {
  ok: 'Live HF session store',
  'not-linked': 'HF has no record linked to this Orca session yet.',
  'not-found': 'The linked HF session has no stored records yet.',
  'missing-store': 'The session host has no sentinel store.',
  'tools-unavailable': 'The HF automation checkout is unavailable on this desktop.',
  'remote-unavailable': 'The session host could not be reached through HF fleet SSH.',
  'unknown-host': 'The session record has no matching HF fleet host.',
  unavailable: 'HF session data is temporarily unavailable.',
};

function groupTodos(todos: NonNullable<Store['todos']>, names: Map<string, string>): ItemGroup[] {
  const groups = new Map<string, ItemGroup>();
  for (const row of todos) {
    const owner = row.agent_chain || 'main';
    let group = groups.get(owner);
    if (!group) {
      const path = owner.split('/').slice(1);
      const label =
        path.map((id) => names.get(id) || `Sub-agent ${id.slice(-8)}`).join(' / ') || 'Main agent';
      group = { id: owner, label, items: [] };
      groups.set(owner, group);
    }
    group.items.push({
      id: row.todo_id,
      title: row.text,
      detail: [[row.actor, row.tracker_id].filter(Boolean).join(' · '), row.detail]
        .filter(Boolean)
        .join('\n'),
      state: row.state,
    });
  }
  return [...groups.values()].sort(
    (a, b) =>
      Number(b.id === 'main') - Number(a.id === 'main') ||
      a.label.localeCompare(b.label) ||
      a.id.localeCompare(b.id),
  );
}

export function makeSections(store: Store, agent?: AgentRow): Section[] {
  const aliases = new Map<string, Item>();
  const names = new Map<string, string>();
  for (const child of [...(agent?.children ?? []), ...(agent?.subagents ?? [])]) {
    if (!child.id) continue;
    if (child.name) names.set(child.id, child.name);
    aliases.set(child.id, {
      id: child.id,
      title: child.name || child.agentType || 'Sub-agent',
      detail: child.description,
      state: typeof child.state === 'string' ? child.state : child.state?.kind,
    });
  }
  const details = [
    ['State', store.session?.state ?? agent?.state],
    ['Agent', agent?.agentType],
    ['Machine', store.session?.host],
    ['Work item', store.session?.work_id],
  ];
  return [
    {
      id: 'session',
      label: 'Session',
      empty: 'Open a workspace with an Orca agent to see its session.',
      items: details.flatMap(([title, detail]) =>
        title && detail ? [{ id: title, title, detail }] : [],
      ),
    },
    {
      id: 'todos',
      label: 'Todos',
      empty: 'No session todos to display.',
      groups: groupTodos(store.todos ?? [], names),
    },
    {
      id: 'reports',
      label: 'Reports',
      empty: 'No reports for this session.',
      items: (store.reports ?? []).map((row) => ({
        id: row.report_id,
        title: row.title,
        detail: [[row.kind.replaceAll('-', ' '), row.actor].filter(Boolean).join(' · '), row.detail]
          .filter(Boolean)
          .join('\n'),
        state: row.state,
      })),
    },
    {
      id: 'memory',
      label: 'Memory',
      empty: 'No session memory notes to display.',
      items: (store.memory ?? []).map((row) => ({
        id: row.mem_id,
        title: row.mem_key || row.text,
        ...(row.mem_key ? { detail: row.text } : {}),
      })),
    },
    {
      id: 'agents',
      label: 'Sub-agents',
      empty: 'Orca has no sub-agent rows for this session.',
      items: [...aliases.values()].slice(0, 60),
    },
  ];
}

function readStore(identity: object, signal: AbortSignal): Promise<Store> {
  const python =
    process.env.HF_PANEL_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  return new Promise((resolve) => {
    execFile(
      python,
      ['-B', HF_HELPER, JSON.stringify(identity)],
      {
        signal,
        timeout: 14_000,
        maxBuffer: 4 * 1024 * 1024,
        windowsHide: true,
      },
      (error, output) => {
        try {
          if (error) throw error;
          resolve(JSON.parse(output) as Store);
        } catch {
          resolve({ state: 'unavailable' });
        }
      },
    );
  });
}

const empty = (workspace: string, source: string): Snapshot => ({
  workspace,
  source,
  selected: null,
  sessions: [],
  sections: makeSections({ state: '' }),
});

export default function activate(orca: OrcaWorkerApi) {
  const runtime = new RuntimeClient();
  const cli = makeExec();
  orca.commands.register('hf.open', async () => {
    await openPluginPanel(runtime, 'hf-workspace', ['local.hf-workspace']);
  });

  orca.panels.handle('hf.snapshot', async (input, { signal }): Promise<Snapshot> => {
    const context = await orca.host.call('workspace.readContext').catch(() => null);
    if (!context) return empty('', 'Select a workspace in Orca.');
    const workspace = await activeWorkspace(runtime).catch(() => null);
    const worktreeId = workspace?.workspaceKey ?? context.workspaceId;
    if (!worktreeId) return empty(context.displayName, 'Select a workspace in Orca.');
    const env = workspace?.hostId.startsWith('runtime:')
      ? decodeURIComponent(workspace.hostId.slice('runtime:'.length))
      : null;
    const snapshot = env
      ? await cli(['worktree', 'ps', '--environment', env, '--json'])
          .then((out) => (JSON.parse(out) as { result?: { worktrees: Worktree[] } }).result)
          .catch(() => undefined)
      : await runtime.call<{ worktrees: Worktree[] }>('worktree.ps').catch(() => undefined);
    const tree = snapshot?.worktrees.find((row) => row.worktreeId === worktreeId);
    const rows = tree?.agents?.filter((row) => row.paneKey && row.agentType) ?? [];
    const label = tree?.displayName || context.displayName;
    if (!rows.length)
      return empty(
        label,
        snapshot ? 'No Orca agents in this workspace.' : 'Orca session data is unavailable.',
      );
    const chat = await selectedChat(runtime).catch(() => null);
    const row =
      rows.find((item) => item.paneKey === input?.selected) ??
      rows.find(
        (item) =>
          chat && item.paneKey.startsWith('structured-agent-session-' + chat.sessionId + ':'),
      ) ??
      rows[0]!;
    const agents = await orca.host
      .call('agents.list', { workspaceId: context.workspaceId })
      .catch(() => null);
    const providerId =
      agents?.agents.find((agent) => agent.terminalId === row.paneKey)?.sessionId ??
      (rows.length === 1 && agents?.agents.length === 1 ? agents.agents[0]?.sessionId : undefined);
    const store = await readStore(
      {
        providerId,
        orcaId: row.orcaSessionId,
        paneKey: row.paneKey,
        workspaceKey: worktreeId,
        local: workspace?.hostId === 'local',
      },
      signal,
    );
    return {
      workspace: label,
      selected: row.paneKey,
      sessions: rows.slice(0, 80).map((item) => ({
        key: item.paneKey,
        title:
          item.conversationName || item.displayName || item.taskTitle || item.agentType || 'Agent',
        agent: item.agentType ?? 'agent',
        state: item.state ?? 'unknown',
      })),
      source: SOURCE_MESSAGES[store.state] ?? SOURCE_MESSAGES.unavailable!,
      sections: makeSections(store, row),
    };
  });
}
