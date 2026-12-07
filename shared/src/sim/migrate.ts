import { SCHEMA_VERSION, type Company, type WorldState } from './types.ts';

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
  if (v === 2) {
    // v3: research, events, modifiers, upgrades (M3).
    for (const c of Object.values(s.companies)) {
      c.modifiers ??= [];
      c.research ??= { completed: [], active: null, queue: [] };
      c.dataPoints ??= 0;
      c.trainingReserve ??= 0;
      c.lastHour.trainingCe ??= 0;
      c.events ??= { active: null, cooldowns: {}, lastStartedAt: -Infinity, scheduled: [] };
      c.today.otherCosts ??= 0;
      for (const d of c.history) d.otherCosts ??= 0;
      for (const site of c.sites) {
        site.upgrades ??= [];
        site.pendingUpgrades ??= [];
        site.extraPowerKw ??= 0;
        for (const rack of site.racks) for (const srv of rack.servers) srv.downUntil ??= 0;
      }
    }
    v = 3;
  }
  if (v === 3) {
    // v4: public price history for bots.
    for (const c of Object.values(s.companies))
      c.priceLog ??= [
        { tick: s.tick, price: (c as unknown as { service: { price: number } }).service.price },
      ];
    v = 4;
  }
  if (v === 4) {
    // v5: milestones.
    for (const c of Object.values(s.companies)) c.milestones ??= [];
    v = 5;
  }
  if (v === 5) {
    // v6: phases, company value, loans, bankruptcy.
    for (const c of Object.values(s.companies)) {
      c.phase ??= c.milestones.includes('garage_full') ? 2 : 1;
      c.status ??= 'active';
      c.firmValue ??= c.money;
      c.loans ??= [];
      c.negativeDays ??= 0;
      c.bailoutUsed ??= false;
    }
    v = 6;
  }
  if (v === 6) {
    // v7: staff.
    for (const c of Object.values(s.companies)) c.staff ??= {};
    v = 7;
  }
  if (v === 7) {
    // v8: servers in transit.
    for (const c of Object.values(s.companies)) c.transit ??= [];
    v = 8;
  }
  if (v === 8) {
    // v9: blueprints and build orders.
    for (const c of Object.values(s.companies)) {
      c.blueprints ??= [];
      c.buildOrders ??= [];
    }
    v = 9;
  }
  if (v === 9) {
    // v10: services (chat/code/image) with own prices and markets "segment/service".
    for (const c of Object.values(s.companies) as (Company & { service?: { price: number } })[]) {
      const chat = c.service?.price ?? 1;
      c.prices ??= { chat };
      delete c.service;
      for (const e of c.priceLog) (e as { service?: string }).service ??= 'chat';
      const shares: Record<string, number> = {};
      for (const [k, v2] of Object.entries(c.shares))
        shares[k.includes('/') ? k : `${k}/chat`] = v2;
      c.shares = shares;
      c.lastHour.byService ??= {};
    }
    const demand: Record<string, number> = {};
    for (const [k, d] of Object.entries(s.market.demand))
      demand[k.includes('/') ? k : `${k}/chat`] = d;
    s.market.demand = demand;
    v = 10;
  }
  if (v === 10) {
    // v11: own models.
    for (const c of Object.values(s.companies)) c.ownModels ??= {};
    v = 11;
  }
  if (v === 11) {
    // v12: contracts.
    for (const c of Object.values(s.companies)) c.contracts ??= { offers: [], active: [] };
    v = 12;
  }
  if (v === 12) {
    // v13: victory conditions; old worlds are endless games.
    s.settings.victory ??= ['endless'];
    v = 13;
  }
  s.schemaVersion = v;
  return s;
}
