import type { GameConfig } from '../config/schemas.ts';
import { applyAction, siteMaxPowerW, type Action } from './actions.ts';
import { catalog } from './catalog.ts';
import { serverStats, wallPowerW } from './server.ts';
import { HOURS_PER_DAY, type WorldState } from './types.ts';

/**
 * Reference player with a fixed, average strategy (CONCEPT 8.5): builds servers
 * with two GPUs from a blueprint whenever money, power and rack space allow.
 * Used by the headless balancing runner. Uses only the normal action API.
 */
export interface DummyOptions {
  price: number;
  /** Money kept as a reserve before buying the next server. */
  reserve: number;
  /** Max servers (0 = unlimited). */
  maxServers: number;
}

export const DEFAULT_DUMMY: DummyOptions = { price: 0.6, reserve: 2000, maxServers: 0 };

function blueprint(state: WorldState): string[] {
  const used = state.market.hardware.gpu_vx8_used;
  const gpu = used && used.stock >= 2 ? 'gpu_vx8_used' : 'gpu_vx16';
  const psu = gpu === 'gpu_vx8_used' ? 'psu_750' : 'psu_1200';
  return ['chassis_2u', gpu, gpu, 'cpu_k8', 'ram_16', 'ssd_2', psu];
}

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
  const rack = site.racks[0]!;

  if (c.service.price !== opts.price) act({ type: 'setPrice', price: opts.price });
  if (site.fuseBlown) act({ type: 'replaceFuse', siteId: site.id });

  // Assemble servers from chassis in stock.
  for (const item of [...c.inventory]) {
    if (cat.componentOf(item.componentId, 'chassis'))
      act({ type: 'assembleServer', chassisItemId: item.id, rackId: rack.id });
  }
  // Install parts into servers that are off, then switch them on.
  for (const server of rack.servers) {
    if (server.on) continue;
    for (const item of [...c.inventory]) {
      if (!cat.componentOf(item.componentId, 'chassis'))
        act({ type: 'installPart', serverId: server.id, itemId: item.id });
    }
    act({ type: 'setServerPower', serverId: server.id, on: true });
  }

  // Once a day: buy the next server if everything else is running.
  if (state.tick % HOURS_PER_DAY !== 8) return;
  if (c.deliveries.length || c.inventory.length || rack.servers.some((s) => !s.on)) return;
  if (opts.maxServers && rack.servers.length >= opts.maxServers) return;
  const parts = blueprint(state);
  const cost = parts.reduce((sum, p) => sum + (state.market.hardware[p]?.price ?? Infinity), 0);
  if (c.money < cost + opts.reserve) return;
  // Enough power for one more server like the existing ones?
  const idle = config.economy.server_rules.idle_power_ratio;
  const pue = cat.site(site.type).pue;
  const perServer =
    (rack.servers[0] ? wallPowerW(serverStats(rack.servers[0], cat), 1, idle) : 850) * pue;
  const capacityW = cat.site(site.type).power_capacity_kw * 1000;
  if (siteMaxPowerW(site, cat) + perServer > capacityW) return;
  const usedHe = rack.servers.reduce(
    (s, srv) => s + (cat.componentOf(srv.chassis.componentId, 'chassis')?.height_units ?? 0),
    0,
  );
  if (usedHe + 2 > rack.heightUnits) return;
  for (const p of parts) act({ type: 'buyComponent', componentId: p, quantity: 1 });
}
