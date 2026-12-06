import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/index.ts';
import type { GameConfig } from '../config/schemas.ts';
import { applyAction, type Action } from './actions.ts';
import { createWorld } from './create.ts';
import { siteSpec } from './site.ts';
import { catalog } from './catalog.ts';
import { serviceQualities } from './services.ts';
import { tick } from './tick.ts';
import type { WorldState } from './types.ts';

const base = loadConfig(resolve(import.meta.dirname, '../../../config')).config;
const SET = ['chassis_2u', 'gpu_vx8_used', 'gpu_vx8_used', 'cpu_k8', 'ram_16', 'ssd_2', 'psu_750'];

function setup(
  cfg: GameConfig = base,
  opts: { servers?: number; bot?: boolean; difficulty?: string } = {},
) {
  const s = createWorld(cfg, {
    seed: 11,
    difficulty: opts.difficulty ?? 'normal',
    companies: [
      { name: 'Spieler', controller: { kind: 'human', accountId: 1 } },
      ...(opts.bot
        ? [{ name: 'BilligByte', controller: { kind: 'bot' as const, personality: 'billigbyte' } }]
        : []),
    ],
  });
  const ids = Object.keys(s.companies);
  for (const cid of ids) {
    const c = s.companies[cid]!;
    c.money = 100_000;
    const n = opts.servers ?? 1;
    for (const p of SET)
      applyAction(s, cid, { type: 'buyComponent', componentId: p, quantity: n }, cfg);
  }
  run(s, 49, cfg);
  for (const cid of ids) {
    const c = s.companies[cid]!;
    const rack = c.sites[0]!.racks[0]!;
    for (const ch of c.inventory.filter((i) => i.componentId === 'chassis_2u')) {
      applyAction(s, cid, { type: 'assembleServer', chassisItemId: ch.id, rackId: rack.id }, cfg);
    }
    for (const srv of rack.servers) {
      for (const t of SET.slice(1)) {
        const item = c.inventory.find((i) => i.componentId === t);
        if (item)
          applyAction(s, cid, { type: 'installPart', serverId: srv.id, itemId: item.id }, cfg);
      }
      applyAction(s, cid, { type: 'setServerPower', serverId: srv.id, on: true }, cfg);
    }
  }
  return { s, cid: ids[0]!, botId: ids[1] };
}

function run(s: WorldState, hours: number, cfg: GameConfig = base) {
  const alerts = [];
  for (let i = 0; i < hours; i++) alerts.push(...tick(s, cfg).alerts);
  return alerts;
}
const act = (s: WorldState, cid: string, a: Action, cfg: GameConfig = base) =>
  applyAction(s, cid, a, cfg);

/** Config where only one event can happen, always (chance 1/day -> 1/24 per hour). */
function onlyEvent(id: string, patch?: (cfg: GameConfig) => void): GameConfig {
  const cfg = structuredClone(base);
  cfg.events.events = cfg.events.events
    .filter((e) => e.id === id)
    .map((e) => ({ ...e, trigger: { ...e.trigger, chance_per_day: 1 } }));
  cfg.events.grace_days = 0;
  patch?.(cfg);
  return cfg;
}

describe('events', () => {
  it('fires the breaker event near the power limit; the electrician adds 1 kW', () => {
    const cfg = onlyEvent('breaker_trip', (c) => {
      c.sites.sites[0]!.power_capacity_kw = 2.2; // 2 servers ~2.04 kW -> load ratio > 0.85
    });
    const { s, cid } = setup(cfg, { servers: 2 });
    const c = s.companies[cid]!;
    let alerts: { code: string }[] = [];
    for (let i = 0; i < 24 * 10 && !c.events.active; i++) alerts = run(s, 1, cfg);
    expect(c.events.active).toMatchObject({ eventId: 'breaker_trip', params: { site: 'Garage' } });
    expect(alerts).toContainEqual({ companyId: cid, code: 'event' });

    // The UPS option is locked without a UPS.
    const inst = c.events.active!.instanceId;
    expect(
      act(s, cid, { type: 'chooseEventOption', instanceId: inst, optionId: 'ups' }, cfg),
    ).toMatchObject({ code: 'option_locked' });
    const money = c.money;
    expect(
      act(s, cid, { type: 'chooseEventOption', instanceId: inst, optionId: 'electrician' }, cfg),
    ).toEqual({ ok: true });
    expect(c.money).toBe(money - 300);
    expect(siteSpec(c.sites[0]!, catalog(cfg)).powerKw).toBeCloseTo(3.2);
    run(s, 1, cfg);
    expect(c.lastHour.capacityMtok).toBe(0); // 2 h downtime
    run(s, 2, cfg);
    expect(c.lastHour.capacityMtok).toBeGreaterThan(0);
    expect(c.events.cooldowns.breaker_trip).toBeGreaterThan(s.tick);
  });

  it('takes the default option when the timer runs out', () => {
    const cfg = onlyEvent('influencer');
    const { s, cid } = setup(cfg);
    const c = s.companies[cid]!;
    c.reputation = 60;
    for (let i = 0; i < 24 * 10 && !c.events.active; i++) run(s, 1, cfg);
    expect(c.events.active?.eventId).toBe('influencer');
    run(s, 13, cfg);
    expect(c.events.active).toBeNull();
    expect(
      c.log.some(
        (l) =>
          l.code === 'event_resolved' && l.params?.optionId === 'normal' && l.params?.auto === 1,
      ),
    ).toBe(true);
    expect(c.modifiers.map((m) => m.target)).toEqual(
      expect.arrayContaining(['attractiveness', 'share_shift']),
    );
    run(s, 80, cfg);
    expect(c.modifiers.filter((m) => m.source === 'event:influencer')).toEqual([]); // expired after 72 h
  });

  it('breaks one server on a fan failure', () => {
    const cfg = onlyEvent('fan_failure');
    const { s, cid } = setup(cfg, { servers: 2 });
    const c = s.companies[cid]!;
    for (let i = 0; i < 24 * 10 && !c.events.active; i++) run(s, 1, cfg);
    const ev = c.events.active!;
    expect(ev.serverId).toBeTruthy();
    act(
      s,
      cid,
      { type: 'chooseEventOption', instanceId: ev.instanceId, optionId: 'shutdown' },
      cfg,
    );
    run(s, 1, cfg);
    const servers = c.sites[0]!.racks[0]!.servers;
    expect(servers.find((x) => x.id === ev.serverId)!.status).toBe('down');
    expect(servers.filter((x) => x.status !== 'down').length).toBe(1);
    run(s, 25, cfg);
    expect(servers.every((x) => x.status !== 'down')).toBe(true);
  });

  it('respects the grace period and lets bots answer at once', () => {
    const cfg = onlyEvent('influencer', (c) => {
      c.events.grace_days = 30;
    });
    const { s, cid, botId } = setup(cfg, { bot: true });
    s.companies[cid]!.reputation = 60;
    s.companies[botId!]!.reputation = 60;
    run(s, 24 * 20, cfg);
    expect(s.companies[cid]!.events.active).toBeNull();
    run(s, 24 * 15, cfg);
    const bot = s.companies[botId!]!;
    expect(bot.log.some((l) => l.code === 'event_resolved')).toBe(true);
    expect(bot.events.active).toBeNull();
  });
});

describe('research', () => {
  it('researches E1 in about 80 hours and gets 15 % more capacity', () => {
    const { s, cid } = setup();
    const c = s.companies[cid]!;
    run(s, 2);
    const before = c.lastHour.capacityMtok;
    // E2 needs E1 first (done or planned).
    expect(act(s, cid, { type: 'startResearch', nodeId: 'E2' })).toMatchObject({
      code: 'research_locked',
    });
    expect(act(s, cid, { type: 'startResearch', nodeId: 'E1' })).toEqual({ ok: true });
    expect(act(s, cid, { type: 'startResearch', nodeId: 'E2' })).toEqual({ ok: true }); // queued
    expect(c.research.active?.nodeId).toBe('E1');
    expect(c.research.queue).toEqual(['E2']);
    run(s, 79);
    expect(c.research.completed).toEqual([]);
    run(s, 2);
    expect(c.research.completed).toContain('E1');
    expect(c.research.active?.nodeId).toBe('E2'); // queue continues
    expect(c.lastHour.capacityMtok).toBeCloseTo(before * 1.15, 5);
  });

  it('rejects unknown or impossible research', () => {
    const { s, cid } = setup();
    expect(act(s, cid, { type: 'startResearch', nodeId: 'X9' })).toMatchObject({
      code: 'unknown_research',
    });
    expect(act(s, cid, { type: 'startResearch', nodeId: 'M1' })).toMatchObject({
      code: 'not_enough_data',
      params: { need: 1000 },
    });
  });

  it('trains M1 with data points and reserved compute; quality +6', () => {
    const { s, cid } = setup(base, { servers: 2 });
    const c = s.companies[cid]!;
    c.dataPoints = 1200;
    expect(act(s, cid, { type: 'startResearch', nodeId: 'M1' })).toEqual({ ok: true });
    expect(c.dataPoints).toBeCloseTo(200);
    act(s, cid, { type: 'setTrainingReserve', ratio: 0.5 });
    run(s, 2);
    const full = (40 * 2) / 18;
    expect(c.lastHour.capacityMtok).toBeCloseTo(full / 2, 5);
    expect(c.lastHour.trainingCe).toBeCloseTo(40, 5);
    run(s, 24 * 5);
    expect(c.research.completed).toContain('M1');
    expect(serviceQualities(c, catalog(base), s.tick).chat).toBe(48);
    run(s, 1);
    expect(c.lastHour.capacityMtok).toBeCloseTo(full, 5); // reserve only applies while training
  });
});

describe('garage upgrades', () => {
  it('needs the 5 kW connection before 8 kW, takes install time, and adds capacity', () => {
    const { s, cid } = setup();
    const c = s.companies[cid]!;
    const site = c.sites[0]!;
    expect(
      act(s, cid, { type: 'buyUpgrade', siteId: site.id, upgradeId: 'power_8kw' }),
    ).toMatchObject({ code: 'upgrade_locked' });
    expect(act(s, cid, { type: 'buyUpgrade', siteId: site.id, upgradeId: 'ups' })).toMatchObject({
      code: 'upgrade_locked',
    });
    expect(act(s, cid, { type: 'buyUpgrade', siteId: site.id, upgradeId: 'power_5kw' })).toEqual({
      ok: true,
    });
    expect(
      act(s, cid, { type: 'buyUpgrade', siteId: site.id, upgradeId: 'power_5kw' }),
    ).toMatchObject({ code: 'upgrade_owned' });
    run(s, 23);
    expect(siteSpec(site, catalog(base)).powerKw).toBe(3);
    run(s, 2);
    expect(siteSpec(site, catalog(base)).powerKw).toBe(5);
    expect(c.log.some((l) => l.code === 'upgrade_done')).toBe(true);
  });

  it('adds a second rack and changes cooling/PUE with the AC', () => {
    const { s, cid } = setup();
    const site = s.companies[cid]!.sites[0]!;
    act(s, cid, { type: 'buyUpgrade', siteId: site.id, upgradeId: 'rack_2' });
    act(s, cid, { type: 'buyUpgrade', siteId: site.id, upgradeId: 'ac' });
    run(s, 25);
    expect(site.racks).toHaveLength(2);
    expect(site.racks[1]!.tile).toEqual([3, 1]);
    expect(siteSpec(site, catalog(base))).toMatchObject({ coolingKw: 5, pue: 1.45 });
  });
});

describe('determinism with events and research', () => {
  it('replays identically', () => {
    const play = () => {
      const { s, cid } = setup(base, { servers: 2 });
      act(s, cid, { type: 'startResearch', nodeId: 'R4' });
      run(s, 24 * 60);
      return JSON.stringify(s);
    };
    expect(play()).toBe(play());
  });
});

describe('bot BilligByte', () => {
  function botWorld(difficulty = 'normal') {
    const s = createWorld(base, {
      seed: 5,
      difficulty,
      companies: [
        { name: 'Spieler', controller: { kind: 'human', accountId: 1 } },
        { name: 'BilligByte', controller: { kind: 'bot', personality: 'billigbyte' } },
      ],
    });
    const [cid, botId] = Object.keys(s.companies) as [string, string];
    return { s, cid, botId };
  }

  it('starts with the difficulty money factor and builds servers with the normal actions', () => {
    const { s, botId } = botWorld('schwer');
    const bot = s.companies[botId]!;
    expect(bot.money).toBe(15000 * 1.3);
    run(s, 24 * 10);
    const servers = bot.sites[0]!.racks.flatMap((r) => r.servers);
    expect(servers.length).toBeGreaterThan(0);
    expect(servers.some((x) => x.on)).toBe(true);
    expect(bot.sites[0]!.fuseBlown).toBe(false);
  });

  it('reacts to a player price cut only after the reaction delay', () => {
    // Two identical worlds; only in B the player cuts the price. Thanks to the
    // seeded RNG the bot behaves identically until it can see the difference.
    const play = (cut: boolean) => {
      const { s, cid, botId } = botWorld('normal'); // delay 120 h, decision every 24 h
      const player = s.companies[cid]!;
      player.money = 100_000;
      for (const p of SET)
        applyAction(s, cid, { type: 'buyComponent', componentId: p, quantity: 1 }, base);
      run(s, 49);
      const rack = player.sites[0]!.racks[0]!;
      const ch = player.inventory.find((i) => i.componentId === 'chassis_2u')!;
      applyAction(s, cid, { type: 'assembleServer', chassisItemId: ch.id, rackId: rack.id }, base);
      for (const item of [...player.inventory]) {
        applyAction(
          s,
          cid,
          { type: 'installPart', serverId: rack.servers[0]!.id, itemId: item.id },
          base,
        );
      }
      applyAction(
        s,
        cid,
        { type: 'setServerPower', serverId: rack.servers[0]!.id, on: true },
        base,
      );
      run(s, 24 * 3);
      if (cut) applyAction(s, cid, { type: 'setPrice', price: 0.25 }, base);
      const prices: number[] = [];
      // 20 days: prices move at most 10 % per decision (no price spirals between bots).
      for (let d = 0; d < 20; d++) {
        run(s, 24);
        prices.push(s.companies[botId]!.prices.chat!);
      }
      return prices;
    };
    const a = play(false);
    const b = play(true);
    expect(b.slice(0, 4)).toEqual(a.slice(0, 4)); // not seen yet (< 5 days)
    expect(b.at(-1)!).toBeLessThan(a.at(-1)!); // seen: undercuts (down to its price floor)
  });

  it('is part of the market: shares are split between player, bot and the rest', () => {
    const { s, botId } = botWorld();
    run(s, 24 * 30);
    expect(s.companies[botId]!.shares['hobby/chat']).toBeGreaterThan(0);
  });

  it('migrates v3 states (price log)', async () => {
    const { migrateState } = await import('./migrate.ts');
    const { s } = botWorld();
    const old = structuredClone(s) as unknown as {
      schemaVersion: number;
      companies: Record<
        string,
        { priceLog?: unknown; prices?: Record<string, number>; service?: { price: number } }
      >;
    };
    old.schemaVersion = 3;
    for (const c of Object.values(old.companies)) {
      delete c.priceLog;
      c.service = { price: c.prices!.chat! }; // before v10 there was one price
      delete c.prices;
    }
    const m = migrateState(old);
    const c0 = Object.values(m.companies)[0]!;
    expect(c0.priceLog).toHaveLength(1);
    expect(c0.prices.chat).toBe(c0.priceLog[0]!.price);
    expect('service' in c0).toBe(false);
  });
});
