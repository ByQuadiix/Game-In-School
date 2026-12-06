import { SCHEMA_VERSION, type WorldState } from './types.ts';

/**
 * Brings a stored world state up to the current schemaVersion (CONCEPT 9.1).
 * Add one step per version bump: `if (v === 1) { ...; v = 2 }`.
 */
export function migrateState(raw: unknown): WorldState {
  const s = raw as WorldState;
  if (!s || typeof s !== 'object' || typeof s.schemaVersion !== 'number') {
    throw new Error('Not a world state');
  }
  const v = s.schemaVersion;
  if (v > SCHEMA_VERSION) {
    throw new Error(`World state schema ${v} is newer than this server (${SCHEMA_VERSION})`);
  }
  // v1 is current; no steps yet.
  s.schemaVersion = SCHEMA_VERSION;
  return s;
}
