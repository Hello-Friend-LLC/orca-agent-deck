import {
  action,
  SingletonAction,
  type KeyDownEvent,
  type TitleParametersDidChangeEvent,
  type WillAppearEvent,
  type WillDisappearEvent,
} from '@elgato/streamdeck';
import type { Exec } from '@orca-agent-deck/adapter-cli';
import {
  readRecentBots,
  RECENT_BOT_SLOTS,
  revealRecentBot,
  type DesktopTab,
  type RecentBot,
  type RuntimeClient,
} from '@orca-agent-deck/adapter-runtime';
import { renderKey, renderRecentKey } from '@orca-agent-deck/core';
import { appearance } from '../appearance.ts';
import { KeyCanvas } from './key-canvas.ts';

@action({ UUID: 'pl.1am.orca-agent-deck.recent-bot' })
export class RecentBotKey extends SingletonAction {
  private readonly canvas = new KeyCanvas();
  private readonly slots = new Map<string, number>();
  private readonly shown = new Map<string, RecentBot | undefined>();
  private readonly runtime: RuntimeClient;
  private readonly exec: Exec;
  private readonly onFocus: (tab: DesktopTab) => void;
  private refreshInFlight?: Promise<void>;

  constructor(runtime: RuntimeClient, exec: Exec, onFocus: (tab: DesktopTab) => void) {
    super();
    this.runtime = runtime;
    this.exec = exec;
    this.onFocus = onFocus;
    setInterval(() => void this.refresh(), 15_000);
  }

  override async onWillAppear(ev: WillAppearEvent): Promise<void> {
    if (!ev.action.isKey()) return;
    const slot = Number(ev.payload.settings['slot']);
    this.slots.set(
      ev.action.id,
      Number.isInteger(slot) && slot >= 0 && slot < RECENT_BOT_SLOTS ? slot : 0,
    );
    this.canvas.add(ev.action.id, ev.action);
    await ev.action.setTitle('');
    await this.refresh();
  }

  override onWillDisappear(ev: WillDisappearEvent): void {
    this.canvas.remove(ev.action.id);
    this.shown.delete(ev.action.id);
    this.slots.delete(ev.action.id);
  }

  override onTitleParametersDidChange(ev: TitleParametersDidChangeEvent): Promise<void> {
    return KeyCanvas.wipeTitle(ev);
  }

  override async onKeyDown(ev: KeyDownEvent): Promise<void> {
    const bot = this.shown.get(ev.action.id);
    if (!bot) return;
    const tab = await revealRecentBot(this.runtime, this.exec, bot).catch(() => null);
    if (tab) this.onFocus(tab);
    else await ev.action.showAlert();
  }

  private refresh(): Promise<void> {
    if (this.canvas.keys.size === 0) return Promise.resolve();
    return (this.refreshInFlight ??= readRecentBots(this.exec)
      .then(async (recent) => {
        await Promise.all(
          [...this.canvas.keys].map(async ([id, key]) => {
            const bot = recent[this.slots.get(id) ?? 0];
            const label = Array.from(bot?.name ?? '');
            const image = bot
              ? renderKey(
                  {
                    label: label.length > 22 ? label.slice(0, 21).join('') + '…' : bot.name,
                    agent: bot.agent,
                    state: 'idle',
                    line2: bot.paused ? 'Paused bot' : 'Bot',
                  },
                  { size: 144, ...appearance.options() },
                )
              : renderRecentKey({ state: 'unmapped', label: '', line2: '' });
            this.shown.set(id, bot);
            await this.canvas.draw(id, key, image);
          }),
        );
      })
      .catch(() => {})
      .finally(() => {
        this.refreshInFlight = undefined;
      }));
  }
}
