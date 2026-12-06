import type { GameConfig } from '../config/schemas.ts';
import { siteMaxPowerW } from './actions.ts';
import { catalog, type Catalog } from './catalog.ts';
import { emptyDay } from './create.ts';
import { rngNext } from './rng.ts';
import { serverCapacity, serverStats, wallPowerW } from './server.ts';
import {
  HOURS_PER_DAY,
  MAX_HISTORY_DAYS,
  MAX_LOG,
  type Company,
  type LogEntry,
  type WorldState,
} from './types.ts';

const HOURS_PER_YEAR = 365 * HOURS_PER_DAY;

export function addLog(company: Company, entry: LogEntry): void {
  company.log.push(entry);
  if (company.log.length > MAX_LOG) company.log.splice(0, company.log.length - MAX_LOG);
}

/** Demand of one segment at a given tick (growth curve + daily cycle). */
export function segmentDemand(cat: Catalog, segmentIndex: number, tick: number): number {
  const seg = cat.segments[segmentIndex]!;
  const { amplitude, peak_hour } = cat.config.customers.daily_cycle;
  const growth = (1 + seg.growth_per_year) ** (tick / HOURS_PER_YEAR);
  const hour = tick % HOURS_PER_DAY;
  const cycle = 1 + amplitude * Math.cos((2 * Math.PI * (hour - peak_hour)) / HOURS_PER_DAY);
  return seg.base_demand_mtok_per_hour * growth * cycle;
}

/** Best model quality the company currently serves (0 if none). */
function serviceQuality(company: Company, cat: Catalog): number {
  let q = 0;
  for (const site of company.sites) {
    for (const rack of site.racks) {
      for (const s of rack.servers) {
        if (s.on && s.modelId) q = Math.max(q, cat.model(s.modelId)?.quality ?? 0);
      }
    }
  }
  return q;
}

/** Daily: restock the hardware market and let prices drift (random walk). */
function marketDaily(state: WorldState, cat: Catalog): void {
  const m = cat.config.economy.market;
  for (const def of cat.config.hardware.components) {
    const entry = state.market.hardware[def.id];
    if (!entry) {
      state.market.hardware[def.id] = { price: def.price, stock: def.stock };
      continue;
    }
    entry.stock = Math.min(def.stock, entry.stock + Math.round(def.restock_per_day));
    let mul = entry.price / def.price;
    mul +=
      m.price_volatility_per_day * (rngNext(state.rng) * 2 - 1) +
      (1 - mul) * m.price_reversion_per_day;
    mul = Math.min(m.price_max_mul, Math.max(m.price_min_mul, mul));
    entry.price = Math.round(def.price * mul * 100) / 100;
  }
}

function deliver(state: WorldState, company: Company): void {
  if (!company.deliveries.length) return;
  const arrived = company.deliveries.filter((d) => d.arrivesAt <= state.tick);
  if (!arrived.length) return;
  company.deliveries = company.deliveries.filter((d) => d.arrivesAt > state.tick);
  const counts = new Map<string, number>();
  for (const d of arrived) {
    company.inventory.push(d.item);
    counts.set(d.item.componentId, (counts.get(d.item.componentId) ?? 0) + 1);
  }
  for (const [componentId, count] of counts) {
    addLog(company, { tick: state.tick, code: 'delivery_arrived', params: { componentId, count } });
  }
}

/** Something the player should notice now (CONCEPT 5.13: events slow the game down). */
export interface TickAlert {
  companyId: string;
  code: 'fuse_blown' | 'site_overheated';
}

export interface TickResult {
  alerts: TickAlert[];
}

/**
 * Advances the world by one game hour. Mutates `state` in place and is fully
 * deterministic: no clock, no Math.random(), only state.rng (CLAUDE.md 7).
 * Order follows CONCEPT 4.3 (research, events and bots follow in M3).
 */
export function tick(state: WorldState, config: GameConfig): TickResult {
  const alerts: TickAlert[] = [];
  const cat = catalog(config);
  const eco = config.economy;
  const hour = state.tick % HOURS_PER_DAY;
  const companies = Object.values(state.companies);

  // 1. Market: daily restock and prices, deliveries.
  if (hour === 0 && state.tick > 0) marketDaily(state, cat);
  for (const c of companies) deliver(state, c);

  // 2. Capacity per company (temperature throttling from the current room temperature).
  const capacity = new Map<string, number>();
  for (const c of companies) {
    let cap = 0;
    for (const site of c.sites) {
      const thermal = cat.site(site.type).thermal;
      const hot = site.temperatureC >= thermal.throttle_c;
      for (const rack of site.racks) {
        for (const s of rack.servers) {
          if (!s.on) continue;
          const nextStatus = hot ? 'throttled' : 'running';
          if (nextStatus !== s.status && hot) {
            addLog(c, { tick: state.tick, code: 'server_throttled', params: { server: s.name } });
          }
          s.status = nextStatus;
          cap += serverCapacity(s, serverStats(s, cat), cat, hot ? thermal.throttle_ce_mul : 1);
        }
      }
    }
    capacity.set(c.id, cap);
  }

  // 3. Customers: demand, target shares (attractiveness), inertia, won demand.
  const won = new Map<string, number>(companies.map((c) => [c.id, 0]));
  const quality = new Map(companies.map((c) => [c.id, serviceQuality(c, cat)]));
  let totalDemand = 0;
  cat.segments.forEach((seg, si) => {
    const demand = segmentDemand(cat, si, state.tick);
    state.market.demand[seg.id] = demand;
    totalDemand += demand;
    const ex = seg.exponents;
    const attr = companies.map((c) => {
      const q = quality.get(c.id)!;
      if ((capacity.get(c.id) ?? 0) <= 0 || q < seg.min_quality) return 0;
      return (
        (q / seg.reference.quality) ** ex.quality *
        (c.service.price / seg.reference.price) ** -ex.price *
        Math.max(0.01, c.reliability) ** ex.reliability *
        (Math.max(1, c.reputation) / 50) ** ex.reputation
      );
    });
    const sum = seg.reference.weight + attr.reduce((a, b) => a + b, 0);
    const maxStep = seg.max_shift_per_day / HOURS_PER_DAY;
    companies.forEach((c, i) => {
      const target = attr[i]! / sum;
      const current = c.shares[seg.id] ?? 0;
      const next = current + Math.max(-maxStep, Math.min(maxStep, target - current));
      c.shares[seg.id] = Math.max(0, next);
      won.set(c.id, won.get(c.id)! + c.shares[seg.id]! * demand);
    });
  });

  // 4. Serve, power, heat, money.
  const idle = eco.server_rules.idle_power_ratio;
  for (const c of companies) {
    const cap = capacity.get(c.id)!;
    const w = won.get(c.id)!;
    const served = Math.min(w, cap);
    const utilization = cap > 0 ? served / cap : 0;
    const revenue = served * c.service.price;

    let powerCost = 0;
    let rent = 0;
    for (const site of c.sites) {
      const def = cat.site(site.type);
      let itW = 0;
      for (const rack of site.racks) {
        for (const s of rack.servers)
          if (s.on) itW += wallPowerW(serverStats(s, cat), utilization, idle);
      }
      const itKw = itW / 1000;
      site.loadKw = itKw * def.pue;

      // The servers ran for this hour; if their full-load draw exceeds the grid
      // connection, the fuse blows now and everything in the room goes dark.
      const maxKw = siteMaxPowerW(site, cat) / 1000;
      if (maxKw > def.power_capacity_kw) {
        for (const rack of site.racks) {
          for (const s of rack.servers) {
            s.on = false;
            s.status = 'off';
          }
        }
        site.fuseBlown = true;
        addLog(c, {
          tick: state.tick,
          code: 'fuse_blown',
          params: {
            loadKw: +maxKw.toFixed(2),
            capacityKw: def.power_capacity_kw,
            cost: def.fuse_replacement_cost,
          },
        });
        alerts.push({ companyId: c.id, code: 'fuse_blown' });
      }
      powerCost += site.loadKw * cat.region(site.regionId).power_price_per_kwh;
      rent += def.rent_per_month / (eco.days_per_month * HOURS_PER_DAY);

      // Room temperature approaches a target set by load and cooling (per room, CONCEPT 5.5).
      const t = def.thermal;
      const target =
        t.ambient_c +
        itKw * t.heat_c_per_kw +
        Math.max(0, itKw - def.cooling_capacity_kw) * t.overload_c_per_kw;
      site.temperatureC += (target - site.temperatureC) * t.approach_per_hour;
      if (site.temperatureC >= t.shutdown_c) {
        let any = false;
        for (const rack of site.racks) {
          for (const s of rack.servers) {
            if (s.on) {
              s.on = false;
              s.status = 'overheated';
              any = true;
            }
          }
        }
        if (any) {
          addLog(c, {
            tick: state.tick,
            code: 'site_overheated',
            params: { temperature: Math.round(site.temperatureC) },
          });
          alerts.push({ companyId: c.id, code: 'site_overheated' });
        }
      }
    }

    const cost = powerCost + rent;
    c.money += revenue - cost;

    // 5. Reliability and reputation.
    if (w > 0) {
      c.reliability += (served / w - c.reliability) / eco.reliability_window_hours;
      const r = eco.reputation;
      const target =
        r.reliability_weight * c.reliability * 100 + r.quality_weight * quality.get(c.id)!;
      c.reputation += (target - c.reputation) * (r.adjust_per_day / HOURS_PER_DAY);
    }

    c.lastHour = { capacityMtok: cap, wonMtok: w, servedMtok: served, revenue, cost, utilization };

    // 6. Statistics.
    const d = c.today;
    d.revenue += revenue;
    d.powerCost += powerCost;
    d.rent += rent;
    d.servedMtok += served;
    d.wonMtok += w;
    d.demandMtok += totalDemand;

    for (const site of c.sites)
      for (const rack of site.racks)
        for (const s of rack.servers) {
          s.chassis.ageTicks++;
          for (const p of s.parts) p.ageTicks++;
        }
  }

  // End of day: close the statistics.
  if (hour === HOURS_PER_DAY - 1) {
    const day = Math.floor(state.tick / HOURS_PER_DAY);
    for (const c of companies) {
      c.today.money = c.money;
      c.today.reputation = c.reputation;
      c.today.capacityMtokPerHour = capacity.get(c.id)!;
      c.today.shares = { ...c.shares };
      c.history.push(c.today);
      if (c.history.length > MAX_HISTORY_DAYS)
        c.history.splice(0, c.history.length - MAX_HISTORY_DAYS);
      c.today = emptyDay(day + 1, c.money, c.reputation);
    }
  }

  state.tick++;
  return { alerts };
}
