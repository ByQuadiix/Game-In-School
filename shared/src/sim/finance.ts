import type { Catalog } from './catalog.ts';
import { HOURS_PER_DAY, type Company, type WorldState } from './types.ts';

/** Sum of all outstanding loans. */
export const debt = (c: Company) => c.loans.reduce((a, l) => a + l.principal, 0);

/** Residual value of all owned hardware (installed and in stock), linear depreciation. */
export function hardwareValue(c: Company, cat: Catalog): number {
  const fv = cat.config.economy.firm_value;
  const life = fv.depreciation_years * 365 * HOURS_PER_DAY;
  const value = (componentId: string, age: number) => {
    let price = 0;
    try {
      price = cat.component(componentId).price;
    } catch {
      return 0;
    }
    return price * Math.max(fv.min_residual, 1 - age / life);
  };
  let v = 0;
  for (const i of c.inventory) v += value(i.componentId, i.ageTicks);
  for (const site of c.sites)
    for (const rack of site.racks)
      for (const s of rack.servers) {
        v += value(s.chassis.componentId, s.chassis.ageTicks);
        for (const p of s.parts) v += value(p.componentId, p.ageTicks);
      }
  return v;
}

/** Operating profit per year, extrapolated from the last 30 days. */
export function yearlyProfit(c: Company): number {
  const days = c.history.slice(-30);
  if (!days.length) return 0;
  const sum = days.reduce(
    (a, d) => a + d.revenue - d.powerCost - d.rent - (d.salaries ?? 0) - (d.interest ?? 0),
    0,
  );
  return (sum / days.length) * 365;
}

/** Company value (CONCEPT 5.8): money - debt + hardware + profit_years x yearly profit (not below 0 for profit). */
export function firmValue(c: Company, cat: Catalog): number {
  const fv = cat.config.economy.firm_value;
  // Own data centres: plot and building count at 70 % (M5).
  const property = c.sites.reduce((a, s) => a + (s.invested ?? 0) * 0.7, 0);
  const models = cat.config.models.own
    .filter((m) => c.ownModels?.[m.id])
    .reduce((a, m) => a + m.firm_value, 0);
  return (
    c.money -
    debt(c) +
    hardwareValue(c, cat) +
    property +
    models +
    fv.profit_years * Math.max(0, yearlyProfit(c))
  );
}

/** Interest rate per year: better reputation, cheaper money. */
export function loanRate(c: Company, cat: Catalog): number {
  const l = cat.config.economy.loans;
  const r = Math.max(0, Math.min(100, c.reputation)) / 100;
  return l.max_rate_per_year - r * (l.max_rate_per_year - l.min_rate_per_year);
}

/** How much more the bank lends right now. */
export function loanHeadroom(c: Company, cat: Catalog): number {
  const limit = Math.max(0, c.firmValue) * cat.config.economy.loans.limit_share_of_firm_value;
  return Math.max(0, Math.floor(limit - debt(c)));
}

export interface FinanceAlert {
  companyId: string;
  code: 'phase' | 'money_negative' | 'bankruptcy_warning' | 'bankrupt' | 'bailout';
}

/** Hourly: loan interest. */
export function chargeInterest(c: Company): number {
  let interest = 0;
  for (const l of c.loans) interest += (l.principal * l.ratePerYear) / (365 * HOURS_PER_DAY);
  c.money -= interest;
  c.today.interest = (c.today.interest ?? 0) + interest;
  return interest;
}

/** End of day: company value, phase change, bankruptcy (CONCEPT 5.8, 5.10). */
export function financeEndOfDay(
  state: WorldState,
  c: Company,
  cat: Catalog,
  startMoney: number,
): FinanceAlert[] {
  const alerts: FinanceAlert[] = [];
  const eco = cat.config.economy;
  c.firmValue = Math.round(firmValue(c, cat));

  if (
    c.phase < 2 &&
    (c.milestones.includes('garage_full') ||
      c.firmValue >= eco.phases.phase2_firm_value ||
      state.tick >= eco.phases.phase2_max_day * 24)
  ) {
    c.phase = 2;
    c.log.push({ tick: state.tick, code: 'phase_reached', params: { phase: 2 } });
    alerts.push({ companyId: c.id, code: 'phase' });
  }
  // Phase 3 (M5): company value and the research "RZ-Planung" (CONCEPT 5.10).
  if (
    c.phase === 2 &&
    c.firmValue >= eco.phases.phase3_firm_value &&
    c.research.completed.includes(eco.phases.phase3_research)
  ) {
    c.phase = 3;
    c.log.push({ tick: state.tick, code: 'phase_reached', params: { phase: 3 } });
    alerts.push({ companyId: c.id, code: 'phase' });
  }

  if (c.status !== 'active') return alerts;
  if (c.money < 0) {
    c.negativeDays++;
    const b = eco.bankruptcy;
    if (c.negativeDays === 1) {
      c.log.push({ tick: state.tick, code: 'money_negative', params: { days: b.days_negative } });
      alerts.push({ companyId: c.id, code: 'money_negative' });
    } else if (c.negativeDays === b.warn_after_days) {
      c.log.push({
        tick: state.tick,
        code: 'bankruptcy_warning',
        params: { days: b.days_negative - c.negativeDays },
      });
      alerts.push({ companyId: c.id, code: 'bankruptcy_warning' });
    }
    if (c.negativeDays >= b.days_negative) {
      const level = cat.config.difficulty.levels[state.settings.difficulty];
      if (level?.bailout && !c.bailoutUsed) {
        // An investor takes over 30 %: fresh money, worse reputation (CONCEPT 5.8).
        c.bailoutUsed = true;
        c.money = startMoney * b.bailout_money_share;
        c.reputation = Math.max(0, c.reputation + b.bailout_reputation);
        c.negativeDays = 0;
        c.log.push({ tick: state.tick, code: 'bailout' });
        alerts.push({ companyId: c.id, code: 'bailout' });
      } else {
        c.status = 'bankrupt';
        for (const site of c.sites)
          for (const rack of site.racks)
            for (const s of rack.servers) {
              s.on = false;
              s.status = 'off';
            }
        c.log.push({ tick: state.tick, code: 'bankrupt' });
        alerts.push({ companyId: c.id, code: 'bankrupt' });
      }
    }
  } else {
    c.negativeDays = 0;
  }
  return alerts;
}
