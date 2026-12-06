import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/index.ts';
import { applyAction, type Action } from './actions.ts';
import { createWorld } from './create.ts';
import { tick } from './tick.ts';
import { HOURS_PER_DAY, type ContractOffer, type WorldState } from './types.ts';

const base = loadConfig(resolve(import.meta.dirname, '../../../config')).config;
const SET = ['chassis_2u', 'gpu_vx8_used', 'gpu_vx8_used', 'cpu_k8', 'ram_16', 'ssd_2', 'psu_750'];

function world() {
  const s = createWorld(base, {
    seed: 5,
    difficulty: 'normal',
    companies: [{ name: 'Spieler', controller: { kind: 'human', accountId: 1 } }],
  });
  const cid = Object.keys(s.companies)[0]!;
  const c = s.companies[cid]!;
  c.phase = 2;
  c.money = 100_000;
  return { s, cid, c };
}
const run = (s: WorldState, h: number) => {
  for (let i = 0; i < h; i++) tick(s, base);
};
const act = (s: WorldState, cid: string, a: Action) => applyAction(s, cid, a, base);

/** One running 2-GPU Kiwi-8B chat server (2.2 Mio. Token/h, quality 42). */
function withServer() {
  const w = world();
  for (const p of SET) act(w.s, w.cid, { type: 'buyComponent', componentId: p, quantity: 1 });
  run(w.s, 49);
  const ch = w.c.inventory.find((i) => i.componentId === 'chassis_2u')!;
  const rack = w.c.sites[0]!.racks[0]!;
  act(w.s, w.cid, { type: 'assembleServer', chassisItemId: ch.id, rackId: rack.id });
  const srv = rack.servers[0]!;
  for (const it of [...w.c.inventory])
    act(w.s, w.cid, { type: 'installPart', serverId: srv.id, itemId: it.id });
  act(w.s, w.cid, { type: 'setServerPower', serverId: srv.id, on: true });
  return { ...w, srv };
}

const offer = (s: WorldState, o: Partial<ContractOffer>): ContractOffer => ({
  id: `ct${s.nextId++}`,
  templateId: 'chat_sla',
  kind: 'service',
  customer: 'Testkunde',
  name: 'Test',
  service: 'chat',
  volume: 1,
  feePerHour: 3,
  sla: 0.99,
  minQuality: 40,
  penalty: 144,
  days: 2,
  expiresAt: s.tick + 72,
  ...o,
});

describe('contracts', () => {
  it('offers arrive in phase 2 once B1 is researched, more often with sales staff', () => {
    const count = (sales: number) => {
      const { s, c } = world();
      c.research.completed.push('B1', 'M1');
      c.staff.sales = sales;
      let n = 0;
      for (let d = 0; d < 60; d++) {
        run(s, HOURS_PER_DAY);
        n += c.log.filter((l) => l.code === 'contract_offer' && l.tick >= s.tick - 24).length;
      }
      return n;
    };
    const none = (() => {
      const { s, c } = world();
      run(s, 60 * HOURS_PER_DAY);
      return c.contracts.offers.length;
    })();
    expect(none).toBe(0); // no B1, no M1: no templates
    expect(count(0)).toBeGreaterThan(3);
    expect(count(4)).toBeGreaterThan(count(0));
  });

  it('a service contract pays its fee, is served first and ends after its days', () => {
    const { s, cid, c } = withServer();
    const o = offer(s, {});
    c.contracts.offers.push(o);
    expect(act(s, cid, { type: 'acceptContract', offerId: o.id })).toEqual({ ok: true });
    const rep = c.reputation;
    const hours = 24 - (s.tick % 24);
    run(s, hours);
    const day = c.history.at(-1)!;
    expect(day.contractRevenue).toBeCloseTo(3 * hours, 6);
    expect(c.lastHour.byService.chat!.served).toBeLessThanOrEqual(2.2 - 1 + 1e-9);
    expect(c.log.some((l) => l.code === 'contract_breach')).toBe(false);
    run(s, 48);
    expect(c.contracts.active).toHaveLength(0);
    expect(c.log.some((l) => l.code === 'contract_ended')).toBe(true);
    expect(c.reputation).toBeGreaterThanOrEqual(rep);
  });

  it('missing the SLA costs a penalty and reputation (server off)', () => {
    const { s, cid, c, srv } = withServer();
    const o = offer(s, { volume: 1, penalty: 500 });
    c.contracts.offers.push(o);
    act(s, cid, { type: 'acceptContract', offerId: o.id });
    act(s, cid, { type: 'setServerPower', serverId: srv.id, on: false });
    const rep = c.reputation;
    run(s, 24 - (s.tick % 24));
    expect(c.log.some((l) => l.code === 'contract_breach')).toBe(true);
    expect(c.history.at(-1)!.penalties).toBe(500);
    expect(c.reputation).toBeLessThan(rep);
  });

  it('a training job takes compute from the customers and pays when done', () => {
    const { s, cid, c } = withServer();
    run(s, 24);
    const capBefore = c.lastHour.byService.chat!.capacity;
    const o = offer(s, {
      kind: 'training',
      templateId: 'training_job',
      service: undefined,
      ceHours: 400,
      pay: 48,
      penalty: 14,
      days: 10,
    });
    c.contracts.offers.push(o);
    act(s, cid, { type: 'acceptContract', offerId: o.id });
    run(s, 2);
    expect(c.lastHour.byService.chat!.capacity).toBeLessThan(capBefore);
    const money = c.money;
    run(s, 10 * HOURS_PER_DAY);
    expect(c.contracts.active).toHaveLength(0);
    expect(c.log.some((l) => l.code === 'contract_done' && l.params?.amount === 48)).toBe(true);
    expect(c.lastHour.byService.chat!.capacity).toBeCloseTo(capBefore, 5);
    expect(money).toBeGreaterThan(0);
  });

  it('a training job past its deadline costs the penalty; cancelling costs fee days', () => {
    const { s, cid, c } = withServer();
    const job = offer(s, {
      kind: 'training',
      ceHours: 1_000_000,
      pay: 9000,
      penalty: 300,
      days: 1,
    });
    const svc = offer(s, { feePerHour: 2 });
    c.contracts.offers.push(job, svc);
    act(s, cid, { type: 'acceptContract', offerId: job.id });
    act(s, cid, { type: 'acceptContract', offerId: svc.id });
    const m0 = c.money;
    expect(act(s, cid, { type: 'cancelContract', contractId: svc.id })).toEqual({ ok: true });
    expect(m0 - c.money).toBe(2 * 24 * base.contracts.cancel_fee_days);
    run(s, 48);
    expect(c.log.some((l) => l.code === 'contract_failed')).toBe(true);
    expect(c.contracts.active).toHaveLength(0);
  });
});
