import type { Catalog } from './catalog.ts';
import { newId } from './create.ts';
import { rngNext } from './rng.ts';
import { serviceAvailable } from './services.ts';
import { staffCount } from './staff.ts';
import {
  HOURS_PER_DAY,
  type Company,
  type Contract,
  type ContractOffer,
  type WorldState,
} from './types.ts';
import type { GameConfig } from '../config/schemas.ts';

type Template = GameConfig['contracts']['templates'][number];

// Contracts with large customers (M4, contracts.yaml): service contracts with an SLA and
// training jobs for business customers.

const between = (state: WorldState, [a, b]: [number, number]) => a + rngNext(state.rng) * (b - a);
const round2 = (v: number) => Math.round(v * 100) / 100;

/** Daily (hour 0): offers expire, maybe a new one arrives (more often with sales staff). */
export function contractsDaily(state: WorldState, c: Company, cat: Catalog): void {
  const cfg = cat.config.contracts;
  c.contracts.offers = c.contracts.offers.filter((o) => o.expiresAt > state.tick);
  if (c.controller.kind !== 'human' || c.phase < 2) return;
  if (c.contracts.offers.length >= cfg.max_offers) return;
  const p = (1 / cfg.offer_every_days) * (1 + cfg.sales_bonus * staffCount(c, 'sales'));
  if (rngNext(state.rng) >= p) return;
  const templates = cfg.templates.filter(
    (t) =>
      (!t.requires_research || c.research.completed.includes(t.requires_research)) &&
      (t.kind !== 'service' || serviceAvailable(cat, c, t.service)),
  );
  if (!templates.length) return;
  const t = templates[Math.floor(rngNext(state.rng) * templates.length)]!;
  const offer = makeOffer(state, cat, t);
  c.contracts.offers.push(offer);
  c.log.push({ tick: state.tick, code: 'contract_offer', params: { customer: offer.customer } });
}

/** Draws an offer from a template (customer, size, duration, money). */
export function makeOffer(state: WorldState, cat: Catalog, t: Template): ContractOffer {
  const cfg = cat.config.contracts;
  const customer = cfg.customers[Math.floor(rngNext(state.rng) * cfg.customers.length)]!;
  const days = Math.round(between(state, t.days));
  const base = {
    id: newId(state, 'ct'),
    templateId: t.id,
    customer,
    name: t.name,
    days,
    expiresAt: state.tick + cfg.offer_valid_days * HOURS_PER_DAY,
  };
  if (t.kind === 'service') {
    const seg = cat.segments.find((s) => s.id === t.reference_segment)!;
    const volume = round2(between(state, t.volume));
    const feePerHour = round2(volume * (seg.reference.price[t.service] ?? 1) * t.price_mul);
    return {
      ...base,
      kind: 'service',
      service: t.service,
      volume,
      feePerHour,
      sla: t.sla,
      minQuality: t.min_quality,
      penalty: Math.round(feePerHour * HOURS_PER_DAY * t.penalty_fee_days),
    };
  } else {
    const ceHours = Math.round(between(state, t.ce_hours) / 100) * 100;
    const pay = Math.round(ceHours * t.pay_per_ce_hour);
    return {
      ...base,
      kind: 'training',
      ceHours,
      pay,
      penalty: Math.round(pay * t.penalty_share),
    };
  }
}

/** Starts a contract right away (event #11: rush order), scaled by the event. */
export function startContract(
  state: WorldState,
  c: Company,
  cat: Catalog,
  templateId: string,
  volumeMul: number,
  days: number,
  priceMul: number,
): Contract | null {
  const t = cat.config.contracts.templates.find((x) => x.id === templateId);
  if (!t) return null;
  const o = makeOffer(state, cat, t);
  if (o.kind === 'service') {
    o.volume = round2((o.volume ?? 0) * volumeMul);
    o.feePerHour = round2((o.feePerHour ?? 0) * volumeMul * priceMul);
    o.penalty = Math.round((o.penalty ?? 0) * volumeMul * priceMul);
  } else {
    o.ceHours = Math.round((o.ceHours ?? 0) * volumeMul);
    o.pay = Math.round((o.pay ?? 0) * volumeMul * priceMul);
    o.penalty = Math.round((o.penalty ?? 0) * volumeMul * priceMul);
  }
  o.days = days;
  const ct: Contract = {
    ...o,
    startedAt: state.tick,
    endsAt: state.tick + days * HOURS_PER_DAY,
    dayNeed: 0,
    dayServed: 0,
    breaches: 0,
    ceDone: 0,
  };
  c.contracts.active.push(ct);
  c.log.push({ tick: state.tick, code: 'contract_accepted', params: { customer: ct.customer } });
  return ct;
}

/** CE per hour the training jobs want now (a bit ahead of schedule, more when late). */
export function trainingJobRate(state: WorldState, ct: Contract): number {
  const total = ct.ceHours ?? 0;
  const rest = Math.max(0, total - ct.ceDone);
  const hoursLeft = Math.max(1, ct.endsAt - state.tick);
  return Math.min(rest, Math.max((total / (ct.days * HOURS_PER_DAY)) * 1.25, rest / hoursLeft));
}

/**
 * Hourly: hands `ce` compute to the training jobs (in proportion to what they want).
 * Pays finished jobs. Returns the payments.
 */
export function deliverTrainingCe(state: WorldState, c: Company, ce: number): number {
  const jobs = c.contracts.active.filter((x) => x.kind === 'training');
  const want = jobs.map((j) => trainingJobRate(state, j));
  const sum = want.reduce((a, b) => a + b, 0);
  let paid = 0;
  jobs.forEach((j, i) => {
    if (sum > 0) j.ceDone += (ce * want[i]!) / sum;
    if (j.ceDone >= (j.ceHours ?? 0) - 1e-6) {
      paid += j.pay ?? 0;
      c.contracts.active = c.contracts.active.filter((x) => x !== j);
      c.log.push({
        tick: state.tick,
        code: 'contract_done',
        params: { customer: j.customer, amount: j.pay ?? 0 },
      });
    }
  });
  return paid;
}

/** Service contracts of one service that the company can serve with its quality. */
export function contractVolume(c: Company, service: string, quality: number): number {
  return c.contracts.active
    .filter((x) => x.kind === 'service' && x.service === service)
    .reduce((a, x) => a + (quality >= (x.minQuality ?? 0) ? (x.volume ?? 0) : 0), 0);
}

/** Hourly: records reserved and served volume per service contract (served share `ratio`). */
export function recordContractHour(
  c: Company,
  service: string,
  quality: number,
  ratio: number,
): void {
  for (const x of c.contracts.active) {
    if (x.kind !== 'service' || x.service !== service) continue;
    const v = x.volume ?? 0;
    x.dayNeed += v;
    if (quality >= (x.minQuality ?? 0)) x.dayServed += v * ratio;
  }
}

/** Hourly fee of all service contracts. */
export const contractFees = (c: Company) =>
  c.contracts.active.reduce((a, x) => a + (x.kind === 'service' ? (x.feePerHour ?? 0) : 0), 0);

/**
 * End of day: SLA check (penalty and reputation on a breach), contracts that ran out,
 * training jobs past their deadline. Returns the penalties.
 */
export function contractsEndOfDay(state: WorldState, c: Company, cat: Catalog): number {
  const cfg = cat.config.contracts;
  let penalties = 0;
  for (const x of [...c.contracts.active]) {
    if (x.kind === 'service') {
      if (x.dayNeed > 0 && x.dayServed / x.dayNeed < (x.sla ?? 0) - 1e-9) {
        x.breaches++;
        penalties += x.penalty ?? 0;
        c.reputation = Math.max(0, c.reputation + cfg.reputation_per_breach);
        c.log.push({
          tick: state.tick,
          code: 'contract_breach',
          params: {
            customer: x.customer,
            served: Math.round((x.dayServed / x.dayNeed) * 1000) / 10,
            penalty: x.penalty ?? 0,
          },
        });
      }
      x.dayNeed = 0;
      x.dayServed = 0;
      if (state.tick + 1 >= x.endsAt) {
        c.contracts.active = c.contracts.active.filter((y) => y !== x);
        if (!x.breaches) c.reputation = Math.min(100, c.reputation + cfg.reputation_on_completion);
        c.log.push({
          tick: state.tick,
          code: 'contract_ended',
          params: { customer: x.customer, breaches: x.breaches },
        });
      }
    } else if (state.tick + 1 >= x.endsAt) {
      penalties += x.penalty ?? 0;
      c.reputation = Math.max(0, c.reputation + cfg.reputation_per_breach);
      c.contracts.active = c.contracts.active.filter((y) => y !== x);
      c.log.push({
        tick: state.tick,
        code: 'contract_failed',
        params: { customer: x.customer, penalty: x.penalty ?? 0 },
      });
    }
  }
  c.money -= penalties;
  c.today.otherCosts += penalties;
  c.today.penalties = (c.today.penalties ?? 0) + penalties;
  return penalties;
}
