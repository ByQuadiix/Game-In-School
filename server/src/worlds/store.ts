import type { GameConfig, VictoryKind } from '@ki-firma/shared/config-schema';
import { createWorld, migrateState, SCHEMA_VERSION, type WorldState } from '@ki-firma/shared/sim';
import { and, desc, eq, inArray, notInArray } from 'drizzle-orm';
import { randomBytes, randomInt } from 'node:crypto';
import { zstdCompressSync, zstdDecompressSync } from 'node:zlib';
import type { Db } from '../db/index.ts';
import { slots, worldMembers, worlds, worldSaves } from '../db/schema.ts';
import type { SaveKind } from './messages.ts';

/** Ring size of autosaves per world (CONCEPT 5.12). Manual/admin saves are kept. */
export const AUTOSAVE_RING = 5;

export interface SlotInfo {
  slot: number;
  world: null | {
    id: string;
    companyName: string;
    difficulty: string;
    mode: string;
    gameTick: number;
    updatedAt: string;
  };
}

export interface MemberRef {
  worldId: string;
  companyId: string;
}

export class WorldStore {
  constructor(
    private readonly db: Db,
    private readonly clock: () => number = Date.now,
  ) {}

  slotsOf(accountId: number, slotCount: number): SlotInfo[] {
    const rows = this.db
      .select({
        slot: slots.slotNo,
        id: worlds.id,
        name: worlds.name,
        difficulty: worlds.difficulty,
        mode: worlds.mode,
        gameTick: worlds.gameTick,
        updatedAt: worlds.updatedAt,
      })
      .from(slots)
      .innerJoin(worldMembers, eq(slots.worldMemberId, worldMembers.id))
      .innerJoin(worlds, eq(worldMembers.worldId, worlds.id))
      .where(eq(slots.accountId, accountId))
      .all();
    return Array.from({ length: slotCount }, (_, i) => {
      const r = rows.find((x) => x.slot === i + 1);
      return {
        slot: i + 1,
        world: r
          ? {
              id: r.id,
              companyName: r.name,
              difficulty: r.difficulty,
              mode: r.mode,
              gameTick: r.gameTick,
              updatedAt: new Date(r.updatedAt).toISOString(),
            }
          : null,
      };
    });
  }

  memberForSlot(accountId: number, slot: number): MemberRef | null {
    const r = this.db
      .select({ worldId: worldMembers.worldId, companyId: worldMembers.companyId })
      .from(slots)
      .innerJoin(worldMembers, eq(slots.worldMemberId, worldMembers.id))
      .where(and(eq(slots.accountId, accountId), eq(slots.slotNo, slot)))
      .get();
    return r ?? null;
  }

  /** Creates a private world for one player in the given (free) slot. */
  create(
    config: GameConfig,
    configHash: string,
    accountId: number,
    slot: number,
    companyName: string,
    difficulty: string,
    botCount = config.bots.count,
    victory: VictoryKind[] = ['endless'],
  ): string {
    const id = randomBytes(8).toString('hex');
    const seed = randomInt(0, 2 ** 31);
    // Bots (CONCEPT 8.2): drawn from the personalities (no repeats while there are enough).
    const personalities = config.bots.personalities;
    const bots = Array.from(
      { length: botCount },
      (_, i) => personalities[(seed + i) % personalities.length]!,
    );
    const state = createWorld(config, {
      seed,
      difficulty,
      victory,
      companies: [
        { name: companyName, controller: { kind: 'human', accountId } },
        ...bots.map((b) => ({
          name: b.name,
          controller: { kind: 'bot' as const, personality: b.id },
        })),
      ],
    });
    const companyId = Object.keys(state.companies)[0]!;
    const now = this.clock();
    this.db.transaction((tx) => {
      tx.insert(worlds)
        .values({
          id,
          name: companyName,
          mode: 'private',
          difficulty,
          botCount: bots.length,
          victoryConditions: JSON.stringify(victory),
          configHash,
          seed,
          gameTick: 0,
          ownerAccountId: accountId,
          createdAt: now,
          updatedAt: now,
        })
        .run();
      const member = tx
        .insert(worldMembers)
        .values({ worldId: id, accountId, companyId, desiredSpeed: 0 })
        .returning({ id: worldMembers.id })
        .get();
      tx.insert(slots)
        .values({ accountId, slotNo: slot, worldMemberId: member.id })
        .onConflictDoUpdate({
          target: [slots.accountId, slots.slotNo],
          set: { worldMemberId: member.id },
        })
        .run();
      tx.insert(worldSaves)
        .values({
          worldId: id,
          kind: 'autosave',
          schemaVersion: SCHEMA_VERSION,
          gameTick: 0,
          stateZstd: zstdCompressSync(Buffer.from(JSON.stringify(state))),
          createdAt: now,
          note: 'Neues Spiel',
        })
        .run();
    });
    return id;
  }

  /** Newest save of any kind = the state to continue from. */
  loadLatest(worldId: string): WorldState {
    const row = this.db
      .select({ data: worldSaves.stateZstd })
      .from(worldSaves)
      .where(eq(worldSaves.worldId, worldId))
      .orderBy(desc(worldSaves.id))
      .limit(1)
      .get();
    if (!row) throw new Error(`World ${worldId} has no save`);
    return migrateState(JSON.parse(zstdDecompressSync(row.data).toString('utf8')));
  }

  writeSave(
    worldId: string,
    kind: SaveKind,
    tick: number,
    schemaVersion: number,
    data: Uint8Array,
    note?: string,
  ): number {
    const now = this.clock();
    return this.db.transaction((tx) => {
      const row = tx
        .insert(worldSaves)
        .values({
          worldId,
          kind,
          schemaVersion,
          gameTick: tick,
          stateZstd: Buffer.from(data),
          createdAt: now,
          note: note ?? null,
        })
        .returning({ id: worldSaves.id })
        .get();
      tx.update(worlds).set({ gameTick: tick, updatedAt: now }).where(eq(worlds.id, worldId)).run();
      // Keep only the newest AUTOSAVE_RING autosaves.
      const keep = tx
        .select({ id: worldSaves.id })
        .from(worldSaves)
        .where(and(eq(worldSaves.worldId, worldId), eq(worldSaves.kind, 'autosave')))
        .orderBy(desc(worldSaves.id))
        .limit(AUTOSAVE_RING)
        .all()
        .map((r) => r.id);
      if (keep.length) {
        tx.delete(worldSaves)
          .where(
            and(
              eq(worldSaves.worldId, worldId),
              eq(worldSaves.kind, 'autosave'),
              notInArray(worldSaves.id, keep),
            ),
          )
          .run();
      }
      return row.id;
    });
  }

  listSaves(worldId: string) {
    return this.db
      .select({
        id: worldSaves.id,
        kind: worldSaves.kind,
        gameTick: worldSaves.gameTick,
        schemaVersion: worldSaves.schemaVersion,
        createdAt: worldSaves.createdAt,
        note: worldSaves.note,
      })
      .from(worldSaves)
      .where(eq(worldSaves.worldId, worldId))
      .orderBy(desc(worldSaves.id))
      .all();
  }

  readSave(
    worldId: string,
    saveId: number,
  ): { state: WorldState; gameTick: number; schemaVersion: number } | null {
    const row = this.db
      .select()
      .from(worldSaves)
      .where(and(eq(worldSaves.worldId, worldId), eq(worldSaves.id, saveId)))
      .get();
    if (!row) return null;
    return {
      state: JSON.parse(zstdDecompressSync(row.stateZstd).toString('utf8')),
      gameTick: row.gameTick,
      schemaVersion: row.schemaVersion,
    };
  }

  /** Copies a save as the newest one, so the world continues from it. */
  restore(worldId: string, saveId: number, note: string): number | null {
    const row = this.db
      .select()
      .from(worldSaves)
      .where(and(eq(worldSaves.worldId, worldId), eq(worldSaves.id, saveId)))
      .get();
    if (!row) return null;
    return this.writeSave(worldId, 'admin', row.gameTick, row.schemaVersion, row.stateZstd, note);
  }

  exists(worldId: string): boolean {
    return !!this.db.select({ id: worlds.id }).from(worlds).where(eq(worlds.id, worldId)).get();
  }

  delete(worldId: string): void {
    this.db.delete(worlds).where(eq(worlds.id, worldId)).run();
  }

  /** Private worlds owned by an account (deleted together with the account). */
  privateWorldsOf(accountId: number): string[] {
    return this.db
      .select({ id: worlds.id })
      .from(worlds)
      .where(and(eq(worlds.ownerAccountId, accountId), inArray(worlds.mode, ['private'])))
      .all()
      .map((r) => r.id);
  }
}
