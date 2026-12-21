import { describe, expect, it, vi } from 'vitest';
import type { RuntimeClient } from './client.ts';
import { focusChat, openReview, selectedChat } from './desktop.ts';

const workspace = { hostId: 'runtime:lab', workspaceKey: 'ws1' };
const agentTab = { id: 'tab-a', type: 'agent-session', sessionId: 'chat-a', title: 'Chat A' };
const chat = { ...workspace, sessionId: agentTab.sessionId, title: agentTab.title };

describe('Orca workspace controls', () => {
  it('reads the exact selected chat from the foreground workspace', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce({
        windows: [{ kind: 'main', focused: true, view: { activeWorkspace: workspace } }],
      })
      .mockResolvedValueOnce({ activeTabId: 'tab-a', tabs: [agentTab] });
    expect(await selectedChat({ call } as Pick<RuntimeClient, 'call'>)).toEqual(chat);
    expect(call).toHaveBeenLastCalledWith('session.tabs.list', { worktree: 'id:ws1' });
  });

  it('only accepts a paired switch when the desktop confirms the exact chat', async () => {
    const call = vi
      .fn()
      .mockResolvedValueOnce({ tabs: [agentTab] })
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ windows: [{ kind: 'main', view: { activeWorkspace: workspace } }] })
      .mockResolvedValueOnce({ activeTabId: 'tab-a', tabs: [agentTab] });
    expect(await focusChat({ call } as Pick<RuntimeClient, 'call'>, chat)).toBe(true);
    expect(call).toHaveBeenNthCalledWith(2, 'session.tabs.activate', {
      worktree: 'id:ws1',
      tabId: 'tab-a',
      navigation: 'host',
      intent: 'user',
    });
    call.mockReset().mockResolvedValueOnce({ tabs: [] });
    expect(await focusChat({ call } as Pick<RuntimeClient, 'call'>, chat)).toBe(false);
    expect(call).toHaveBeenCalledTimes(1);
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
