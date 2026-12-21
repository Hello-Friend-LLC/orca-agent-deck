import type { Exec } from '@orca-agent-deck/adapter-cli';
import { runtimeHostId } from '@orca-agent-deck/core';
import type { RuntimeClient } from './client.ts';
import { focusTab, paneTab, type DesktopTab } from './desktop.ts';

interface Bot {
  id: string;
  name: string;
  agent?: string;
  paused?: boolean;
  server?: { on?: string; name?: string };
}

interface Chat {
  id: string;
  lastActivityAt: number;
  closed?: boolean;
}

export interface RecentBot {
  id: string;
  name: string;
  agent?: string;
  paused: boolean;
  environment: string;
  chatId: string;
  lastActivityAt: number;
}

export const RECENT_BOT_SLOTS = 3;

async function command<T>(exec: Exec, args: string[]): Promise<T> {
  const reply = JSON.parse(await exec([...args, '--json'])) as { ok?: boolean; result?: T };
  if (!reply.ok || !reply.result) throw new Error('Orca bot request failed');
  return reply.result;
}

export async function readRecentBots(exec: Exec): Promise<RecentBot[]> {
  // Orca's desktop roster includes both local bots and paired bots with their owning server.
  const [{ bots }, { environments }] = await Promise.all([
    command<{ bots: Bot[] }>(exec, ['bot', 'list', '--environment', 'local']),
    command<{ environments: { id: string; name: string }[] }>(exec, ['environment', 'list']),
  ]);
  const reads = await Promise.allSettled(
    bots.map(async (bot): Promise<RecentBot | null> => {
      const server = bot.server?.on || bot.server?.name;
      const environment = server
        ? environments.find((row) => row.id === server || row.name === server)?.id
        : 'local';
      if (!environment) return null;
      const { chats } = await command<{ chats: Chat[] }>(exec, [
        'bot',
        'chats',
        '--bot',
        bot.id,
        '--environment',
        environment,
      ]);
      const latest = chats
        .filter((chat) => !chat.closed && chat.id && Number.isFinite(chat.lastActivityAt))
        .sort((a, b) => b.lastActivityAt - a.lastActivityAt || a.id.localeCompare(b.id))[0];
      return latest
        ? {
            id: bot.id,
            name: bot.name,
            agent: bot.agent,
            paused: bot.paused === true,
            environment,
            chatId: latest.id,
            lastActivityAt: latest.lastActivityAt,
          }
        : null;
    }),
  );
  return reads
    .flatMap((row) => (row.status === 'fulfilled' && row.value ? [row.value] : []))
    .sort(
      (a, b) =>
        b.lastActivityAt - a.lastActivityAt ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    )
    .slice(0, RECENT_BOT_SLOTS);
}

type Runtime = Pick<RuntimeClient, 'call'>;

async function botTab(exec: Exec, bot: RecentBot): Promise<DesktopTab | null> {
  const address = bot.chatId.startsWith('orca_session_id:')
    ? bot.chatId
    : 'orca_session_id:' + bot.chatId;
  const { places } = await command<{
    places: { kind: string; worktreeId: string; paneKey?: string; title?: string }[];
  }>(exec, ['agent', 'show', address, '--environment', bot.environment]);
  for (const place of places) {
    const pane = place.kind === 'chat' && place.paneKey ? paneTab(place.paneKey) : null;
    if (!pane || !place.worktreeId) continue;
    return {
      ...pane,
      hostId: bot.environment === 'local' ? 'local' : runtimeHostId(bot.environment),
      workspaceKey: place.worktreeId,
      sessionId: address.slice('orca_session_id:'.length),
      title: place.title || bot.name,
    };
  }
  return null;
}

/** Reveal the chat that was on the key. Opening a hidden tab keeps the existing conversation. */
export async function revealRecentBot(
  runtime: Runtime,
  exec: Exec,
  bot: RecentBot,
): Promise<DesktopTab | null> {
  let tab = await botTab(exec, bot).catch(() => null);
  if (tab && (await focusTab(runtime, tab).catch(() => false))) return tab;
  const address = bot.chatId.startsWith('orca_session_id:')
    ? bot.chatId
    : 'orca_session_id:' + bot.chatId;
  await command(exec, [
    'bot',
    'chats',
    'open',
    'chat:' + address,
    '--bot',
    bot.id,
    '--focus',
    '--environment',
    bot.environment,
  ]);
  tab = await botTab(exec, bot);
  return tab && (await focusTab(runtime, tab).catch(() => false)) ? tab : null;
}
