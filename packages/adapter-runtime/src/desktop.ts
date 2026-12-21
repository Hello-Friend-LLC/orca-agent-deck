import { activePaneKey, type Exec } from '@orca-agent-deck/adapter-cli';
import type { RuntimeClient } from './client.ts';

type Runtime = Pick<RuntimeClient, 'call'>;
export interface WorkspaceRef {
  hostId: string;
  workspaceKey: string;
}

interface TabRow {
  id: string;
  type: string;
  sessionId?: string;
  title?: string;
  activeLeafId?: string;
}

export interface DesktopTab extends WorkspaceRef {
  tabId: string;
  leafId?: string;
  sessionId?: string;
  title: string;
}

interface DesktopSelection {
  tabs: DesktopTab[];
  active?: DesktopTab;
}

export type DesktopTabs = (workspace: WorkspaceRef) => Promise<DesktopSelection>;

export const runtimeEnvironment = (hostId: string): string | undefined =>
  hostId.startsWith('runtime:') ? decodeURIComponent(hostId.slice('runtime:'.length)) : undefined;

export function paneTab(paneKey: string): { tabId: string; leafId: string } | null {
  const divider = paneKey.lastIndexOf(':');
  return divider > 0 && divider < paneKey.length - 1
    ? { tabId: paneKey.slice(0, divider), leafId: paneKey.slice(divider + 1) }
    : null;
}

interface Tabs {
  activeTabId?: string;
  tabs: TabRow[];
}

const workspaceSelector = ({ workspaceKey }: WorkspaceRef) => 'id:' + workspaceKey;

export async function activeWorkspace(runtime: Runtime): Promise<WorkspaceRef | null> {
  const { windows } = await runtime.call<{
    windows: {
      kind: string;
      focused?: boolean;
      live?: boolean;
      view?: { activeWorkspace?: WorkspaceRef };
    }[];
  }>('window.list');
  const live = windows.filter((window) => window.live !== false);
  return (
    (live.find((window) => window.focused) ?? live.find((window) => window.kind === 'main'))?.view
      ?.activeWorkspace ?? null
  );
}

export async function selectedTab(
  runtime: Runtime,
  pairedTabs?: DesktopTabs,
  lastReveal?: DesktopTab,
): Promise<DesktopTab | null> {
  const workspace = await activeWorkspace(runtime);
  if (!workspace) return null;
  const { tabs, activeTabId } = await runtime
    .call<Tabs>('session.tabs.list', { worktree: workspaceSelector(workspace) })
    .catch(() => ({ tabs: [], activeTabId: undefined }));
  const tab = tabs.find((row) => row.id === activeTabId);
  if (tab) {
    if (!tab.sessionId && tab.type !== 'terminal') return null;
    return {
      ...workspace,
      tabId: tab.id,
      leafId: tab.activeLeafId,
      sessionId: tab.sessionId,
      title: tab.title || (tab.sessionId ? 'Chat' : 'Terminal'),
    };
  }
  if (!runtimeEnvironment(workspace.hostId) || !pairedTabs) return null;
  const { tabs: candidates, active } = await pairedTabs(workspace);
  if (active) return active;
  if (
    lastReveal?.hostId === workspace.hostId &&
    lastReveal.workspaceKey === workspace.workspaceKey
  ) {
    const revealed = candidates.find((candidate) => candidate.tabId === lastReveal.tabId);
    if (revealed) return { ...revealed, leafId: lastReveal.leafId ?? revealed.leafId };
  }
  // Paired layouts can omit the active tab on this Orca build. A single candidate is unambiguous.
  return candidates.length === 1 ? candidates[0]! : null;
}

interface PairedAgent {
  kind: string;
  orcaSessionId?: string;
  paneKey?: string;
  worktreeId: string;
  title?: string;
}

interface PairedTerminal {
  tabId: string;
  leafId: string;
  worktreeId: string;
  title?: string;
  connected: boolean;
  orphaned?: boolean;
}

export async function listPairedTabs(
  exec: Exec,
  workspace: WorkspaceRef,
): Promise<DesktopSelection> {
  const environment = runtimeEnvironment(workspace.hostId);
  if (!environment) return { tabs: [] };
  const args = ['--worktree', workspaceSelector(workspace), '--environment', environment, '--json'];
  const [agents, terminals] = await Promise.all([
    exec(['agent', 'list', ...args])
      .then((out) => (JSON.parse(out) as { result?: { agents: PairedAgent[] } }).result?.agents)
      .catch(() => undefined),
    exec(['terminal', 'list', '--include-visual-layouts', ...args])
      .then(
        (out) =>
          (
            JSON.parse(out) as {
              result?: {
                terminals: PairedTerminal[];
                visualLayouts?: Parameters<typeof activePaneKey>[0];
              };
            }
          ).result,
      )
      .catch(() => undefined),
  ]);
  const tabs = new Map<string, DesktopTab>();
  for (const row of agents ?? []) {
    if (row.kind !== 'chat' || row.worktreeId !== workspace.workspaceKey || !row.paneKey) continue;
    const pane = paneTab(row.paneKey);
    if (pane)
      tabs.set(pane.tabId, {
        ...workspace,
        ...pane,
        sessionId: row.orcaSessionId,
        title: row.title || 'Chat',
      });
  }
  for (const row of terminals?.terminals ?? []) {
    if (
      row.worktreeId !== workspace.workspaceKey ||
      row.orphaned ||
      !row.connected ||
      tabs.has(row.tabId)
    )
      continue;
    tabs.set(row.tabId, {
      ...workspace,
      tabId: row.tabId,
      leafId: row.leafId,
      title: row.title || 'Terminal',
    });
  }
  const key = activePaneKey(terminals?.visualLayouts, workspace.workspaceKey);
  const pane = key ? paneTab(key) : null;
  const tab = pane ? tabs.get(pane.tabId) : undefined;
  return {
    tabs: [...tabs.values()],
    active: tab && pane ? { ...tab, leafId: pane.leafId } : undefined,
  };
}

export async function focusTab(runtime: Runtime, tab: DesktopTab): Promise<boolean> {
  if (tab.hostId === 'local' && tab.sessionId) {
    const result = await runtime.call<{ ok?: boolean }>('agentSession.reveal', {
      sessionId: tab.sessionId,
    });
    return result.ok === true;
  }
  if (!tab.leafId) {
    if (runtimeEnvironment(tab.hostId)) return false;
    const target = workspaceSelector(tab);
    await runtime.call('session.tabs.activate', {
      worktree: target,
      tabId: tab.tabId,
      intent: 'user',
    });
    const selected = await selectedTab(runtime);
    return (
      selected?.hostId === tab.hostId &&
      selected.workspaceKey === tab.workspaceKey &&
      selected.tabId === tab.tabId
    );
  }
  const result = await runtime.call<{ reveal?: { navigated?: boolean } }>('terminal.reveal', {
    worktreeId: tab.workspaceKey,
    tabId: tab.tabId,
    leafId: tab.leafId,
    executionHostId: tab.hostId,
  });
  return result.reveal?.navigated === true;
}

export async function openReview(runtime: Runtime): Promise<boolean> {
  const workspace = await activeWorkspace(runtime);
  if (!workspace) return false;
  const worktree = workspaceSelector(workspace);
  const { entries } = await runtime.call<{
    entries: { path: string; oldPath?: string; area: string; status: string }[];
  }>('git.status', { worktree, includeIgnored: false, includeLineStats: false });
  const change = entries.find((entry) => entry.area === 'unstaged') ?? entries[0];
  if (!change) return false;
  await runtime.call('files.openDiff', {
    worktree,
    relativePath: change.path,
    ...(change.oldPath ? { oldPath: change.oldPath } : {}),
    staged: change.area === 'staged',
    navigation: 'host',
  });
  return true;
}
