import { diff } from '@ki-firma/shared';
import type { GameConfig } from '@ki-firma/shared/config-schema';
import {
  applyAction,
  catalog,
  forceEvent,
  playerView,
  tick,
  type PlayerView,
  type Speed,
  type WorldState,
} from '@ki-firma/shared/sim';
import { zstdCompressSync } from 'node:zlib';
import type { FromRunner, RunnerInit, SaveKind, ToRunner } from './messages.ts';

/**
 * Runs one world: ticks at the chosen speed, applies actions immediately (also
 * while paused: build and plan during the pause, CONCEPT 5.13) and sends each
 * member a delta of their view at most every flushMs (CONCEPT 4.2: <= 4/s).
 * Runs inside a worker thread in production, in-process in tests.
 */
export class WorldRunner {
  private speed: Speed = 0;
  private readonly lastViews = new Map<string, PlayerView | null>();
  private tickTimer: ReturnType<typeof setInterval> | null = null;
  private flushTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly autosaveTimer: ReturnType<typeof setInterval>;
  private lastSavedTick: number;
  private stopped = false;

  constructor(
    private readonly state: WorldState,
    private readonly init: Omit<RunnerInit, 'state'> & { config: GameConfig },
    private readonly send: (msg: FromRunner) => void,
  ) {
    this.lastSavedTick = state.tick;
    this.autosaveTimer = setInterval(() => {
      if (this.state.tick !== this.lastSavedTick) this.snapshot('autosave');
    }, init.autosaveMs);
    this.autosaveTimer.unref?.();
  }

  get currentTick(): number {
    return this.state.tick;
  }

  handle(msg: ToRunner): void {
    if (this.stopped) return;
    try {
      switch (msg.type) {
        case 'join':
          this.lastViews.set(msg.companyId, null);
          this.flushNow();
          this.send({ type: 'speed', speed: this.speed });
          break;
        case 'leave':
          this.lastViews.delete(msg.companyId);
          break;
        case 'action': {
          const result = applyAction(this.state, msg.companyId, msg.action, this.init.config);
          this.send({ type: 'actionResult', reqId: msg.reqId, result });
          if (result.ok) this.flushNow();
          break;
        }
        case 'speed':
          this.setSpeed(msg.speed);
          break;
        case 'save':
          this.snapshot(msg.kind, msg.note, msg.reqId);
          break;
        case 'triggerEvent': {
          const human = Object.values(this.state.companies).find(
            (c) => c.controller.kind === 'human',
          );
          if (human && forceEvent(this.state, human, catalog(this.init.config), msg.eventId)) {
            this.onAlert();
            this.flushNow();
          }
          break;
        }
        case 'stop':
          this.stop();
          break;
      }
    } catch (err) {
      this.send({ type: 'error', message: (err as Error).stack ?? String(err) });
    }
  }

  private setSpeed(speed: Speed): void {
    if (speed === this.speed) return;
    this.speed = speed;
    if (this.tickTimer) clearInterval(this.tickTimer);
    this.tickTimer = null;
    if (speed > 0) {
      this.tickTimer = setInterval(() => this.step(), this.init.tickMs / speed);
    } else {
      // Show the exact paused state before announcing the pause.
      this.flushNow();
      if (this.state.tick !== this.lastSavedTick) this.snapshot('autosave'); // CONCEPT 5.12
    }
    this.send({ type: 'speed', speed });
  }

  /** Events slow the game down (CONCEPT 5.13): 2x/4x -> 1x, on "Leicht" -> pause. */
  private onAlert(): void {
    const level = this.init.config.difficulty.levels[this.state.settings.difficulty];
    if (level?.pause_on_event) this.setSpeed(0);
    else if (this.speed > 1) this.setSpeed(1);
  }

  private step(): void {
    try {
      const { alerts } = tick(this.state, this.init.config);
      // Events slow the game down so the player can react (CONCEPT 5.13):
      // 2x/4x -> 1x; on difficulties with pause_on_event (Leicht) -> pause.
      if (alerts.length) {
        this.onAlert();
        this.flushNow();
        return;
      }
    } catch (err) {
      this.setSpeed(0);
      this.send({ type: 'error', message: (err as Error).stack ?? String(err) });
      return;
    }
    if (!this.flushTimer) this.flushTimer = setTimeout(() => this.flushNow(), this.init.flushMs);
  }

  private flushNow(): void {
    if (this.flushTimer) clearTimeout(this.flushTimer);
    this.flushTimer = null;
    for (const [companyId, prev] of this.lastViews) {
      const view = playerView(this.state, companyId);
      if (!prev) this.send({ type: 'view', companyId, full: view });
      else {
        const patch = diff(prev, view);
        if (patch.length) this.send({ type: 'view', companyId, patch });
      }
      this.lastViews.set(companyId, view);
    }
  }

  private snapshot(kind: SaveKind, note?: string, reqId?: number): void {
    const data = zstdCompressSync(Buffer.from(JSON.stringify(this.state)));
    this.lastSavedTick = this.state.tick;
    this.send({
      type: 'snapshot',
      kind,
      ...(note !== undefined && { note }),
      ...(reqId !== undefined && { reqId }),
      tick: this.state.tick,
      schemaVersion: this.state.schemaVersion,
      // Own copy: Node's Buffer may live in a shared pool that cannot be transferred to another thread.
      data: new Uint8Array(data),
    });
  }

  /** Final save, timers off. The runner is unusable afterwards. */
  stop(): void {
    if (this.stopped) return;
    if (this.tickTimer) clearInterval(this.tickTimer);
    if (this.flushTimer) clearTimeout(this.flushTimer);
    clearInterval(this.autosaveTimer);
    if (this.state.tick !== this.lastSavedTick) this.snapshot('autosave');
    this.stopped = true;
    this.send({ type: 'stopped' });
  }
}
