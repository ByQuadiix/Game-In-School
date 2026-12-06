import { applyPatch, type ServerMessage } from '@ki-firma/shared';
import type { GameConfig } from '@ki-firma/shared/config-schema';
import {
  catalog,
  type Action,
  type ActionResult,
  type Catalog,
  type PlayerView,
  type Speed,
} from '@ki-firma/shared/sim';
import type { GameConnection } from '../net/connection.svelte.ts';
import { ACTION_ERROR } from './texts.ts';

export interface Joined {
  worldId: string;
  slot: number;
  companyId: string;
  config: GameConfig;
  catalog: Catalog;
}

/** Client side of a joined world: the player's view, kept current by server deltas. */
export class Game {
  joined = $state.raw<Joined | null>(null);
  view = $state<PlayerView | null>(null);
  speed = $state<Speed>(0);
  /** Last action error, shown as a toast. */
  error = $state<string | null>(null);
  /** Why the player was sent back to the slot list. */
  leftReason = $state<string | null>(null);
  joinError = $state<string | null>(null);
  joining = $state(false);

  private wantSlot: number | null = null;
  private seq = 0;
  private readonly pending = new Map<number, (r: ActionResult) => void>();
  conn: GameConnection | null = null;

  handle(msg: ServerMessage): void {
    switch (msg.t) {
      case 'welcome':
        // After a reconnect the server forgot our world: join again.
        if (this.wantSlot !== null) this.conn?.send({ t: 'join', slot: this.wantSlot });
        break;
      case 'joined':
        this.joined = {
          worldId: msg.worldId,
          slot: msg.slot,
          companyId: msg.companyId,
          config: msg.config,
          catalog: catalog(msg.config),
        };
        this.view = msg.view;
        this.speed = msg.speed;
        this.joining = false;
        this.leftReason = null;
        break;
      case 'view':
        if (this.view) applyPatch(this.view, msg.patch);
        break;
      case 'speed':
        this.speed = msg.speed;
        break;
      case 'actionResult':
        this.pending.get(msg.id)?.(msg.result);
        this.pending.delete(msg.id);
        break;
      case 'left':
        // Own decisions (leave, switching slots) need no notice.
        if (msg.reason === 'switched' || msg.reason === 'left') break;
        this.reset();
        this.leftReason = msg.reason;
        break;
      case 'error':
        if (this.joining) {
          this.joining = false;
          this.wantSlot = null;
          this.joinError = msg.message;
        }
        break;
    }
  }

  join(slot: number): void {
    this.wantSlot = slot;
    this.joining = true;
    this.joinError = null;
    this.leftReason = null;
    this.conn?.send({ t: 'join', slot });
  }

  leave(): void {
    this.conn?.send({ t: 'leave' });
    this.reset();
  }

  setSpeed(speed: Speed): void {
    this.conn?.send({ t: 'speed', speed });
  }

  /** Sends an action; resolves with the server's verdict. Errors also show as a toast. */
  act(action: Action): Promise<ActionResult> {
    const id = ++this.seq;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ ok: false, code: 'unknown_company' });
      }, 10_000);
      this.pending.set(id, (r) => {
        clearTimeout(timer);
        if (!r.ok) this.error = ACTION_ERROR[r.code]?.(r.params) ?? r.code;
        resolve(r);
      });
      this.conn?.send({ t: 'action', id, action });
    });
  }

  private reset(): void {
    this.wantSlot = null;
    this.joined = null;
    this.view = null;
    this.speed = 0;
    for (const resolve of this.pending.values()) resolve({ ok: false, code: 'unknown_company' });
    this.pending.clear();
  }
}
