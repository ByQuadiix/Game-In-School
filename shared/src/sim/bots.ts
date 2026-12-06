import type { GameConfig } from '../config/schemas.ts';
import { applyAction, siteMaxPowerW, type Action } from './actions.ts';
import type { Catalog } from './catalog.ts';
import { researchState } from './research.ts';
import { rngNext } from './rng.ts';
import { serverStats, wallPowerW } from './server.ts';
import { siteSpec } from './site.ts';
import { HOURS_PER_DAY, type Company, type Server, type WorldState } from './types.ts';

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

/** The bot's turn (every bot_decision_interval_hours). Same actions as a player (CONCEPT 8.1). */
export function botStep(state: WorldState, c: Company, cat: Catalog): void {
  const cfg = cat.config;
  if (c.controller.kind !== 'bot' || c.status === 'bankrupt') return;
  const personalityId = c.controller.personality;
  const p: Personality | undefined = cfg.bots.personalities.find((x) => x.id === personalityId);
  const level = cfg.difficulty.levels[state.settings.difficulty];
  if (!p || !level) return;
  const act = (a: Action) => applyAction(state, c.id, a, cfg);
  const noise = level.bot_decision_noise;
  const site = c.sites[0];
  if (!site) return;
  const spec = siteSpec(site, cat);
  const limitW = spec.powerKw * 1000 * 0.95;
  const servers = site.racks.flatMap((r) => r.servers);
  const heOf = (s: Server) => cat.componentOf(s.chassis.componentId, 'chassis')?.height_units ?? 0;

  // 1. Maintenance: fuse, assemble, install, switch on (without overloading).
  if (site.fuseBlown) act({ type: 'replaceFuse', siteId: site.id });
  for (const item of [...c.inventory]) {
    const ch = cat.componentOf(item.componentId, 'chassis');
    if (!ch) continue;
    const rack = site.racks.find(
      (r) => r.heightUnits - r.servers.reduce((s, x) => s + heOf(x), 0) >= ch.height_units,
    );
    if (rack) act({ type: 'assembleServer', chassisItemId: item.id, rackId: rack.id });
  }
  for (const server of servers.filter((s) => !s.on)) {
    for (const item of [...c.inventory])
      act({ type: 'installPart', serverId: server.id, itemId: item.id });
    if (serverStats(server, cat).problems.length) continue;
    if (siteMaxPowerW(site, cat, server) <= limitW)
      act({ type: 'setServerPower', serverId: server.id, on: true });
  }

  // 2. Prices per offered service: undercut what competitors charged `delay` hours ago,
  //    never below cost.
  const delay = level.bot_info_advantage ? 0 : level.bot_reaction_delay_hours;
  const yesterday = c.history.at(-1);
  const unitCost =
    yesterday && yesterday.servedMtok > 0
      ? (yesterday.powerCost + yesterday.rent + (yesterday.salaries ?? 0)) / yesterday.servedMtok
      : 0;
  for (const svc of cfg.customers.services) {
    if (svc.id !== 'chat' && !(c.lastHour.byService[svc.id]?.capacity ?? 0)) continue;
    const others = Object.values(state.companies).filter(
      (o) => o.id !== c.id && (o.lastHour.byService?.[svc.id]?.capacity ?? 0) > 0,
    );
    const seen = others.map((o) => observedPrice(o, state.tick - delay, svc.id));
    const reference =
      cat.segments.find((s) => svc.id in s.reference.price)?.reference.price[svc.id] ??
      svc.default_price;
    const current = c.prices[svc.id] ?? svc.default_price;
    let target = seen.length ? Math.min(...seen) * p.undercut : reference * p.base_price_mul;
    const mine = c.lastHour.byService[svc.id];
    if (c.reliability < 0.8 && (mine?.utilization ?? 0) > 0.95)
      target = Math.max(target, current * 1.1); // overloaded
    target *= 1 + noise * (rngNext(state.rng) * 2 - 1);
    // Unit cost is measured per million tokens; 1000 images need ~3x the compute (60 vs 18 CE).
    const costFloor = unitCost * level.bot_price_floor_mul * (svc.id === 'image' ? 3 : 1);
    const price = Math.round(Math.max(costFloor, target, 0.05) * 100) / 100;
    if (Math.abs(price - current) / current > 0.01)
      act({ type: 'setPrice', price, service: svc.id });
  }

  // 3. Research: next node of the personality's focus.
  if (!c.research.active && !c.research.queue.length) {
    const next = p.research
      .map((id) => cfg.research.nodes.find((n) => n.id === id))
      .find((n) => n && researchState(c, n) === 'available');
    if (next) act({ type: 'startResearch', nodeId: next.id });
  }

  // 4. Growth. Noise makes weaker bots miss chances.
  if (rngNext(state.rng) < noise) return;
  if (c.deliveries.length || c.inventory.length || servers.some((s) => !s.on)) return;
  const busy =
    yesterday && yesterday.capacityMtokPerHour > 0
      ? yesterday.servedMtok / (yesterday.capacityMtokPerHour * HOURS_PER_DAY)
      : 1;
  if (servers.length > 0 && busy < p.expand_at_utilization) return;

  const thermal = cat.site(site.type).thermal;
  const upgrade = (id: string) => {
    const up = cat.site(site.type).upgrades.find((u) => u.id === id);
    if (!up || site.upgrades.includes(id) || site.pendingUpgrades.some((x) => x.id === id))
      return false;
    if (c.money < up.cost + p.cash_reserve) return true; // wanted but too expensive: wait
    return act({ type: 'buyUpgrade', siteId: site.id, upgradeId: id }).ok || true;
  };
  if (site.temperatureC >= thermal.throttle_c - 1 && upgrade('ac')) return;

  const idle = cfg.economy.server_rules.idle_power_ratio;
  const perServerW =
    (servers[0] ? wallPowerW(serverStats(servers[0], cat), 1, idle) : 850) * spec.pue;
  if (siteMaxPowerW(site, cat) + perServerW > limitW) {
    if (upgrade('power_5kw') || upgrade('power_8kw')) return;
    return; // garage maxed out
  }
  const free = site.racks.some(
    (r) => r.heightUnits - r.servers.reduce((s, x) => s + heOf(x), 0) >= 2,
  );
  if (!free) {
    upgrade('rack_2');
    return;
  }
  const gpuStock = state.market.hardware[p.gpu]?.stock ?? 0;
  const gpu = gpuStock >= 2 ? p.gpu : p.gpu_fallback;
  const gpuDef = cat.componentOf(gpu, 'gpu');
  const psu = gpuDef && gpuDef.power_w > 260 ? 'psu_1200' : 'psu_750';
  const parts = PARTS(gpu, psu);
  const cost = parts.reduce((sum, id) => sum + (state.market.hardware[id]?.price ?? Infinity), 0);
  if (c.money < cost + p.cash_reserve) return;
  for (const id of parts) act({ type: 'buyComponent', componentId: id, quantity: 1 });
}

/** Whether a bot takes its turn this tick (interval per difficulty, offset per company). */
export function botsDue(state: WorldState, c: Company, cfg: GameConfig, index: number): boolean {
  const level = cfg.difficulty.levels[state.settings.difficulty];
  const interval = Math.max(1, Math.round(level?.bot_decision_interval_hours ?? 24));
  return (state.tick + index * 7) % interval === 0;
}
