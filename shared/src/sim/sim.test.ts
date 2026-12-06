import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/index.ts';
import type { GameConfig } from '../config/schemas.ts';
import { applyAction, type Action } from './actions.ts';
import { catalog } from './catalog.ts';
import { createWorld } from './create.ts';
import { migrateState } from './migrate.ts';
import { rngNext, seedRng } from './rng.ts';
import { serverStats } from './server.ts';
import { tick } from './tick.ts';
import { SCHEMA_VERSION, type WorldState } from './types.ts';

const config = loadConfig(resolve(import.meta.dirname, '../../../config')).config;

function world(cfg: GameConfig = config, seed = 42): { s: WorldState; cid: string } {
  const s = createWorld(cfg, {
    seed,
    difficulty: 'normal',
    companies: [{ name: 'Testfirma', controller: { kind: 'human', accountId: 1 } }],
  });
  return { s, cid: Object.keys(s.companies)[0]! };
}

function run(s: WorldState, hours: number, cfg: GameConfig = config) {
  for (let i = 0; i < hours; i++) tick(s, cfg);
}

function act(s: WorldState, cid: string, a: Action, cfg: GameConfig = config) {
  return applyAction(s, cid, a, cfg);
}

/** Buys the parts for a server with 2 used GPUs, waits for delivery, builds and starts it. */
function buildServer(s: WorldState, cid: string, cfg: GameConfig = config): string {
  const c = s.companies[cid]!;
  const parts = [
    'chassis_2u',
    'gpu_vx8_used',
    'gpu_vx8_used',
    'cpu_k8',
    'ram_16',
    'ssd_2',
    'psu_750',
  ];
  const before = new Set(c.inventory.map((i) => i.id));
  for (const p of parts)
    expect(act(s, cid, { type: 'buyComponent', componentId: p, quantity: 1 }, cfg)).toEqual({
      ok: true,
    });
  run(s, 49, cfg); // longest lead time is 48 h; tick 48 delivers
  const fresh = c.inventory.filter((i) => !before.has(i.id));
  const chassis = fresh.find((i) => i.componentId === 'chassis_2u')!;
  const rackId = c.sites[0]!.racks[0]!.id;
  expect(act(s, cid, { type: 'assembleServer', chassisItemId: chassis.id, rackId }, cfg)).toEqual({
    ok: true,
  });
  const server = c.sites[0]!.racks[0]!.servers.at(-1)!;
  for (const item of fresh.filter((i) => i !== chassis)) {
    expect(act(s, cid, { type: 'installPart', serverId: server.id, itemId: item.id }, cfg)).toEqual(
      { ok: true },
    );
  }
  expect(act(s, cid, { type: 'setServerPower', serverId: server.id, on: true }, cfg)).toEqual({
    ok: true,
  });
  return server.id;
}

describe('rng', () => {
  it('is deterministic per seed and stays in [0, 1)', () => {
    const a = seedRng(7);
    const b = seedRng(7);
    const xs = Array.from({ length: 1000 }, () => rngNext(a));
    expect(xs).toEqual(Array.from({ length: 1000 }, () => rngNext(b)));
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...xs)).toBeLessThan(1);
    expect(rngNext(seedRng(8))).not.toBe(rngNext(seedRng(7)));
  });
});

describe('createWorld', () => {
  it('starts with the difficulty money, a garage with one rack and nothing running', () => {
    const { s, cid } = world();
    const c = s.companies[cid]!;
    expect(c.money).toBe(20000);
    expect(c.sites[0]!.type).toBe('garage');
    expect(c.sites[0]!.racks[0]!.heightUnits).toBe(12);
    expect(s.market.hardware.gpu_vx16!.price).toBe(900);
  });
});

describe('building and running a server', () => {
  it('serves customers, earns money and pays for power and rent', () => {
    const { s, cid } = world();
    const c = s.companies[cid]!;
    const serverId = buildServer(s, cid);
    const server = c.sites[0]!.racks[0]!.servers[0]!;
    expect(server.modelId).toBe('kiwi_8b'); // auto-assigned on power-on
    const stats = serverStats(server, catalog(config));
    expect(stats.problems).toEqual([]);
    expect(stats.ce).toBe(40);

    run(s, 24 * 7);
    expect(c.lastHour.capacityMtok).toBeCloseTo(40 / 18, 5);
    expect(c.history.length).toBeGreaterThan(7);
    // Daily books balance: money(day) = money(day before) + revenue - power - rent - purchases.
    for (let i = c.history.length - 6; i < c.history.length; i++) {
      const d = c.history[i]!;
      const prev = c.history[i - 1]!;
      expect(d.money).toBeCloseTo(prev.money + d.revenue - d.powerCost - d.rent - d.purchases, 6);
    }
    const week = c.history.slice(-7);
    const revenue = week.reduce((a, d) => a + d.revenue, 0);
    const costs = week.reduce((a, d) => a + d.powerCost + d.rent, 0);
    expect(revenue).toBeGreaterThan(costs);
    expect(serverId).toBe(server.id);
  });

  it('moves market share at most 5 % per day', () => {
    const { s, cid } = world();
    const c = s.companies[cid]!;
    buildServer(s, cid);
    let prev = c.shares['hobby/chat']!;
    for (let d = 0; d < 5; d++) {
      run(s, 24);
      expect(c.shares['hobby/chat']! - prev).toBeLessThanOrEqual(0.05 + 1e-9);
      prev = c.shares['hobby/chat']!;
    }
    expect(prev).toBeGreaterThan(0);
  });

  it('rejects invalid actions with error codes', () => {
    const { s, cid } = world();
    const c = s.companies[cid]!;
    expect(act(s, cid, { type: 'buyComponent', componentId: 'nope', quantity: 1 })).toMatchObject({
      code: 'unknown_component',
    });
    expect(
      act(s, cid, { type: 'buyComponent', componentId: 'gpu_nb24', quantity: 20 }),
    ).toMatchObject({ code: 'out_of_stock' });
    c.money = 100;
    expect(
      act(s, cid, { type: 'buyComponent', componentId: 'gpu_vx16', quantity: 1 }),
    ).toMatchObject({ code: 'not_enough_money' });
    c.money = 20000;

    // Incomplete server cannot start.
    act(s, cid, { type: 'buyComponent', componentId: 'chassis_4u', quantity: 4 });
    run(s, 49);
    const rackId = c.sites[0]!.racks[0]!.id;
    const [a, b, d, e] = c.inventory;
    for (const x of [a, b, d]) {
      expect(act(s, cid, { type: 'assembleServer', chassisItemId: x!.id, rackId })).toEqual({
        ok: true,
      });
    }
    // 3 x 4 HE fill the 12 HE rack.
    expect(act(s, cid, { type: 'assembleServer', chassisItemId: e!.id, rackId })).toMatchObject({
      code: 'rack_full',
      params: { free: 0 },
    });
    const srv = c.sites[0]!.racks[0]!.servers[0]!;
    expect(act(s, cid, { type: 'setServerPower', serverId: srv.id, on: true })).toMatchObject({
      code: 'server_incomplete',
      params: { problem: 'no_gpu' },
    });
  });

  it('blows the fuse when the full load exceeds the connection (incl. PUE)', () => {
    const { s, cid } = world();
    buildServer(s, cid);
    buildServer(s, cid);
    // 3rd server: 3 x ~0.78 kW x PUE 1.3 > 3 kW connection. It may be switched on ...
    const c = s.companies[cid]!;
    const site = c.sites[0]!;
    const parts = [
      'chassis_2u',
      'gpu_vx8_used',
      'gpu_vx8_used',
      'cpu_k8',
      'ram_16',
      'ssd_2',
      'psu_750',
    ];
    const before = new Set(c.inventory.map((i) => i.id));
    for (const p of parts) act(s, cid, { type: 'buyComponent', componentId: p, quantity: 1 });
    run(s, 49);
    const fresh = c.inventory.filter((i) => !before.has(i.id));
    const chassis = fresh.find((i) => i.componentId === 'chassis_2u')!;
    act(s, cid, { type: 'assembleServer', chassisItemId: chassis.id, rackId: site.racks[0]!.id });
    const srv = site.racks[0]!.servers.at(-1)!;
    for (const i of fresh.filter((x) => x !== chassis))
      act(s, cid, { type: 'installPart', serverId: srv.id, itemId: i.id });
    expect(act(s, cid, { type: 'setServerPower', serverId: srv.id, on: true })).toEqual({
      ok: true,
    });

    // ... runs for one hour, then the fuse blows and the room goes dark.
    const result = tick(s, config);
    expect(result.alerts).toEqual([{ companyId: cid, code: 'fuse_blown' }]);
    expect(c.lastHour.servedMtok).toBeGreaterThan(0);
    expect(site.fuseBlown).toBe(true);
    expect(site.racks[0]!.servers.every((x) => !x.on)).toBe(true);
    expect(c.log.at(-1)).toMatchObject({ code: 'fuse_blown', params: { capacityKw: 3, cost: 45 } });

    // Nothing starts until the fuse is replaced (45 EUR).
    const first = site.racks[0]!.servers[0]!;
    expect(act(s, cid, { type: 'setServerPower', serverId: first.id, on: true })).toMatchObject({
      code: 'fuse_blown',
    });
    const money = c.money;
    expect(act(s, cid, { type: 'replaceFuse', siteId: site.id })).toEqual({ ok: true });
    expect(c.money).toBe(money - 45);
    expect(act(s, cid, { type: 'replaceFuse', siteId: site.id })).toMatchObject({
      code: 'fuse_ok',
    });

    // Two servers fit: no new alert.
    act(s, cid, { type: 'setServerPower', serverId: first.id, on: true });
    act(s, cid, { type: 'setServerPower', serverId: site.racks[0]!.servers[1]!.id, on: true });
    expect(tick(s, config).alerts).toEqual([]);
    expect(site.loadKw).toBeLessThanOrEqual(3);
  });

  it('migrates v1 states (no fuse yet)', () => {
    const { s } = world();
    const old = structuredClone(s) as unknown as {
      schemaVersion: number;
      companies: Record<string, { sites: Record<string, unknown>[] }>;
    };
    old.schemaVersion = 1;
    for (const c of Object.values(old.companies)) for (const site of c.sites) delete site.fuseBlown;
    const migrated = migrateState(old);
    expect(migrated.schemaVersion).toBe(SCHEMA_VERSION);
    expect(Object.values(migrated.companies)[0]!.research.completed).toEqual([]);
    expect(Object.values(migrated.companies)[0]!.sites[0]!.fuseBlown).toBe(false);
  });

  it('heats the room above the cooling capacity and shuts servers down', () => {
    const hot: GameConfig = structuredClone(config);
    hot.sites.sites[0]!.cooling_capacity_kw = 0.2;
    hot.sites.sites[0]!.thermal.overload_c_per_kw = 60;
    const { s, cid } = world(hot);
    buildServer(s, cid, hot);
    run(s, 72, hot);
    const c = s.companies[cid]!;
    expect(c.log.some((l) => l.code === 'server_throttled')).toBe(true);
    expect(c.log.some((l) => l.code === 'site_overheated')).toBe(true);
    expect(c.sites[0]!.racks[0]!.servers[0]!.status).toBe('overheated');
  });
});

describe('determinism', () => {
  it('gives identical states for identical seeds and actions', () => {
    const play = () => {
      const { s, cid } = world(config, 1234);
      buildServer(s, cid);
      act(s, cid, { type: 'setPrice', price: 0.75 });
      run(s, 24 * 30);
      return JSON.stringify(s);
    };
    expect(play()).toBe(play());
  });

  it('gives different market prices for different seeds', () => {
    const a = world(config, 1).s;
    const b = world(config, 2).s;
    run(a, 24 * 10);
    run(b, 24 * 10);
    expect(JSON.stringify(a.market.hardware)).not.toBe(JSON.stringify(b.market.hardware));
  });
});
