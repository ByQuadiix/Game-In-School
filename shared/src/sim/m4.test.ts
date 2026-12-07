import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/index.ts';
import type { GameConfig } from '../config/schemas.ts';
import { applyAction, type Action } from './actions.ts';
import { catalog } from './catalog.ts';
import { createWorld } from './create.ts';
import { debt, firmValue, loanHeadroom } from './finance.ts';
import { tick } from './tick.ts';
import type { WorldState } from './types.ts';

const base = loadConfig(resolve(import.meta.dirname, '../../../config')).config;

function world(difficulty = 'normal', cfg: GameConfig = base) {
  const s = createWorld(cfg, {
    seed: 9,
    difficulty,
    companies: [{ name: 'Spieler', controller: { kind: 'human', accountId: 1 } }],
  });
  const cid = Object.keys(s.companies)[0]!;
  return { s, cid, c: s.companies[cid]! };
}
const run = (s: WorldState, h: number, cfg: GameConfig = base) => {
  const alerts = [];
  for (let i = 0; i < h; i++) alerts.push(...tick(s, cfg).alerts);
  return alerts;
};
const act = (s: WorldState, cid: string, a: Action, cfg: GameConfig = base) =>
  applyAction(s, cid, a, cfg);

describe('company value and loans', () => {
  it('starts with value = money; the bank lends half of it at a reputation-based rate', () => {
    const { s, cid, c } = world();
    expect(c.firmValue).toBe(20000);
    expect(loanHeadroom(c, catalog(base))).toBe(10000);
    expect(act(s, cid, { type: 'takeLoan', amount: 12000 })).toMatchObject({
      code: 'loan_limit',
      params: { max: 10000 },
    });
    expect(act(s, cid, { type: 'takeLoan', amount: 8000 })).toEqual({ ok: true });
    expect(c.money).toBe(28000);
    expect(debt(c)).toBe(8000);
    // Reputation 30 -> rate 0.15 - 0.3 * 0.09 = 12.3 %
    expect(c.loans[0]!.ratePerYear).toBeCloseTo(0.123, 4);
    run(s, 24);
    expect(c.history.at(-1)!.interest).toBeCloseTo((8000 * 0.123) / 365, 6);
    expect(act(s, cid, { type: 'repayLoan', amount: 3000 })).toEqual({ ok: true });
    expect(debt(c)).toBe(5000);
    expect(act(s, cid, { type: 'repayLoan', amount: 99999 })).toEqual({ ok: true });
    expect(c.loans).toEqual([]);
    expect(act(s, cid, { type: 'repayLoan', amount: 1 })).toMatchObject({ code: 'no_debt' });
  });

  it('counts hardware at depreciated value', () => {
    const { s, cid, c } = world();
    act(s, cid, { type: 'buyComponent', componentId: 'gpu_vx16', quantity: 2 });
    run(s, 25);
    const v = firmValue(c, catalog(base));
    expect(v).toBeGreaterThan(c.money + 1700); // two GPUs worth ~1800 minus a little depreciation
    expect(v).toBeLessThan(c.money + 1800 + 1);
  });
});

describe('phases', () => {
  it('reaches phase 2 at the company value threshold and unlocks phase-2 hardware', () => {
    const cfg = structuredClone(base);
    cfg.hardware.components.find((x) => x.id === 'gpu_nb24')!.available_from_phase = 2;
    const { s, cid, c } = world('normal', cfg);
    expect(
      act(s, cid, { type: 'buyComponent', componentId: 'gpu_nb24', quantity: 1 }, cfg),
    ).toMatchObject({ code: 'not_available', params: { phase: 2 } });
    c.money = cfg.economy.phases.phase2_firm_value + 50_000;
    const alerts = run(s, 24, cfg);
    expect(c.phase).toBe(2);
    expect(alerts).toContainEqual({ companyId: cid, code: 'phase' });
    expect(
      act(s, cid, { type: 'buyComponent', componentId: 'gpu_nb24', quantity: 1 }, cfg),
    ).toEqual({ ok: true });
  });
});

describe('bankruptcy', () => {
  it('warns, then goes bankrupt after 30 negative days (normal)', () => {
    const { s, cid, c } = world('normal');
    c.money = -1000;
    const alerts = run(s, 24 * 31);
    expect(alerts.map((a) => a.code)).toEqual(['money_negative', 'bankruptcy_warning', 'bankrupt']);
    expect(c.status).toBe('bankrupt');
    expect(act(s, cid, { type: 'setPrice', price: 1 })).toMatchObject({ code: 'bankrupt' });
  });

  it('gets one rescue on "leicht"', () => {
    const { s, c } = world('leicht');
    c.money = -1000;
    c.reputation = 50;
    const alerts = run(s, 24 * 31);
    expect(alerts.map((a) => a.code)).toContain('bailout');
    expect(c.status).toBe('active');
    expect(c.money).toBeGreaterThan(14000);
    expect(c.reputation).toBeLessThan(50);
    c.money = -1000;
    run(s, 24 * 31);
    expect(c.status).toBe('bankrupt'); // only once
  });

  it('recovers the counter when money is positive again', () => {
    const { s, c } = world();
    c.money = -10;
    run(s, 24 * 5);
    expect(c.negativeDays).toBe(5);
    c.money = 5000;
    run(s, 24);
    expect(c.negativeDays).toBe(0);
  });
});

describe('staff', () => {
  it('can be hired from phase 2; researchers add FP, salaries are paid monthly', async () => {
    const { fpPerHour } = await import('./research.ts');
    const { repairShare, supportReputation } = await import('./staff.ts');
    const { s, cid, c } = world();
    const cat = catalog(base);
    expect(act(s, cid, { type: 'setStaff', role: 'researcher', count: 2 })).toMatchObject({
      code: 'not_available',
      params: { phase: 2 },
    });
    c.phase = 2;
    expect(act(s, cid, { type: 'setStaff', role: 'researcher', count: 2 })).toEqual({ ok: true });
    expect(fpPerHour(s, c, cat)).toBeCloseTo(0.5 + 4);
    const money = c.money;
    run(s, 24 * 30);
    // 2 x 6000 per 30-day month (plus rent).
    const salaries = c.history.slice(-30).reduce((a, d) => a + (d.salaries ?? 0), 0);
    expect(salaries).toBeCloseTo(12000, 0);
    expect(c.money).toBeLessThan(money - 12000);

    act(s, cid, { type: 'setStaff', role: 'technician', count: 2 });
    expect(repairShare(c, cat)).toBeCloseTo(0.5);
    act(s, cid, { type: 'setStaff', role: 'support', count: 9 });
    expect(supportReputation(c, cat)).toBe(10); // capped
    // Firing is always allowed.
    expect(act(s, cid, { type: 'setStaff', role: 'researcher', count: 0 })).toEqual({ ok: true });
    expect(c.log.some((l) => l.code === 'staff_fired')).toBe(true);
  });
});

describe('colocation', () => {
  const SET = [
    'chassis_2u',
    'gpu_vx8_used',
    'gpu_vx8_used',
    'cpu_k8',
    'ram_16',
    'ssd_2',
    'psu_750',
  ];

  it('needs phase 2, research B0 and the setup fee; racks cost monthly rent', async () => {
    const { siteSpec, siteRentPerMonth } = await import('./site.ts');
    const { s, cid, c } = world();
    const cat = catalog(base);
    c.money = 100_000;
    expect(act(s, cid, { type: 'openSite', siteType: 'colo_hafen' })).toMatchObject({
      code: 'not_available',
      params: { phase: 2 },
    });
    c.phase = 2;
    expect(act(s, cid, { type: 'openSite', siteType: 'colo_hafen' })).toMatchObject({
      code: 'research_locked',
    });
    c.research.completed.push('B0');
    expect(act(s, cid, { type: 'openSite', siteType: 'garage' })).toMatchObject({
      code: 'not_colocation',
    });
    expect(act(s, cid, { type: 'openSite', siteType: 'colo_hafen' })).toEqual({ ok: true });
    expect(c.money).toBe(100_000 - 6000);
    expect(act(s, cid, { type: 'openSite', siteType: 'colo_hafen' })).toMatchObject({
      code: 'site_open',
    });
    const colo = c.sites[1]!;
    expect(siteSpec(colo, cat).powerKw).toBe(0);
    for (let i = 0; i < 8; i++)
      expect(act(s, cid, { type: 'rentRack', siteId: colo.id })).toEqual({ ok: true });
    expect(act(s, cid, { type: 'rentRack', siteId: colo.id })).toMatchObject({ code: 'max_racks' });
    expect(colo.racks[0]!.heightUnits).toBe(42);
    expect(siteSpec(colo, cat).powerKw).toBe(40);
    expect(siteRentPerMonth(colo, cat)).toBe(8 * 450);
    expect(act(s, cid, { type: 'returnRack', siteId: colo.id, rackId: colo.racks[7]!.id })).toEqual(
      { ok: true },
    );
    expect(colo.racks).toHaveLength(7);
  });

  it('moves a server from the garage into a rented rack (24 h), runs it there, and closes the garage', () => {
    const { s, cid, c } = world();
    c.money = 100_000;
    c.phase = 2;
    c.research.completed.push('B0');
    for (const p of SET) act(s, cid, { type: 'buyComponent', componentId: p, quantity: 1 });
    run(s, 49);
    const garage = c.sites[0]!;
    const ch = c.inventory.find((i) => i.componentId === 'chassis_2u')!;
    act(s, cid, { type: 'assembleServer', chassisItemId: ch.id, rackId: garage.racks[0]!.id });
    const srv = garage.racks[0]!.servers[0]!;
    for (const item of [...c.inventory])
      act(s, cid, { type: 'installPart', serverId: srv.id, itemId: item.id });

    act(s, cid, { type: 'openSite', siteType: 'colo_kern' });
    const colo = c.sites[1]!;
    act(s, cid, { type: 'rentRack', siteId: colo.id });
    const rackId = colo.racks[0]!.id;
    expect(act(s, cid, { type: 'closeSite', siteId: garage.id })).toEqual({
      ok: false,
      code: 'site_not_empty',
    });
    expect(act(s, cid, { type: 'moveServer', serverId: srv.id, toRackId: rackId })).toEqual({
      ok: true,
    });
    expect(c.transit).toHaveLength(1);
    expect(act(s, cid, { type: 'closeSite', siteId: colo.id })).toMatchObject({
      code: 'site_not_empty',
    }); // incoming
    run(s, 23);
    expect(colo.racks[0]!.servers).toHaveLength(0);
    run(s, 2);
    expect(colo.racks[0]!.servers).toHaveLength(1);
    expect(act(s, cid, { type: 'setServerPower', serverId: srv.id, on: true })).toEqual({
      ok: true,
    });
    run(s, 2);
    expect(c.lastHour.capacityMtok).toBeGreaterThan(0);
    expect(colo.fuseBlown).toBe(false);

    // The empty garage can be closed now; its rent stops.
    expect(act(s, cid, { type: 'closeSite', siteId: garage.id })).toEqual({ ok: true });
    expect(c.sites).toHaveLength(1);
    expect(act(s, cid, { type: 'closeSite', siteId: colo.id })).toMatchObject({
      code: 'last_site',
    });
  });

  it('refuses to switch on beyond the rented power budget (no fuse)', () => {
    const cfg = structuredClone(base);
    cfg.sites.sites.find((x) => x.id === 'colo_hafen')!.colocation!.rack_power_kw = 0.5;
    const { s, cid, c } = world('normal', cfg);
    c.money = 100_000;
    c.phase = 2;
    c.research.completed.push('B0');
    act(s, cid, { type: 'openSite', siteType: 'colo_hafen' }, cfg);
    const colo = c.sites[1]!;
    act(s, cid, { type: 'rentRack', siteId: colo.id }, cfg);
    for (const p of SET) act(s, cid, { type: 'buyComponent', componentId: p, quantity: 1 }, cfg);
    run(s, 49, cfg);
    const ch = c.inventory.find((i) => i.componentId === 'chassis_2u')!;
    act(s, cid, { type: 'assembleServer', chassisItemId: ch.id, rackId: colo.racks[0]!.id }, cfg);
    const srv = colo.racks[0]!.servers[0]!;
    for (const item of [...c.inventory])
      act(s, cid, { type: 'installPart', serverId: srv.id, itemId: item.id }, cfg);
    expect(act(s, cid, { type: 'setServerPower', serverId: srv.id, on: true }, cfg)).toMatchObject({
      code: 'site_power_exceeded',
    });
  });
});

describe('blueprints', () => {
  // Without build events, so assembly times are exact (the events are tested below).
  const QUIET: GameConfig = {
    ...base,
    events: { ...base.events, events: base.events.events.filter((e) => e.scope !== 'build') },
  };
  const SET = [
    'chassis_2u',
    'gpu_vx8_used',
    'gpu_vx8_used',
    'cpu_k8',
    'ram_16',
    'ssd_2',
    'psu_750',
  ];

  function withServer() {
    const w = world();
    w.c.money = 100_000;
    w.c.phase = 2;
    for (const p of SET) act(w.s, w.cid, { type: 'buyComponent', componentId: p, quantity: 1 });
    run(w.s, 49, QUIET);
    const chassis = w.c.inventory.find((i) => i.componentId === 'chassis_2u')!;
    const rackId = w.c.sites[0]!.racks[0]!.id;
    act(w.s, w.cid, { type: 'assembleServer', chassisItemId: chassis.id, rackId });
    const server = w.c.sites[0]!.racks[0]!.servers[0]!;
    for (const it of [...w.c.inventory])
      act(w.s, w.cid, { type: 'installPart', serverId: server.id, itemId: it.id });
    return { ...w, server };
  }

  it('saves a complete build, orders it n times and technicians assemble and start it', () => {
    const { s, cid, c, server } = withServer();
    expect(act(s, cid, { type: 'saveBlueprint', serverId: server.id, name: 'Standard' })).toEqual({
      ok: true,
    });
    const bp = c.blueprints[0]!;
    expect(bp.parts).toHaveLength(6);
    const site = c.sites[0]!;
    const order = {
      type: 'orderBlueprint',
      blueprintId: bp.id,
      siteId: site.id,
      count: 2,
      autoStart: true,
    } as const;
    expect(act(s, cid, order)).toMatchObject({ code: 'no_technician' });
    act(s, cid, { type: 'setStaff', role: 'technician', count: 1 });
    const money = c.money;
    expect(act(s, cid, order)).toEqual({ ok: true });
    expect(c.money).toBeLessThan(money - 1000);
    expect(c.inventory).toHaveLength(0); // parts go into the order, not the stock
    // Parts arrive after 48 h; one technician needs 6 h per server.
    run(s, 48 + 6 + 1, QUIET);
    expect(site.racks[0]!.servers).toHaveLength(2);
    expect(c.buildOrders).toHaveLength(1);
    run(s, 6, QUIET);
    expect(site.racks.flatMap((r) => r.servers)).toHaveLength(3);
    expect(c.buildOrders).toHaveLength(0);
    expect(c.log.some((l) => l.code === 'build_done')).toBe(true);
    // Auto start: the garage takes 3 kW; at least the first built server runs.
    expect(site.racks[0]!.servers[1]!.on).toBe(true);
  });

  it('waits when the rack is full and returns the parts when cancelled', () => {
    const { s, cid, c, server } = withServer();
    act(s, cid, { type: 'saveBlueprint', serverId: server.id, name: 'Voll' });
    act(s, cid, { type: 'setStaff', role: 'technician', count: 4 });
    const site = c.sites[0]!;
    // Garage rack: 12 HE, one 2 HE server inside -> room for 5 more (used GPUs: 10 left).
    c.sites[0]!.racks[0]!.heightUnits = 10; // room for 4
    act(s, cid, {
      type: 'orderBlueprint',
      blueprintId: c.blueprints[0]!.id,
      siteId: site.id,
      count: 5,
      autoStart: false,
    });
    run(s, 60, QUIET);
    expect(site.racks[0]!.servers).toHaveLength(5);
    const o = c.buildOrders[0]!;
    expect(o.blocked).toBe(true);
    expect(o.remaining).toBe(1);
    expect(act(s, cid, { type: 'cancelBuildOrder', orderId: o.id })).toEqual({ ok: true });
    expect(c.buildOrders).toHaveLength(0);
    expect(c.inventory).toHaveLength(SET.length);
  });

  it('refuses incomplete servers and unknown blueprints', () => {
    const { s, cid, c } = withServer();
    const chassis = c.sites[0]!.racks[0]!.servers[0]!;
    for (const p of [...chassis.parts])
      act(s, cid, { type: 'removePart', serverId: chassis.id, itemId: p.id });
    expect(
      act(s, cid, { type: 'saveBlueprint', serverId: chassis.id, name: 'Leer' }),
    ).toMatchObject({
      code: 'server_incomplete',
    });
    expect(act(s, cid, { type: 'deleteBlueprint', blueprintId: 'x' })).toMatchObject({
      code: 'unknown_blueprint',
    });
  });
});

describe('build order events', () => {
  const SET = [
    'chassis_2u',
    'gpu_vx8_used',
    'gpu_vx8_used',
    'cpu_k8',
    'ram_16',
    'ssd_2',
    'psu_750',
  ];

  /** One technician, one blueprint ordered once; parts have arrived (tick 49). */
  async function ordered() {
    const { forceEvent } = await import('./events.ts');
    const { s, cid, c } = world();
    c.money = 100_000;
    c.phase = 2;
    c.staff.technician = 1;
    c.blueprints.push({
      id: 'bp1',
      name: 'Standard',
      chassis: SET[0]!,
      parts: SET.slice(1),
      modelId: null,
    });
    act(s, cid, {
      type: 'orderBlueprint',
      blueprintId: 'bp1',
      siteId: c.sites[0]!.id,
      count: 1,
      autoStart: false,
    });
    const quiet: GameConfig = { ...base, events: { ...base.events, events: [] } };
    run(s, 49, quiet);
    const force = (id: string) => forceEvent(s, c, catalog(base), id);
    return { s, cid, c, quiet, force, order: c.buildOrders[0]! };
  }
  const built = (c: { sites: { racks: { servers: unknown[] }[] }[] }) =>
    c.sites[0]!.racks.flatMap((r) => r.servers).length;

  it('warranty claim: the defective part is replaced for free after 72 h', async () => {
    const { s, cid, c, quiet, force, order } = await ordered();
    expect(force('warranty_claim')).toBe(true);
    const ev = c.events.active!;
    expect(ev.orderId).toBe(order.id);
    expect(ev.params.order).toBe('Standard');
    expect(ev.params.part).toBeTruthy();
    // Assembly waits while the event is open.
    run(s, 6, base);
    expect(built(c)).toBe(0);
    const money = c.money;
    expect(
      act(s, cid, { type: 'chooseEventOption', instanceId: ev.instanceId, optionId: 'warranty' }),
    ).toEqual({ ok: true });
    expect(c.money).toBe(money);
    expect(order.items).toHaveLength(SET.length - 1);
    run(s, 48, quiet);
    expect(built(c)).toBe(0); // replacement not there yet
    run(s, 24 + 7, quiet);
    expect(built(c)).toBe(1);
  });

  it('warranty claim: express costs 1.5x the market price and arrives in 6 h', async () => {
    const { s, cid, c, quiet, force, order } = await ordered();
    force('warranty_claim');
    const ev = c.events.active!;
    const part = order.items.find((i) => i.id === ev.itemId)!;
    const price = s.market.hardware[part.componentId]!.price;
    const money = c.money;
    act(s, cid, { type: 'chooseEventOption', instanceId: ev.instanceId, optionId: 'express' });
    expect(c.money).toBeCloseTo(money - price * 1.5, 1);
    run(s, 6 + 6 + 1, quiet);
    expect(built(c)).toBe(1);
  });

  it('technical problems: searching pauses assembly 12 h; the team option needs 3 technicians', async () => {
    const { s, cid, c, quiet, force } = await ordered();
    force('assembly_trouble');
    const ev = c.events.active!;
    expect(
      act(s, cid, { type: 'chooseEventOption', instanceId: ev.instanceId, optionId: 'team' }),
    ).toMatchObject({ code: 'option_locked' });
    act(s, cid, { type: 'chooseEventOption', instanceId: ev.instanceId, optionId: 'search' });
    // 1 of 6 h was already done in the delivery hour; 12 h pause, then 5 h more.
    run(s, 12 + 4, quiet);
    expect(built(c)).toBe(0);
    run(s, 2, quiet);
    expect(built(c)).toBe(1);
  });

  it('happen on their own while technicians assemble', () => {
    const { s, cid, c } = world();
    // Certain build events, to see that they are rolled for assembling orders at all.
    const sure: GameConfig = {
      ...base,
      events: {
        ...base.events,
        events: base.events.events
          .filter((e) => e.scope === 'build')
          .map((e) => ({ ...e, trigger: { ...e.trigger, chance_per_day: 1 } })),
      },
    };
    run(s, 24 * 3, sure); // grace days: no events at the start
    c.money = 1_000_000;
    c.phase = 2;
    c.staff.technician = 1;
    c.blueprints.push({
      id: 'bp1',
      name: 'Standard',
      chassis: SET[0]!,
      parts: SET.slice(1),
      modelId: null,
    });
    act(s, cid, {
      type: 'orderBlueprint',
      blueprintId: 'bp1',
      siteId: c.sites[0]!.id,
      count: 3,
      autoStart: false,
    });
    run(s, 24 * 4, sure);
    const started = c.log.filter((l) => l.code === 'event_started').map((l) => l.params!.eventId);
    expect(started.length).toBeGreaterThan(0);
    expect(
      started.every((e) =>
        ['warranty_claim', 'assembly_trouble', 'technician_sick'].includes(String(e)),
      ),
    ).toBe(true);
  });
});

describe('phase 2 fallback (playtest 2026-12-07)', () => {
  it('starts phase 2 at the latest on phase2_max_day, even without upgrades', () => {
    const { s, c } = world();
    run(s, (base.economy.phases.phase2_max_day - 1) * 24);
    expect(c.phase).toBe(1);
    run(s, 48);
    expect(c.phase).toBe(2);
  });
});
