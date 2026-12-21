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
}

export interface ChatRef extends WorkspaceRef {
  sessionId: string;
  title: string;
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

export async function selectedChat(runtime: Runtime): Promise<ChatRef | null> {
  const workspace = await activeWorkspace(runtime);
  if (!workspace) return null;
  const tabs = await runtime.call<Tabs>('session.tabs.list', {
    worktree: workspaceSelector(workspace),
  });
  const tab = tabs.tabs.find((row) => row.id === tabs.activeTabId && row.type === 'agent-session');
  return tab?.sessionId
    ? { ...workspace, sessionId: tab.sessionId, title: tab.title ?? 'Chat' }
    : null;
}

export async function focusChat(runtime: Runtime, chat: ChatRef): Promise<boolean> {
  if (chat.hostId === 'local') {
    const result = await runtime.call<{ ok?: boolean }>('agentSession.reveal', {
      sessionId: chat.sessionId,
    });
    return result.ok === true;
  }
  // Ask the desktop for its exact registered tab. Never resume or start a replacement conversation.
  const worktree = workspaceSelector(chat);
  const { tabs } = await runtime.call<Tabs>('session.tabs.list', { worktree });
  const tab = tabs.find((row) => row.type === 'agent-session' && row.sessionId === chat.sessionId);
  if (!tab) return false;
  await runtime.call('session.tabs.activate', {
    worktree,
    tabId: tab.id,
    navigation: 'host',
    intent: 'user',
  });
  // Renderer selection may publish after the runtime acknowledges the request.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise((resolve) => setTimeout(resolve, 100));
    const selected = await selectedChat(runtime).catch(() => null);
    if (
      selected?.sessionId === chat.sessionId &&
      selected.hostId === chat.hostId &&
      selected.workspaceKey === chat.workspaceKey
    )
      return true;
  }
  return false;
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
