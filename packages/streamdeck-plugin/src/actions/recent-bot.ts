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
import { envHostId, renderRecentKey, type DeckController } from '@orca-agent-deck/core';
import { KeyCanvas } from './key-canvas.ts';

@action({ UUID: 'pl.1am.orca-agent-deck.recent-bot' })
export class RecentBotKey extends SingletonAction {
  private readonly canvas = new KeyCanvas();
  private readonly slots = new Map<string, number>();
  private readonly shown = new Map<string, RecentBot | undefined>();
  private readonly runtime: RuntimeClient;
  private readonly exec: Exec;
  private readonly onFocus: (tab: DesktopTab) => void;
  private readonly controller: () => Promise<DeckController>;
  private recent: RecentBot[] = [];
  private nextRosterRead = 0;
  private refreshInFlight?: Promise<void>;

  constructor(
    runtime: RuntimeClient,
    exec: Exec,
    onFocus: (tab: DesktopTab) => void,
    controller: () => Promise<DeckController>,
  ) {
    super();
    this.runtime = runtime;
    this.exec = exec;
    this.onFocus = onFocus;
    this.controller = controller;
    setInterval(() => void this.refresh(), 2000);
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
    return (this.refreshInFlight ??= this.repaint()
      .catch(() => {})
      .finally(() => {
        this.refreshInFlight = undefined;
      }));
  }

  private async readRoster(): Promise<void> {
    if (Date.now() < this.nextRosterRead) return;
    this.nextRosterRead = Date.now() + 15_000;
    this.recent = await readRecentBots(this.exec).catch(() => this.recent);
  }

  private async repaint(): Promise<void> {
    const [deck] = await Promise.all([this.controller(), this.readRoster()]);
    await deck.refresh([]);
    await Promise.all(
      [...this.canvas.keys].map(async ([id, key]) => {
        const bot = this.recent[this.slots.get(id) ?? 0];
        this.shown.set(id, bot);
        const host = bot && (bot.environment === 'local' ? 'local' : envHostId(bot.environment));
        const state =
          bot && host
            ? (deck.paneStateForHandle(bot.chatId.replace(/^orca_session_id:/, ''), host) ??
              (bot.paused ? 'idle' : 'offline'))
            : 'unmapped';
        await this.canvas.draw(
          id,
          key,
          renderRecentKey(
            { state, label: bot?.name ?? '', line2: '', agent: bot?.agent },
            bot && host ? deck.botWorkerCounts(bot.name, host) : undefined,
          ),
        );
      }),
    );
  }
}
