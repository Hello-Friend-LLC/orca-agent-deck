import { action } from '@elgato/streamdeck';
import { attentionInfo, type DeckController, type InfoModel } from '@orca-agent-deck/core';
import {
  focusChat,
  openPluginPanel,
  openReview,
  selectedChat,
  type ChatRef,
  type RuntimeClient,
} from '@orca-agent-deck/adapter-runtime';
import { InfoKey } from './info-key.ts';

const sameChat = (a: ChatRef | undefined, b: ChatRef) =>
  a?.hostId === b.hostId && a.workspaceKey === b.workspaceKey && a.sessionId === b.sessionId;

export class ChatHistory {
  private recent: ChatRef[] = [];
  private reading: Promise<void> | undefined;
  private switching = false;

  private readonly runtime: Pick<RuntimeClient, 'call'>;
  constructor(runtime: Pick<RuntimeClient, 'call'>) {
    this.runtime = runtime;
  }

  observe(): Promise<void> {
    if (this.switching) return Promise.resolve();
    return (this.reading ??= selectedChat(this.runtime)
      .then((chat) => {
        if (chat) this.remember(chat);
      })
      .catch(() => {})
      .finally(() => {
        this.reading = undefined;
      }));
  }

  private remember(chat: ChatRef): void {
    this.recent = [chat, ...this.recent.filter((seen) => !sameChat(seen, chat))].slice(0, 2);
  }

  get previous(): ChatRef | undefined {
    return this.recent[1];
  }

  async swap(): Promise<boolean> {
    if (this.switching) return false;
    this.switching = true;
    try {
      await this.reading;
      const current = await selectedChat(this.runtime).catch(() => null);
      if (current) this.remember(current);
      const next = current ? this.previous : this.recent[0];
      if (!next || !(await focusChat(this.runtime, next))) return false;
      this.remember(next);
      return true;
    } catch {
      return false;
    } finally {
      this.switching = false;
    }
  }
}

@action({ UUID: 'pl.1am.orca-agent-deck.needs-me' })
export class NeedsMeKey extends InfoKey {
  protected model(c: DeckController): InfoModel {
    return { ...attentionInfo(c.waitingForUser(), 'needs_input', 0), heading: 'NEEDS ME' };
  }

  protected async press(c: DeckController) {
    return (await c.pressNeedsMe()) === 'failed' ? ('failed' as const) : ('ok' as const);
  }
}

@action({ UUID: 'pl.1am.orca-agent-deck.chat-switch' })
export class ChatSwitchKey extends InfoKey {
  private readonly history: ChatHistory;
  constructor(create: () => Promise<DeckController>, history: ChatHistory) {
    super(create);
    this.history = history;
  }

  protected model(): InfoModel {
    const name = this.history.previous?.title;
    const chars = name ? Array.from(name) : [];
    const caption = chars.length > 20 ? chars.slice(0, 19).join('') + '…' : name;
    return {
      tone: 'idle',
      value: 'Swap',
      caption: caption ?? 'Open two chats',
      heading: 'CHAT',
      glyph: 'idle',
    };
  }

  protected async press() {
    return (await this.history.swap()) ? ('ok' as const) : ('failed' as const);
  }
}

@action({ UUID: 'pl.1am.orca-agent-deck.review' })
export class ReviewKey extends InfoKey {
  private readonly runtime: RuntimeClient;
  constructor(create: () => Promise<DeckController>, runtime: RuntimeClient) {
    super(create);
    this.runtime = runtime;
  }

  protected model(): InfoModel {
    return {
      tone: 'idle',
      value: 'Diff',
      caption: 'Current workspace',
      heading: 'REVIEW',
      glyph: 'idle',
    };
  }

  protected async press() {
    return (await openReview(this.runtime).catch(() => false))
      ? ('ok' as const)
      : ('failed' as const);
  }
}

@action({ UUID: 'pl.1am.orca-agent-deck.hf-panel' })
export class HfPanelKey extends InfoKey {
  private readonly runtime: RuntimeClient;
  constructor(create: () => Promise<DeckController>, runtime: RuntimeClient) {
    super(create);
    this.runtime = runtime;
  }

  protected model(): InfoModel {
    return { tone: 'idle', value: 'HF', caption: 'Workspace panel', heading: '', glyph: 'idle' };
  }

  protected async press() {
    const opened = await openPluginPanel(this.runtime, 'hf-workspace', [
      'local.hf-workspace',
    ]).catch(() => null);
    return opened ? ('ok' as const) : ('failed' as const);
  }
}
