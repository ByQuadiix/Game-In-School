import type { GameConfig } from '../config/schemas.ts';
import { applyAction, siteMaxPowerW, type Action } from './actions.ts';
import { catalog } from './catalog.ts';
import { researchState } from './research.ts';
import { serverStats, wallPowerW } from './server.ts';
import { siteSpec } from './site.ts';
import { HOURS_PER_DAY, type Server, type WorldState } from './types.ts';

/**
 * Reference player with a fixed, average strategy (CONCEPT 8.5) for the headless
 * balancing runner. Uses only the normal action API, like a human would:
 * builds two-GPU servers when the existing ones are busy, upgrades the garage
 * when power, space or cooling run out, researches E1, R1, E2, R4 and M1.
 */
export interface DummyOptions {
  price: number;
  /** Money kept as a reserve before buying. */
  reserve: number;
  /** Buy the next server when yesterday's utilization was at least this. */
  expandAt: number;
}

export const DEFAULT_DUMMY: DummyOptions = { price: 0.9, reserve: 1500, expandAt: 0.75 };

const RESEARCH_ORDER = ['E1', 'R1', 'E2', 'R4', 'M1'];

export function dummyPlayerStep(
  state: WorldState,
  companyId: string,
  config: GameConfig,
  opts: DummyOptions = DEFAULT_DUMMY,
): void {
  const cat = catalog(config);
  const c = state.companies[companyId];
  if (!c) return;
  const act = (a: Action) => applyAction(state, companyId, a, config);
  const site = c.sites[0]!;
  const spec = siteSpec(site, cat);
  const heOf = (s: Server) => cat.componentOf(s.chassis.componentId, 'chassis')?.height_units ?? 0;
  const servers = site.racks.flatMap((r) => r.servers);

  if (c.service.price !== opts.price) act({ type: 'setPrice', price: opts.price });
  if (site.fuseBlown) act({ type: 'replaceFuse', siteId: site.id });

  // Build what was delivered and switch it on (without blowing the fuse).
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
    if (
      !serverStats(server, cat).problems.length &&
      siteMaxPowerW(site, cat, server) <= spec.powerKw * 1000
    ) {
      act({ type: 'setServerPower', serverId: server.id, on: true });
    }
  }

  // Research in a fixed order; training with 30 % of the compute.
  if (!c.research.active && !c.research.queue.length) {
    const next = RESEARCH_ORDER.map((id) => config.research.nodes.find((n) => n.id === id)).find(
      (n) => n && researchState(c, n) === 'available' && c.dataPoints >= n.data_points,
    );
    if (next) act({ type: 'startResearch', nodeId: next.id });
  }
  if (c.trainingReserve !== 0.3) act({ type: 'setTrainingReserve', ratio: 0.3 });

  // Once a day: grow when the servers are busy.
  if (state.tick % HOURS_PER_DAY !== 8) return;
  if (
    c.deliveries.length ||
    c.inventory.length ||
    servers.some((s) => !s.on) ||
    site.pendingUpgrades.length
  )
    return;
  const y = c.history.at(-1);
  const busy =
    y && y.capacityMtokPerHour > 0 ? y.servedMtok / (y.capacityMtokPerHour * HOURS_PER_DAY) : 1;
  if (servers.length > 0 && busy < opts.expandAt) return;

  const buyUpgrade = (id: string): 'bought' | 'waiting' | 'unavailable' => {
    const up = cat.site(site.type).upgrades.find((u) => u.id === id);
    if (!up || site.upgrades.includes(id)) return 'unavailable';
    if (up.requires_upgrade && !site.upgrades.includes(up.requires_upgrade)) return 'unavailable';
    if (up.requires_research && !c.research.completed.includes(up.requires_research))
      return 'unavailable';
    if (c.money < up.cost + opts.reserve) return 'waiting';
    return act({ type: 'buyUpgrade', siteId: site.id, upgradeId: id }).ok
      ? 'bought'
      : 'unavailable';
  };

  const thermal = cat.site(site.type).thermal;
  if (site.temperatureC >= thermal.throttle_c - 1 && buyUpgrade('ac') !== 'unavailable') return;

  const idle = config.economy.server_rules.idle_power_ratio;
  const perServer =
    (servers[0] ? wallPowerW(serverStats(servers[0], cat), 1, idle) : 850) * spec.pue;
  if (siteMaxPowerW(site, cat) + perServer > spec.powerKw * 1000) {
    for (const id of ['power_5kw', 'power_8kw']) if (buyUpgrade(id) !== 'unavailable') return;
    return; // nothing left to upgrade: garage is full
  }
  const free = site.racks.some(
    (r) => r.heightUnits - r.servers.reduce((s, x) => s + heOf(x), 0) >= 2,
  );
  if (!free) {
    buyUpgrade('rack_2');
    return;
  }
  const used = state.market.hardware.gpu_vx8_used;
  const gpu = used && used.stock >= 2 ? 'gpu_vx8_used' : 'gpu_vx16';
  const psu = gpu === 'gpu_vx8_used' ? 'psu_750' : 'psu_1200';
  const parts = ['chassis_2u', gpu, gpu, 'cpu_k8', 'ram_16', 'ssd_2', psu];
  const cost = parts.reduce((sum, p) => sum + (state.market.hardware[p]?.price ?? Infinity), 0);
  if (c.money < cost + opts.reserve) return;
  for (const p of parts) act({ type: 'buyComponent', componentId: p, quantity: 1 });
}
