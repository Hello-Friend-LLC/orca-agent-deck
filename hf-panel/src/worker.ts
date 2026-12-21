import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import type { OrcaWorkerApi } from 'orca/worker';
import { makeExec } from '../../packages/adapter-cli/src/index.ts';
import {
  activeWorkspace,
  openPluginPanel,
  RuntimeClient,
  listPairedTabs,
  makeRuntimeExec,
  paneTab,
  runtimeEnvironment,
  selectedTab,
} from '../../packages/adapter-runtime/src/index.ts';
import type { Item, ItemGroup, Section, Snapshot } from './protocol.ts';
import { activityOf, DEFAULT_AGENT_CONDITIONS, matchesConditions } from './filters.ts';
import type { Conditions, RecordTab } from './filters.ts';

type AgentRow = {
  paneKey: string;
  orcaSessionId?: string;
  providerSessionId?: string;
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

interface StoreRecord {
  id: string;
  title: string;
  state?: string;
  owner?: string;
  kind?: string;
  detail?: string;
  actor?: string;
  tracker_id?: string;
}

interface Store {
  state: string;
  session?: { host?: string; work_id?: string; state?: string; updated_at?: number } | null;
  todos?: StoreRecord[];
  memory?: StoreRecord[];
  reports?: StoreRecord[];
  owners?: Partial<Record<RecordTab, string[]>>;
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

function ownerLabel(owner: string, names: Map<string, string>): string {
  return (
    owner
      .split('/')
      .slice(1)
      .map((id) => names.get(id) || `Sub-agent ${id.slice(-8)}`)
      .join(' / ') || 'Main agent'
  );
}

function groupRecords(records: StoreRecord[], names: Map<string, string>): ItemGroup[] {
  const groups = new Map<string, ItemGroup>();
  for (const row of records) {
    const owner = row.owner || 'main';
    let group = groups.get(owner);
    if (!group) {
      group = { id: owner, label: ownerLabel(owner, names), items: [] };
      groups.set(owner, group);
    }
    group.items.push({
      id: row.id,
      title: row.title,
      detail: [[row.kind, row.actor, row.tracker_id].filter(Boolean).join(' · '), row.detail]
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

export function makeSections(
  store: Store,
  agent?: AgentRow,
  agentConditions: Conditions = DEFAULT_AGENT_CONDITIONS,
): Section[] {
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
  const records = (id: RecordTab, label: string, empty: string): Section => ({
    id,
    label,
    empty,
    groups: groupRecords(store[id] ?? [], names),
    owners: (store.owners?.[id] ?? []).map((value) => ({ value, label: ownerLabel(value, names) })),
  });
  return [
    {
      id: 'session',
      label: 'Session',
      empty: 'Open a workspace with an Orca agent to see its session.',
      items: details.flatMap(([title, detail]) =>
        title && detail ? [{ id: title, title, detail }] : [],
      ),
    },
    records('todos', 'Todos', 'No session todos to display.'),
    records('reports', 'Reports', 'No reports for this session.'),
    records('memory', 'Memory', 'No session memory notes to display.'),
    {
      id: 'agents',
      label: 'Sub-agents',
      empty: 'Orca has no sub-agent rows for this session.',
      items: [...aliases.values()]
        .filter((item) =>
          matchesConditions(agentConditions, (field) =>
            field === 'activity' ? activityOf(item.state) : item[field as keyof Item],
          ),
        )
        .slice(0, 60),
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
  const pairedExec = makeRuntimeExec({ client: runtime, fallback: cli });
  orca.commands.register('hf.open', async () => {
    await openPluginPanel(runtime, 'hf-workspace', ['local.hf-workspace']);
  });

  orca.panels.handle('hf.snapshot', async (input, { signal }): Promise<Snapshot> => {
    const context = await orca.host.call('workspace.readContext').catch(() => null);
    if (!context) return empty('', 'Select a workspace in Orca.');
    const workspace = await activeWorkspace(runtime).catch(() => null);
    const worktreeId = workspace?.workspaceKey ?? context.workspaceId;
    if (!worktreeId) return empty(context.displayName, 'Select a workspace in Orca.');
    const env = workspace ? runtimeEnvironment(workspace.hostId) : undefined;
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
    const tab = input?.selected
      ? null
      : await selectedTab(runtime, (ref) => listPairedTabs(pairedExec, ref)).catch(() => null);
    const matchingRows = rows.filter((item) => {
      if (tab?.workspaceKey !== worktreeId || tab.hostId !== workspace?.hostId) return false;
      const pane = paneTab(item.paneKey);
      return (
        (tab.sessionId && tab.sessionId === item.orcaSessionId) ||
        (pane?.tabId === tab.tabId && (!tab.leafId || pane.leafId === tab.leafId))
      );
    });
    const row =
      rows.find((item) => item.paneKey === input?.selected) ??
      (matchingRows.length === 1 ? matchingRows[0] : undefined);
    const sessions = rows.slice(0, 80).map((item) => ({
      key: item.paneKey,
      title:
        item.conversationName || item.displayName || item.taskTitle || item.agentType || 'Agent',
      agent: item.agentType ?? 'agent',
      state: item.state ?? 'unknown',
    }));
    if (!row) {
      return {
        ...empty(
          label,
          tab
            ? 'No HF agent is associated with this tab.'
            : 'Select an agent session to view its HF records.',
        ),
        sessions,
      };
    }
    const agents = await orca.host
      .call('agents.list', { workspaceId: worktreeId })
      .catch(() => null);
    const providerId =
      row.providerSessionId ??
      agents?.agents.find((agent) => agent.terminalId === row.paneKey)?.sessionId;
    const store = await readStore(
      {
        providerId,
        orcaId: row.orcaSessionId,
        paneKey: row.paneKey,
        workspaceKey: worktreeId,
        local: workspace?.hostId === 'local',
        filter: input?.filter?.section !== 'agents' ? input?.filter : undefined,
      },
      signal,
    );
    return {
      workspace: label,
      selected: row.paneKey,
      sessions,
      source: SOURCE_MESSAGES[store.state] ?? SOURCE_MESSAGES.unavailable!,
      sections: makeSections(
        store,
        row,
        input?.filter?.section === 'agents' ? input.filter.groups : undefined,
      ),
    };
  });
}
