import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/index.ts';
import { applyAction, type Action } from './actions.ts';
import { catalog } from './catalog.ts';
import { createWorld } from './create.ts';
import { eventVars, forceEvent } from './events.ts';
import { tick } from './tick.ts';
import type { WorldState } from './types.ts';

const base = loadConfig(resolve(import.meta.dirname, '../../../config')).config;
const cat = catalog(base);
const SET = ['chassis_2u', 'gpu_vx16', 'gpu_vx16', 'cpu_k8', 'ram_16', 'ssd_2', 'psu_1200'];

function world() {
  const s = createWorld(base, {
    seed: 11,
    difficulty: 'normal',
    companies: [
      { name: 'Spieler', controller: { kind: 'human', accountId: 1 } },
      { name: 'BilligByte', controller: { kind: 'bot', personality: 'billigbyte' } },
    ],
  });
  const cid = Object.keys(s.companies)[0]!;
  const c = s.companies[cid]!;
  c.phase = 2;
  c.money = 100_000;
  c.reputation = 60;
  for (const p of SET) act(s, cid, { type: 'buyComponent', componentId: p, quantity: 1 });
  run(s, 49);
  const rack = c.sites[0]!.racks[0]!;
  const ch = c.inventory.find((i) => i.componentId === 'chassis_2u')!;
  act(s, cid, { type: 'assembleServer', chassisItemId: ch.id, rackId: rack.id });
  const srv = rack.servers[0]!;
  for (const it of [...c.inventory])
    act(s, cid, { type: 'installPart', serverId: srv.id, itemId: it.id });
  act(s, cid, { type: 'setServerPower', serverId: srv.id, on: true });
  run(s, 2);
  return { s, cid, c, srv };
}
const run = (s: WorldState, h: number) => {
  for (let i = 0; i < h; i++) tick(s, base);
};
const act = (s: WorldState, cid: string, a: Action) => applyAction(s, cid, a, base);
const choose = (s: WorldState, cid: string, optionId: string) =>
  act(s, cid, {
    type: 'chooseEventOption',
    instanceId: s.companies[cid]!.events.active!.instanceId,
    optionId,
  });

describe('phase-2 events', () => {
  it('#5 GPU defect: express costs 1.5x a GPU and 4 h; warranty needs a young server', () => {
    const { s, cid, c, srv } = world();
    expect(forceEvent(s, c, cat, 'gpu_defect')).toBe(true);
    const price = s.market.hardware.gpu_vx16!.price;
    const money = c.money;
    expect(choose(s, cid, 'express')).toEqual({ ok: true });
    expect(money - c.money).toBe(Math.round(price * 1.5));
    expect(srv.downUntil - s.tick).toBe(4);
  });

  it('#8 DDoS: security staff unlock the free defence; sitting it out costs reputation', () => {
    const { s, cid, c } = world();
    forceEvent(s, c, cat, 'ddos');
    expect(choose(s, cid, 'security')).toMatchObject({ code: 'option_locked' });
    const rep = c.reputation;
    expect(choose(s, cid, 'sit_out')).toEqual({ ok: true });
    expect(c.reputation).toBe(rep - 4);
    c.staff.security = 1;
    c.events.cooldowns = {};
    forceEvent(s, c, cat, 'ddos');
    expect(choose(s, cid, 'security')).toEqual({ ok: true });
  });

  it('#9 data leak: forensics costs money and a little reputation', () => {
    const { s, cid, c } = world();
    forceEvent(s, c, cat, 'data_leak');
    const money = c.money;
    const rep = c.reputation;
    choose(s, cid, 'forensics');
    expect(money - c.money).toBe(6000);
    expect(c.reputation).toBe(rep - 2);
  });

  it('#10 viral hype: letting it run brings customers (attractiveness x2 for 3 days)', () => {
    const { s, cid, c } = world();
    forceEvent(s, c, cat, 'viral_hype');
    choose(s, cid, 'rush');
    expect(c.modifiers.some((m) => m.target === 'attractiveness' && m.value === 2)).toBe(true);
  });

  it('#11 rush order: accepting starts a 14-day chat contract at double price', () => {
    const { s, cid, c } = world();
    c.staff.sales = 1;
    forceEvent(s, c, cat, 'rush_order');
    choose(s, cid, 'accept');
    const ct = c.contracts.active[0]!;
    expect(ct.service).toBe('chat');
    expect(ct.endsAt - s.tick).toBe(14 * 24);
    expect(c.log.some((l) => l.code === 'contract_accepted')).toBe(true);
  });

  it('#15 researcher leaves unless you pay', () => {
    const { s, cid, c } = world();
    c.staff.researcher = 3;
    forceEvent(s, c, cat, 'researcher_leaves');
    choose(s, cid, 'let_go');
    expect(c.staff.researcher).toBe(2);
  });

  it('#18 price war: the bot named in the text gets cheaper for two weeks', () => {
    const { s, cid, c } = world();
    expect(eventVars(s, c, cat)('company.bots')).toBe(1);
    forceEvent(s, c, cat, 'price_war');
    const ev = c.events.active!;
    expect(ev.params.rival).toBe('BilligByte');
    expect(choose(s, cid, 'prepared')).toMatchObject({ code: 'option_locked' });
    choose(s, cid, 'ignore');
    const bot = s.companies[ev.rivalId!]!;
    const m = bot.modifiers.find((x) => x.target === 'effective_price')!;
    expect(m.value).toBe(0.7);
    expect(m.until! - s.tick).toBe(336);
  });

  it('the phase-2 events do not happen in phase 1', () => {
    const { s, c } = world();
    c.phase = 1;
    c.staff.researcher = 5;
    const sure = {
      ...base,
      events: {
        ...base.events,
        events: base.events.events
          .filter((e) =>
            ['ddos', 'data_leak', 'viral_hype', 'rush_order', 'price_war'].includes(e.id),
          )
          .map((e) => ({ ...e, trigger: { ...e.trigger, chance_per_day: 1 } })),
      },
    };
    for (let i = 0; i < 24 * 10; i++) tick(s, sure);
    expect(c.log.filter((l) => l.code === 'event_started')).toHaveLength(0);
  });
});
