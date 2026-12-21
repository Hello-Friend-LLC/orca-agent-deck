import { describe, expect, it, vi } from 'vitest';
import type { RuntimeClient } from './client.ts';
import { focusTab, listPairedTabs, openReview, selectedTab } from './desktop.ts';

const workspace = { hostId: 'runtime:lab', workspaceKey: 'ws1' };
const agentTab = { id: 'tab-a', type: 'agent-session', sessionId: 'chat-a', title: 'Chat A' };
const chat = {
  leafId: 'leaf-a',
  ...workspace,
  tabId: agentTab.id,
  sessionId: agentTab.sessionId,
  title: agentTab.title,
};
const terminal = { ...workspace, tabId: 'term-b', title: 'Terminal B', leafId: 'l1' };

describe('Orca workspace controls', () => {
  it('reads the exact selected chat from the foreground workspace', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce({
        windows: [{ kind: 'main', focused: true, view: { activeWorkspace: workspace } }],
      })
      .mockResolvedValueOnce({
        activeTabId: 'tab-a',
        tabs: [{ ...agentTab, activeLeafId: chat.leafId }],
      });
    expect(await selectedTab({ call } as Pick<RuntimeClient, 'call'>)).toEqual(chat);
    expect(call).toHaveBeenLastCalledWith('session.tabs.list', { worktree: 'id:ws1' });
  });

  it('reveals the exact paired bot tab or terminal and checks the renderer receipt', async () => {
    const call = vi.fn().mockResolvedValue({ reveal: { navigated: true } });
    expect(await focusTab({ call }, chat)).toBe(true);
    expect(call).toHaveBeenLastCalledWith('terminal.reveal', {
      worktreeId: 'ws1',
      tabId: chat.tabId,
      leafId: chat.leafId,
      executionHostId: workspace.hostId,
    });
    expect(await focusTab({ call }, { ...terminal, leafId: 'leaf-b' })).toBe(true);
    expect(call).toHaveBeenLastCalledWith('terminal.reveal', {
      worktreeId: 'ws1',
      tabId: terminal.tabId,
      leafId: 'leaf-b',
      executionHostId: workspace.hostId,
    });
    call.mockResolvedValue({ reveal: { navigated: false } });
    expect(await focusTab({ call }, chat)).toBe(false);
  });

  it('uses the renderer selection for terminal tabs', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce({ windows: [{ kind: 'main', view: { activeWorkspace: workspace } }] })
      .mockResolvedValueOnce({
        tabs: [
          agentTab,
          { id: terminal.tabId, title: terminal.title, type: 'terminal', activeLeafId: 'leaf-b' },
        ],
        activeTabId: terminal.tabId,
      });
    expect(await selectedTab({ call })).toMatchObject({ ...terminal, leafId: 'leaf-b' });
  });

  it('does not guess a paired selection among multiple candidates', async () => {
    const call = vi
      .fn()
      .mockImplementation(async (method: string) =>
        method === 'window.list'
          ? { windows: [{ kind: 'main', view: { activeWorkspace: workspace } }] }
          : { tabs: [] },
      );
    expect(await selectedTab({ call }, async () => ({ tabs: [chat, terminal] }))).toBeNull();
    expect(await selectedTab({ call }, async () => ({ tabs: [chat] }))).toEqual(chat);
    expect(await selectedTab({ call }, async () => ({ tabs: [chat, terminal] }), terminal)).toEqual(
      terminal,
    );
  });

  it('discovers native bot and terminal tabs by their host-scoped pane addresses', async () => {
    const cli = vi.fn(async ([family]: string[]) =>
      JSON.stringify({
        result:
          family === 'agent'
            ? {
                agents: [
                  {
                    kind: 'chat',
                    orcaSessionId: 'chat-a',
                    paneKey: 'tab-a:leaf-a',
                    worktreeId: 'ws1',
                    title: 'Chat A',
                  },
                ],
              }
            : {
                visualLayouts: [
                  {
                    worktreeId: 'ws1',
                    root: {
                      activeTabId: 'term-b',
                      tabs: [{ tabId: 'term-b', activeLeafId: 'l2' }],
                    },
                  },
                ],
                terminals: [
                  {
                    tabId: 'term-b',
                    leafId: 'l1',
                    connected: true,
                    worktreeId: 'ws1',
                    title: 'Terminal B',
                  },
                  {
                    tabId: 'term-b',
                    leafId: 'l2',
                    connected: true,
                    worktreeId: 'ws1',
                    title: 'Terminal B',
                  },
                  { tabId: 'elsewhere', leafId: 'l3', connected: true, worktreeId: 'ws2' },
                ],
              },
      }),
    );
    expect(await listPairedTabs(cli, workspace)).toEqual({
      tabs: [chat, terminal],
      active: { ...terminal, leafId: 'l2' },
    });
  });

  it('opens a real diff without changing the working tree', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce({ windows: [{ kind: 'main', view: { activeWorkspace: workspace } }] })
      .mockResolvedValueOnce({ entries: [{ path: 'source.ts', status: 'M', area: 'unstaged' }] })
      .mockResolvedValueOnce({});
    expect(await openReview({ call } as Pick<RuntimeClient, 'call'>)).toBe(true);
    expect(call).toHaveBeenLastCalledWith('files.openDiff', {
      worktree: 'id:ws1',
      relativePath: 'source.ts',
      staged: false,
      navigation: 'host',
    });
  });
});
