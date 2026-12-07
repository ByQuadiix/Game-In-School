import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/index.ts';
import type { GameConfig } from '../config/schemas.ts';
import { applyAction, type Action } from './actions.ts';
import { catalog } from './catalog.ts';
import { createWorld } from './create.ts';
import { forceEvent } from './events.ts';
import { tick } from './tick.ts';
import type { WorldState } from './types.ts';

const base = loadConfig(resolve(import.meta.dirname, '../../../config')).config;
const cat = catalog(base);
const SET = ['chassis_2u', 'gpu_vx16', 'gpu_vx16', 'cpu_k8', 'ram_16', 'ssd_2', 'psu_1200'];

function world(phase = 2) {
  const s = createWorld(base, {
    seed: 21,
    difficulty: 'normal',
    companies: [{ name: 'Spieler', controller: { kind: 'human', accountId: 1 } }],
  });
  const cid = Object.keys(s.companies)[0]!;
  const c = s.companies[cid]!;
  c.phase = phase;
  c.money = 100_000;
  return { s, cid, c };
}
const run = (s: WorldState, h: number, cfg: GameConfig = base) => {
  for (let i = 0; i < h; i++) tick(s, cfg);
};
const act = (s: WorldState, cid: string, a: Action) => applyAction(s, cid, a, base);

function withServer(phase = 2) {
  const w = world(phase);
  for (const p of SET) act(w.s, w.cid, { type: 'buyComponent', componentId: p, quantity: 1 });
  run(w.s, 49);
  const rack = w.c.sites[0]!.racks[0]!;
  const ch = w.c.inventory.find((i) => i.componentId === 'chassis_2u')!;
  act(w.s, w.cid, { type: 'assembleServer', chassisItemId: ch.id, rackId: rack.id });
  const srv = rack.servers[0]!;
  for (const it of [...w.c.inventory])
    act(w.s, w.cid, { type: 'installPart', serverId: srv.id, itemId: it.id });
  act(w.s, w.cid, { type: 'setServerPower', serverId: srv.id, on: true });
  run(w.s, 2);
  return { ...w, srv };
}

describe('phase 3', () => {
  it('needs 2 Mio. company value and research R5', () => {
    const { s, c } = world(2);
    c.money = 3_000_000;
    run(s, 24);
    expect(c.phase).toBe(2); // value is there, R5 is missing
    c.research.completed.push('R5');
    run(s, 24);
    expect(c.phase).toBe(3);
    expect(c.log.some((l) => l.code === 'phase_reached' && l.params?.phase === 3)).toBe(true);
  });

  it('R7 only from phase 3, after R5', async () => {
    const { researchState } = await import('./research.ts');
    const { c } = world(2);
    const r7 = base.research.nodes.find((n) => n.id === 'R7')!;
    expect(researchState(c, r7)).toBe('phase');
    c.phase = 3;
    expect(researchState(c, r7)).toBe('locked');
    c.research.completed.push('R5');
    expect(researchState(c, r7)).toBe('available');
  });
});

describe('power outage (#6)', () => {
  it('waiting costs 6 h and reputation; the diesel option needs the upgrade (own site)', () => {
    const { s, cid, c } = withServer();
    expect(forceEvent(s, c, cat, 'power_outage')).toBe(true);
    const ev = c.events.active!;
    const pick = (optionId: string) =>
      act(s, cid, { type: 'chooseEventOption', instanceId: ev.instanceId, optionId });
    expect(pick('diesel')).toMatchObject({ code: 'option_locked' });
    expect(pick('geo')).toMatchObject({ code: 'option_locked' });
    const rep = c.reputation;
    expect(pick('wait')).toEqual({ ok: true });
    expect(c.reputation).toBe(rep - 2);
    expect(c.modifiers.some((m) => m.target === 'site_ce' && m.value === 0)).toBe(true);
    c.sites[0]!.upgrades.push('diesel');
    c.events.cooldowns = {};
    forceEvent(s, c, cat, 'power_outage');
    const m = c.money;
    expect(
      act(s, cid, {
        type: 'chooseEventOption',
        instanceId: c.events.active!.instanceId,
        optionId: 'diesel',
      }),
    ).toEqual({ ok: true });
    expect(m - c.money).toBe(400);
  });

  it('happens more often in regions with a weak grid (chance_mul = site.grid_risk)', () => {
    const count = (risk: number) => {
      const cfg: GameConfig = structuredClone(base);
      cfg.regions.regions[0]!.grid_risk = risk;
      cfg.events.events = cfg.events.events
        .filter((e) => e.id === 'power_outage')
        .map((e) => ({ ...e, trigger: { ...e.trigger, cooldown_days: 0, chance_per_day: 0.2 } }));
      const { s, c } = withServer();
      let n = 0;
      for (let d = 0; d < 120; d++) {
        run(s, 24, cfg);
        n = c.log.filter((l) => l.code === 'event_started').length;
      }
      return n;
    };
    expect(count(0)).toBe(0);
    expect(count(3)).toBeGreaterThan(count(0.5));
  });
});

describe('regions', () => {
  it('colocation providers of other regions need phase 3 and sit in their region', () => {
    const { s, cid, c } = world(2);
    c.research.completed.push('B0');
    expect(act(s, cid, { type: 'openSite', siteType: 'colo_polar' })).toMatchObject({
      code: 'not_available',
      params: { phase: 3 },
    });
    c.phase = 3;
    expect(act(s, cid, { type: 'openSite', siteType: 'colo_polar' })).toEqual({ ok: true });
    expect(c.sites.at(-1)!.regionId).toBe('nordland');
  });

  it('own sites feel the region: PUE and outside temperature; green power adds reputation', async () => {
    const { siteSpec, siteAmbientC, regionReputation } = await import('./site.ts');
    const { c } = withServer(3);
    const garage = c.sites[0]!;
    const pueHome = siteSpec(garage, cat).pue;
    garage.regionId = 'nordland'; // as if the room stood in Nordland
    expect(siteSpec(garage, cat).pue).toBeCloseTo(pueHome - 0.15, 6);
    expect(siteAmbientC(garage, cat)).toBeCloseTo(22 + (8 - 22) * 0.3, 6); // 30 % of the outside air
    expect(regionReputation(c, cat)).toBe(2);
  });
});

describe('own data centre', () => {
  it('is built on a plot in a region: phase 3, R5, cost = building + land; takes its days', async () => {
    const { buildCost, siteReady } = await import('./site.ts');
    const { s, cid, c } = world(2);
    c.money = 5_000_000;
    const build = { type: 'buildSite', siteType: 'dc_s', regionId: 'industrieregion' } as const;
    expect(act(s, cid, build)).toMatchObject({ code: 'not_available', params: { phase: 3 } });
    c.phase = 3;
    expect(act(s, cid, build)).toMatchObject({ code: 'research_locked' });
    c.research.completed.push('R5');
    const cost = buildCost(cat, 'dc_s', 'industrieregion');
    expect(cost).toBe(350_000 + 250_000);
    const money = c.money;
    expect(act(s, cid, build)).toEqual({ ok: true });
    expect(money - c.money).toBe(cost);
    const dc = c.sites.at(-1)!;
    expect(dc.regionId).toBe('industrieregion');
    expect(dc.racks).toHaveLength(10);
    expect(dc.racks[0]!.heightUnits).toBe(42);
    expect(siteReady(dc, s.tick)).toBe(false);
    // Nothing can be installed while it is being built; no running costs yet.
    c.inventory.push({ id: 'ch1', componentId: 'chassis_2u', ageTicks: 0 });
    expect(
      act(s, cid, { type: 'assembleServer', chassisItemId: 'ch1', rackId: dc.racks[0]!.id }),
    ).toMatchObject({ code: 'site_not_ready' });
    run(s, 24);
    expect(c.history.at(-1)!.rent).toBeLessThan(10); // only the garage
    run(s, 20 * 24);
    expect(siteReady(dc, s.tick)).toBe(true);
    expect(c.log.some((l) => l.code === 'site_built')).toBe(true);
    expect(
      act(s, cid, { type: 'assembleServer', chassisItemId: 'ch1', rackId: dc.racks[0]!.id }),
    ).toEqual({ ok: true });
  });

  it('grows by rack rows; can be sold for half of what it cost', () => {
    const { s, cid, c } = world(3);
    c.money = 5_000_000;
    c.research.completed.push('R5');
    act(s, cid, { type: 'buildSite', siteType: 'dc_s', regionId: 'nordland' });
    const dc = c.sites.at(-1)!;
    run(s, 20 * 24 + 1);
    expect(act(s, cid, { type: 'buyUpgrade', siteId: dc.id, upgradeId: 'row_3' })).toMatchObject({
      code: 'upgrade_locked',
    });
    act(s, cid, { type: 'buyUpgrade', siteId: dc.id, upgradeId: 'row_2' });
    run(s, 73);
    expect(dc.racks).toHaveLength(20);
    expect(dc.racks[10]!.tile).toEqual([2, 5]); // second row
    const before = c.money;
    expect(act(s, cid, { type: 'closeSite', siteId: dc.id })).toEqual({ ok: true });
    expect(c.money - before).toBe(Math.round(dc.invested! * 0.5));
  });
});

describe('latency (customers in regions)', () => {
  it('is 1 for the start region, better near many customers, worse far away', async () => {
    const { latencyFactor } = await import('./services.ts');
    const { s, c } = withServer(3);
    expect(latencyFactor(c, cat, 'chat', s.tick)).toBeCloseTo(1, 9);
    expect(latencyFactor(c, cat, 'code', s.tick)).toBe(1); // no server for code
    c.sites[0]!.regionId = 'nordland';
    const far = latencyFactor(c, cat, 'chat', s.tick);
    expect(far).toBeLessThan(0.92); // remote: ~10 % less attractive
    expect(far).toBeGreaterThan(0.8);
    // A second site in the Hafenmetropole (25 % of the customers) helps.
    c.sites[0]!.regionId = 'heimatland';
    const garage = c.sites[0]!;
    c.sites.push({ ...structuredClone(garage), id: 'site_x', regionId: 'hafenmetropole' });
    expect(latencyFactor(c, cat, 'chat', s.tick)).toBeGreaterThan(1);
  });
});

describe('hardware market (M5)', () => {
  it('an empty dealer stock drives the price up; a full one brings it back', () => {
    const { s, cid, c } = world(3);
    c.money = 1_000_000;
    const base0 = base.hardware.components.find((x) => x.id === 'gpu_nb48')!;
    act(s, cid, { type: 'buyComponent', componentId: 'gpu_nb48', quantity: base0.stock });
    expect(s.market.hardware.gpu_nb48!.stock).toBe(0);
    // Keep it empty for two weeks (buy what is restocked every day).
    for (let d = 0; d < 14; d++) {
      run(s, 24);
      const st = s.market.hardware.gpu_nb48!.stock;
      if (st) act(s, cid, { type: 'buyComponent', componentId: 'gpu_nb48', quantity: st });
    }
    expect(s.market.hardware.gpu_nb48!.price).toBeGreaterThan(base0.price * 1.2);
  });

  it('#12 GPU shortage: three times the delivery time for everybody, unless you pay', () => {
    const { s, cid, c } = world(3);
    expect(forceEvent(s, c, cat, 'gpu_shortage')).toBe(true);
    act(s, cid, {
      type: 'chooseEventOption',
      instanceId: c.events.active!.instanceId,
      optionId: 'wait',
    });
    act(s, cid, { type: 'buyComponent', componentId: 'cpu_k8', quantity: 1 });
    const lead = base.hardware.components.find((x) => x.id === 'cpu_k8')!.lead_time_hours;
    expect(c.deliveries.at(-1)!.arrivesAt - s.tick).toBe(lead * 3);
    run(s, 31 * 24);
    act(s, cid, { type: 'buyComponent', componentId: 'cpu_k8', quantity: 1 });
    expect(c.deliveries.at(-1)!.arrivesAt - s.tick).toBe(lead);
  });

  it('#13 power price spike: the spot price makes power 2.5x as expensive in that site', () => {
    const { s, cid, c } = withServer(2);
    run(s, 24 - (s.tick % 24));
    run(s, 24);
    const before = c.history.at(-1)!.powerCost;
    forceEvent(s, c, cat, 'power_price_spike');
    act(s, cid, {
      type: 'chooseEventOption',
      instanceId: c.events.active!.instanceId,
      optionId: 'spot',
    });
    expect(
      act(s, cid, { type: 'chooseEventOption', instanceId: 'x', optionId: 'shift' }),
    ).toMatchObject({ code: 'no_event' });
    run(s, 24);
    expect(c.history.at(-1)!.powerCost / before).toBeGreaterThan(2.2);
  });
});

describe('big models and Enterprise (M5)', () => {
  it('Monolith-70B needs phase 3 and 80 GB; Prisma-34B serves chat and images', async () => {
    const { modelQualityFor, modelAvailable, serverService } = await import('./services.ts');
    const { c, s } = world(2);
    const mono = cat.model('monolith_70b')!;
    expect(modelAvailable(mono, c, s.tick, cat)).toBe(false);
    c.phase = 3;
    expect(modelAvailable(mono, c, s.tick, cat)).toBe(true);
    const prisma = cat.model('prisma_34b')!;
    expect(modelQualityFor(cat, prisma, 'chat')).toBe(56);
    expect(modelQualityFor(cat, prisma, 'image')).toBe(56);
    expect(modelQualityFor(cat, prisma, 'code')).toBe(0);
    const srv = {
      id: 'x',
      name: 'x',
      chassis: { id: 'a', componentId: 'chassis_8gpu', ageTicks: 0 },
      parts: [],
      on: true,
      status: 'running' as const,
      modelId: 'prisma_34b',
      downUntil: 0,
    };
    expect(serverService(srv, cat)).toBe('chat');
  });

  it('Enterprise customers only buy from companies with research B2', () => {
    const { s, c } = withServer(3);
    // Quality is too low for Enterprise anyway (Kiwi 42 < 55): lift it to test the gate.
    c.modifiers.push({
      source: 't',
      target: 'quality',
      op: 'add',
      value: 20,
      until: null,
      siteId: null,
    });
    run(s, 48);
    expect(c.shares['enterprise/chat'] ?? 0).toBe(0);
    c.research.completed.push('B2');
    run(s, 48);
    expect(c.shares['enterprise/chat']).toBeGreaterThan(0);
  });
});

describe('phase-3 events (#7, #14, #17)', () => {
  const pick = (s: WorldState, cid: string, optionId: string) =>
    act(s, cid, {
      type: 'chooseEventOption',
      instanceId: s.companies[cid]!.events.active!.instanceId,
      optionId,
    });

  it('#7 cooling failure: letting it run heats the room by 12 °C for a day', () => {
    const { s, cid, c } = withServer(3);
    expect(forceEvent(s, c, cat, 'cooling_failure')).toBe(true);
    expect(pick(s, cid, 'keep')).toEqual({ ok: true });
    const m = c.modifiers.find((x) => x.target === 'site_heat_c')!;
    expect(m.value).toBe(12);
    expect(m.siteId).toBe(c.sites[0]!.id);
  });

  it('#14 heat wave: throttling costs 30 % for a week', () => {
    const { s, cid, c } = withServer(3);
    forceEvent(s, c, cat, 'heat_wave');
    pick(s, cid, 'throttle');
    const m = c.modifiers.find((x) => x.target === 'site_ce' && x.value === 0.7)!;
    expect(m.until! - s.tick).toBe(168);
  });

  it('#17 data residency: servers in the home region protect, otherwise customers are lost', () => {
    const { s, cid, c } = withServer(3);
    forceEvent(s, c, cat, 'data_residency');
    expect(pick(s, cid, 'local')).toEqual({ ok: true }); // the garage is in Heimatland
    c.sites[0]!.regionId = 'nordland';
    c.events.cooldowns = {};
    forceEvent(s, c, cat, 'data_residency');
    expect(pick(s, cid, 'local')).toMatchObject({ code: 'option_locked' });
    pick(s, cid, 'give_up');
    expect(c.modifiers.some((x) => x.target === 'attractiveness' && x.value === 0.7)).toBe(true);
  });
});
