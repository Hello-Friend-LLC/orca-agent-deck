import { expect, it, vi } from 'vitest';
import { readRecentBots, revealRecentBot, type RecentBot } from './recent-bots.ts';

const envelope = (result: object) => JSON.stringify({ ok: true, result });

it('ranks distinct local and paired bots by the activity of their latest open chat', async () => {
  const bots = [
    { id: 'a', name: 'Alpha', server: { on: 'lab' } },
    { id: 'b', name: 'Beta', paused: true },
    { id: 'c', name: 'Gamma' },
    { id: 'd', name: 'Delta' },
    { id: 'e', name: 'No activity' },
  ];
  const chats = {
    a: [
      { id: 'old', lastActivityAt: 10 },
      { id: 'new', lastActivityAt: 90 },
    ],
    b: [
      { id: 'b1', lastActivityAt: 70 },
      { id: 'closed', lastActivityAt: 100, closed: true },
    ],
    c: [{ id: 'c1', lastActivityAt: 80 }],
    d: [{ id: 'd1', lastActivityAt: 60 }],
    e: [],
  };
  const exec = vi.fn(async (args: string[]) => {
    if (args[0] === 'environment')
      return envelope({ environments: [{ id: 'env-lab', name: 'lab' }] });
    if (args[1] === 'list') return envelope({ bots });
    return envelope({ chats: chats[args[3] as keyof typeof chats] });
  });
  const recent = await readRecentBots(exec);
  expect(recent.map(({ id, chatId }) => [id, chatId])).toEqual([
    ['a', 'new'],
    ['c', 'c1'],
    ['b', 'b1'],
  ]);
  expect(recent[2]?.paused).toBe(true);
  expect(exec).toHaveBeenCalledWith([
    'bot',
    'chats',
    '--bot',
    'a',
    '--environment',
    'env-lab',
    '--json',
  ]);
});

it('reveals the advertised bot chat by its exact paired pane', async () => {
  const bot: RecentBot = {
    id: 'bot-id',
    name: 'Design',
    paused: false,
    environment: 'env-lab',
    chatId: 'chat-id',
    lastActivityAt: 20,
  };
  const call = vi.fn().mockResolvedValue({ reveal: { navigated: true } });
  const exec = vi.fn(async () =>
    envelope({
      places: [
        { kind: 'chat', worktreeId: 'folder:x', paneKey: 'bot-tab:leaf', title: 'Design notes' },
      ],
    }),
  );
  expect(await revealRecentBot({ call }, exec, bot)).toMatchObject({
    sessionId: 'chat-id',
    tabId: 'bot-tab',
  });
  expect(call).toHaveBeenCalledWith('terminal.reveal', {
    worktreeId: 'folder:x',
    executionHostId: 'runtime:env-lab',
    leafId: 'leaf',
    tabId: 'bot-tab',
  });
  expect(exec).toHaveBeenCalledTimes(1);
});
