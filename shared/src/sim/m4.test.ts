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
    c.money = 200_000;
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
