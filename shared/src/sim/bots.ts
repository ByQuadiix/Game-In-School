import type { GameConfig, ServiceId, StaffRole } from '../config/schemas.ts';
import { applyAction, siteMaxPowerW, type Action } from './actions.ts';
import type { Catalog } from './catalog.ts';
import { debt, loanHeadroom } from './finance.ts';
import { modMul } from './modifiers.ts';
import { researchState } from './research.ts';
import { rngNext } from './rng.ts';
import { serverStats, wallPowerW } from './server.ts';
import { modelAvailable, modelQualityFor, serverService, serviceAvailable } from './services.ts';
import { siteSpec } from './site.ts';
import { HOURS_PER_DAY, type Company, type Server, type Site, type WorldState } from './types.ts';

type Personality = GameConfig['bots']['personalities'][number];

/** Price of a competitor for a service as the bot sees it: `delay` hours late (CONCEPT 8.3). */
export function observedPrice(c: Company, atTick: number, service = 'chat'): number {
  const log = c.priceLog.filter((e) => (e.service ?? 'chat') === service);
  let price = log[0]?.price ?? c.prices[service] ?? 1;
  for (const e of log) if (e.tick <= atTick) price = e.price;
  return price;
}

const PARTS = (gpu: string, psu: string) => [
  'chassis_2u',
  gpu,
  gpu,
  'cpu_k8',
  'ram_16',
  'ssd_2',
  psu,
];

const heOf = (cat: Catalog, s: Server) =>
  cat.componentOf(s.chassis.componentId, 'chassis')?.height_units ?? 0;

/** Power limit the bot keeps to: 95 % of the connection (own) or the rented budget. */
const limitW = (site: Site, cat: Catalog) => siteSpec(site, cat).powerKw * 1000 * 0.95;

/** The service that is furthest below the personality's wanted mix (by capacity). */
function neededService(c: Company, cat: Catalog, p: Personality): ServiceId | null {
  const wanted = Object.entries(p.services).filter(
    ([svc, w]) => (w ?? 0) > 0 && serviceAvailable(cat, c, svc),
  ) as [ServiceId, number][];
  if (!wanted.length) return 'chat';
  const total = wanted.reduce((a, [svc]) => a + (c.lastHour.byService[svc]?.capacity ?? 0), 0);
  const weightSum = wanted.reduce((a, [, w]) => a + w, 0);
  let best: ServiceId | null = null;
  let gap = -Infinity;
  for (const [svc, w] of wanted) {
    const share = total > 0 ? (c.lastHour.byService[svc]?.capacity ?? 0) / total : 0;
    const g = w / weightSum - share;
    if (g > gap) {
      gap = g;
      best = svc;
    }
  }
  return best;
}

/** First model of the personality's list that the server can run for the service. */
function preferredModel(
  state: WorldState,
  c: Company,
  cat: Catalog,
  p: Personality,
  s: Server,
  svc: string,
): string | null {
  const vram = serverStats(s, cat).vramGb;
  const mul = modMul(c, 'vram_need');
  for (const id of p.models) {
    const m = cat.model(id);
    if (!m || !modelAvailable(m, c, state.tick, cat)) continue;
    if (modelQualityFor(cat, m, svc, c) <= 0 || vram < m.vram_gb * mul) continue;
    return id;
  }
  return null;
}

/** The bot's turn (every bot_decision_interval_hours). Same actions as a player (CONCEPT 8.1). */
export function botStep(state: WorldState, c: Company, cat: Catalog): void {
  const cfg = cat.config;
  if (c.controller.kind !== 'bot' || c.status === 'bankrupt') return;
  const personalityId = c.controller.personality;
  const p: Personality | undefined = cfg.bots.personalities.find((x) => x.id === personalityId);
  const level = cfg.difficulty.levels[state.settings.difficulty];
  if (!p || !level) return;
  companyStep(state, c, cat, p, {
    noise: level.bot_decision_noise,
    delay: level.bot_info_advantage ? 0 : level.bot_reaction_delay_hours,
    floorMul: level.bot_price_floor_mul,
  });
}

export interface StepOptions {
  /** Share of wrong decisions and price noise (difficulty). */
  noise: number;
  /** Hours until competitor prices are seen. */
  delay: number;
  /** Price floor as a multiple of the own unit cost. */
  floorMul: number;
  /** Fixed prices per service instead of the price logic (reference player). */
  fixedPrices?: Record<string, number>;
}

/**
 * One decision round of a company that follows a personality: maintenance, prices,
 * research, staff, growth (bots; the headless reference player in phase 2).
 */
export function companyStep(
  state: WorldState,
  c: Company,
  cat: Catalog,
  p: Personality,
  o: StepOptions,
): void {
  const cfg = cat.config;
  if (c.status === 'bankrupt') return;
  const act = (a: Action) => applyAction(state, c.id, a, cfg);
  const noise = o.noise;
  if (!c.sites.length) return;
  const allServers = () => c.sites.flatMap((st) => st.racks.flatMap((r) => r.servers));
  // Newest sites first: colocation before the garage once there is one.
  const sitesNewFirst = [...c.sites].reverse();

  // 1. Maintenance: fuse, assemble, install, model and service, switch on.
  for (const site of c.sites) if (site.fuseBlown) act({ type: 'replaceFuse', siteId: site.id });
  for (const item of [...c.inventory]) {
    const ch = cat.componentOf(item.componentId, 'chassis');
    if (!ch) continue;
    for (const site of sitesNewFirst) {
      const rack = site.racks.find(
        (r) => r.heightUnits - r.servers.reduce((a, x) => a + heOf(cat, x), 0) >= ch.height_units,
      );
      if (rack && act({ type: 'assembleServer', chassisItemId: item.id, rackId: rack.id }).ok)
        break;
    }
  }
  for (const site of c.sites) {
    for (const server of site.racks.flatMap((r) => r.servers).filter((s) => !s.on)) {
      for (const item of [...c.inventory])
        act({ type: 'installPart', serverId: server.id, itemId: item.id });
      if (serverStats(server, cat).problems.length) continue;
      if (!server.modelId) {
        const svc = neededService(c, cat, p);
        const model = svc ? preferredModel(state, c, cat, p, server, svc) : null;
        if (svc && model)
          act({ type: 'assignModel', serverId: server.id, modelId: model, service: svc });
      }
      if (siteMaxPowerW(site, cat, server) <= limitW(site, cat))
        act({ type: 'setServerPower', serverId: server.id, on: true });
    }
  }
  // Better models (a new release, an own model): switch one server per turn.
  for (const server of allServers()) {
    if (!server.modelId) continue;
    const svc = serverService(server, cat) ?? 'chat';
    const best = preferredModel(state, c, cat, p, server, svc);
    if (best && p.models.indexOf(best) < p.models.indexOf(server.modelId)) {
      act({ type: 'assignModel', serverId: server.id, modelId: best, service: svc });
      break;
    }
  }

  // 2. Prices per offered service: undercut what competitors charged `delay` hours ago
  //    (premium bots keep their own level), never below cost.
  const delay = o.delay;
  const yesterday = c.history.at(-1);
  const unitCost =
    yesterday && yesterday.servedMtok > 0
      ? (yesterday.powerCost + yesterday.rent) / yesterday.servedMtok
      : 0;
  for (const svc of cfg.customers.services) {
    const fixed = o.fixedPrices?.[svc.id];
    if (fixed !== undefined) {
      if (c.prices[svc.id] !== fixed) act({ type: 'setPrice', price: fixed, service: svc.id });
      continue;
    }
    if (svc.id !== 'chat' && !(c.lastHour.byService[svc.id]?.capacity ?? 0)) continue;
    const others = Object.values(state.companies).filter(
      (o) => o.id !== c.id && (o.lastHour.byService?.[svc.id]?.capacity ?? 0) > 0,
    );
    const seen = others.map((o) => observedPrice(o, state.tick - delay, svc.id));
    const reference =
      cat.segments.find((s) => svc.id in s.reference.price)?.reference.price[svc.id] ??
      svc.default_price;
    const current = c.prices[svc.id] ?? svc.default_price;
    let target =
      p.follow_competitors && seen.length
        ? Math.min(...seen) * p.undercut
        : reference * p.base_price_mul;
    const mine = c.lastHour.byService[svc.id];
    if (c.reliability < 0.8 && (mine?.utilization ?? 0) > 0.95)
      target = Math.max(target, current * 1.1); // overloaded
    target *= 1 + noise * (rngNext(state.rng) * 2 - 1);
    // Unit cost is measured per million tokens; 1000 images need ~3x the compute (60 vs 18 CE).
    const costFloor = unitCost * o.floorMul * (svc.id === 'image' ? 3 : 1);
    // Strategic floor (share of the market price), at most -10 % / +15 % per decision, and
    // never more than three times the market price: no price spirals between bots.
    const floor = Math.max(costFloor, reference * p.min_price_mul, 0.05);
    const stepped = Math.min(current * 1.15, Math.max(current * 0.9, target));
    const price = Math.round(Math.min(reference * 3, Math.max(floor, stepped)) * 100) / 100;
    if (Math.abs(price - current) / current > 0.01)
      act({ type: 'setPrice', price, service: svc.id });
  }

  // 3. Research: next node of the personality's focus.
  if (!c.research.active && !c.research.queue.length) {
    const next = p.research
      .map((id) => cfg.research.nodes.find((n) => n.id === id))
      .find((n) => n && researchState(c, n) === 'available' && c.dataPoints >= n.data_points);
    if (next) act({ type: 'startResearch', nodeId: next.id });
  }
  if (
    c.research.active &&
    cfg.research.nodes.find((n) => n.id === c.research.active!.nodeId)?.kind === 'training'
  ) {
    if (c.trainingReserve !== 0.3) act({ type: 'setTrainingReserve', ratio: 0.3 });
  }

  // 4. Money: a bank loan before the account runs dry for long; repay when rich.
  if (c.money < 0) {
    const want = Math.ceil((-c.money + p.cash_reserve) / 1000) * 1000;
    const amount = Math.min(want, loanHeadroom(c, cat));
    if (amount >= 100) act({ type: 'takeLoan', amount });
  } else if (c.loans.length && c.money > p.cash_reserve * 6) {
    act({ type: 'repayLoan', amount: Math.floor(Math.min(debt(c), c.money - p.cash_reserve * 3)) });
  }

  // 5. Staff (phase 2): hire towards the personality's team when the profit of the last week
  //    carries the extra salary twice over and three months of it are in the bank. Let the
  //    newest person go when the company loses money.
  const week = c.history.slice(-7);
  const profitPerMonth =
    (week.reduce(
      (a, d) => a + d.revenue - d.powerCost - d.rent - (d.salaries ?? 0) - (d.interest ?? 0),
      0,
    ) /
      Math.max(1, week.length)) *
    cfg.economy.days_per_month;
  if (c.phase >= 2) {
    const roles = Object.entries(p.staff) as [StaffRole, number][];
    const next = roles.find(([role, want]) => (c.staff[role] ?? 0) < want);
    const salary = next
      ? (cfg.staff.roles.find((r) => r.id === next[0])?.salary_per_month ?? 0)
      : 0;
    if (
      next &&
      week.length >= 7 &&
      profitPerMonth > 2 * salary &&
      c.money > p.cash_reserve + 3 * salary
    ) {
      act({ type: 'setStaff', role: next[0], count: (c.staff[next[0]] ?? 0) + 1 });
    } else if (week.length >= 7 && profitPerMonth < 0 && c.money < p.cash_reserve * 2) {
      const last = [...roles].reverse().find(([role]) => (c.staff[role] ?? 0) > 0);
      if (last) act({ type: 'setStaff', role: last[0], count: (c.staff[last[0]] ?? 0) - 1 });
    }
  }

  // 6. Growth. Noise makes weaker bots miss chances.
  if (rngNext(state.rng) < noise) return;
  const servers = allServers();
  if (c.deliveries.length || c.inventory.length || servers.some((s) => !s.on)) return;
  const busy =
    yesterday && yesterday.capacityMtokPerHour > 0
      ? yesterday.servedMtok / (yesterday.capacityMtokPerHour * HOURS_PER_DAY)
      : 1;
  if (servers.length > 0 && busy < p.expand_at_utilization) return;

  const gpuStock = state.market.hardware[p.gpu]?.stock ?? 0;
  const gpu = gpuStock >= 2 ? p.gpu : p.gpu_fallback;
  const gpuDef = cat.componentOf(gpu, 'gpu');
  const psu = gpuDef && gpuDef.power_w > 260 ? 'psu_1200' : 'psu_750';
  const perServerW = (gpuDef ? 2 * gpuDef.power_w + 200 : 850) / 0.85;
  const parts = PARTS(gpu, psu);
  const cost = parts.reduce((sum, id) => sum + (state.market.hardware[id]?.price ?? Infinity), 0);
  const buyServer = () => {
    if (c.money < cost + p.cash_reserve) return;
    for (const id of parts) act({ type: 'buyComponent', componentId: id, quantity: 1 });
  };
  const hasRoom = (site: Site) =>
    site.racks.some((r) => r.heightUnits - r.servers.reduce((a, x) => a + heOf(cat, x), 0) >= 2) &&
    siteMaxPowerW(site, cat) + perServerW * siteSpec(site, cat).pue <= limitW(site, cat);

  // a) A colocation site with room: build there.
  const colo = c.sites.find((st) => cat.site(st.type).kind === 'colocation');
  if (colo) {
    if (hasRoom(colo)) return buyServer();
    const co = cat.site(colo.type).colocation!;
    if (colo.racks.length < co.max_racks && c.money > co.rack_rent_per_month + p.cash_reserve) {
      act({ type: 'rentRack', siteId: colo.id });
      return;
    }
  }

  // b) The garage: grow and upgrade while it can.
  const garage = c.sites.find((st) => cat.site(st.type).kind === 'own');
  if (garage && !colo) {
    const upgrade = (id: string) => {
      const up = cat.site(garage.type).upgrades.find((u) => u.id === id);
      if (!up || garage.upgrades.includes(id) || garage.pendingUpgrades.some((x) => x.id === id))
        return false;
      if (c.money < up.cost + p.cash_reserve) return true; // wanted but too expensive: wait
      return act({ type: 'buyUpgrade', siteId: garage.id, upgradeId: id }).ok || true;
    };
    const thermal = cat.site(garage.type).thermal;
    if (garage.temperatureC >= thermal.throttle_c - 1 && upgrade('ac')) return;
    const gServers = garage.racks.flatMap((r) => r.servers);
    const spec = siteSpec(garage, cat);
    const oneW =
      (gServers[0]
        ? wallPowerW(serverStats(gServers[0], cat), 1, cfg.economy.server_rules.idle_power_ratio)
        : 850) * spec.pue;
    const powerFull = siteMaxPowerW(garage, cat) + oneW > limitW(garage, cat);
    if (powerFull && (upgrade('power_5kw') || upgrade('power_8kw'))) return;
    const rackFull = !garage.racks.some(
      (r) => r.heightUnits - r.servers.reduce((a, x) => a + heOf(cat, x), 0) >= 2,
    );
    if (!powerFull && rackFull && upgrade('rack_2')) return;
    if (!powerFull && !rackFull) return buyServer();
  }

  // c) Garage maxed out: move on to colocation in phase 2 (research B0 first).
  if (!colo && c.phase >= 2) {
    const def = cfg.sites.sites.find((s) => s.id === p.colocation);
    const co = def?.colocation;
    if (!def || !co) return;
    if (co.requires_research && !c.research.completed.includes(co.requires_research)) {
      if (
        !c.research.queue.includes(co.requires_research) &&
        c.research.active?.nodeId !== co.requires_research
      )
        act({ type: 'startResearch', nodeId: co.requires_research });
      return;
    }
    if (c.money >= co.setup_fee + co.rack_rent_per_month + p.cash_reserve) {
      if (act({ type: 'openSite', siteType: def.id }).ok) {
        const site = c.sites.at(-1)!;
        act({ type: 'rentRack', siteId: site.id });
      }
    }
  }
}

/** Whether a bot takes its turn this tick (interval per difficulty, offset per company). */
export function botsDue(state: WorldState, c: Company, cfg: GameConfig, index: number): boolean {
  const level = cfg.difficulty.levels[state.settings.difficulty];
  const interval = Math.max(1, Math.round(level?.bot_decision_interval_hours ?? 24));
  return (state.tick + index * 7) % interval === 0;
}
