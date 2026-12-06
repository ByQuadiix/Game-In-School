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
  let v = s.schemaVersion;
  if (v > SCHEMA_VERSION) {
    throw new Error(`World state schema ${v} is newer than this server (${SCHEMA_VERSION})`);
  }
  if (v === 1) {
    // v2: sites got a fuse.
    for (const c of Object.values(s.companies))
      for (const site of c.sites) site.fuseBlown ??= false;
    v = 2;
  }
  s.schemaVersion = v;
  return s;
}
