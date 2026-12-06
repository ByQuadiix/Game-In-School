import type { GameConfig } from '@ki-firma/shared/config-schema';
import type { Action, ActionResult, PlayerView, Speed, WorldState } from '@ki-firma/shared/sim';
import type { PatchOp } from '@ki-firma/shared';

export type SaveKind = 'autosave' | 'manual' | 'admin';

/** Data a runner starts with (worker_threads workerData). */
export interface RunnerInit {
  worldId: string;
  state: WorldState;
  config: GameConfig;
  tickMs: number;
  autosaveMs: number;
  flushMs: number;
}

/** Manager -> runner. */
export type ToRunner =
  | { type: 'join'; companyId: string }
  | { type: 'leave'; companyId: string }
  | { type: 'action'; reqId: number; companyId: string; action: Action }
  | { type: 'speed'; speed: Speed }
  | { type: 'save'; kind: SaveKind; note?: string; reqId?: number }
  | { type: 'triggerEvent'; eventId: string }
  | { type: 'stop' };

/** Runner -> manager. */
export type FromRunner =
  | { type: 'view'; companyId: string; full?: PlayerView; patch?: PatchOp[] }
  | { type: 'actionResult'; reqId: number; result: ActionResult }
  | { type: 'speed'; speed: Speed }
  | {
      type: 'snapshot';
      kind: SaveKind;
      note?: string;
      reqId?: number;
      tick: number;
      schemaVersion: number;
      /** zstd-compressed JSON of the WorldState. */
      data: Uint8Array;
    }
  | { type: 'stopped' }
  | { type: 'error'; message: string };
