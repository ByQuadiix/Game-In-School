import type { GameConfig } from '../config/schemas.ts';
import { companyStep } from './bots.ts';
import type { Catalog } from './catalog.ts';
import { serviceQualities } from './services.ts';
import { applyAction, siteMaxPowerW, type Action } from './actions.ts';
import { catalog } from './catalog.ts';
import { researchState } from './research.ts';
import { serverStats, wallPowerW } from './server.ts';
import { siteSpec } from './site.ts';
import { HOURS_PER_DAY, type Company, type Server, type WorldState } from './types.ts';

type Personality = GameConfig['bots']['personalities'][number];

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

const RESEARCH_ORDER = ['E1', 'B5', 'R1', 'R9', 'E2', 'R4', 'M1'];

/**
 * Phase 2: an average player's strategy as a "personality" for the shared decision logic
 * (bots.ts companyStep): colocation when the garage is full, a small team, all three
 * services, research towards the own model; fixed prices, no random mistakes.
 */
function reference(opts: DummyOptions): Personality {
  return {
    id: 'reference',
    name: 'Referenz',
    description: '',
    undercut: 1,
    min_price_mul: 0,
    follow_competitors: false,
    base_price_mul: 1,
    expand_at_utilization: opts.expandAt,
    cash_reserve: opts.reserve * 3,
    gpu: 'gpu_vx16',
    gpu_fallback: 'gpu_vx8_used',
    research: [
      ...RESEARCH_ORDER,
      'B0',
      'M2',
      'E4',
      'B1',
      'M3',
      'R2',
      'E3',
      'M7',
      'B3',
      'R8',
      'R5',
      'R3',
      'B2',
      'M4',
      'R7',
    ],
    models: [
      'own_30b',
      'monolith_70b',
      'own_7b',
      'fjord_coder_14b',
      'fjord_14b',
      'kiwi_8b',
      'own_image',
      'pinsel_diffusion_2',
    ],
    services: { chat: 0.6, code: 0.3, image: 0.1 },
    staff: { researcher: 2, technician: 1, sales: 1, support: 1 },
    colocation: 'colo_hafen',
    copycat: false,
    // Phase 3: a hall S in the Industrieregion (cheap power, customers near), later an M.
    expansion: {
      hall: 'dc_s',
      next_hall: 'dc_m',
      region: 'industrieregion',
      max_halls: 2,
      loan_share: 0.5,
      gpu: 'gpu_nb48',
    },
  };
}

function phase2Step(state: WorldState, c: Company, cat: Catalog, opts: DummyOptions): void {
  const act = (a: Action) => applyAction(state, c.id, a, cat.config);
  // Contracts: take service offers that fit into free capacity, one training job at a time.
  const q = serviceQualities(c, cat, state.tick);
  for (const o of [...c.contracts.offers]) {
    if (o.kind === 'training') {
      if (!c.contracts.active.some((x) => x.kind === 'training'))
        act({ type: 'acceptContract', offerId: o.id });
      continue;
    }
    const h = c.lastHour.byService[o.service!];
    const reserved = c.contracts.active
      .filter((x) => x.service === o.service)
      .reduce((a, x) => a + (x.volume ?? 0), 0);
    const free = (h?.capacity ?? 0) - reserved;
    if ((q[o.service!] ?? 0) >= (o.minQuality ?? 0) && free >= (o.volume ?? 0) * 1.3)
      act({ type: 'acceptContract', offerId: o.id });
  }
  if (state.tick % 6 !== 0) return;
  companyStep(state, c, cat, reference(opts), {
    noise: 0,
    delay: 0,
    floorMul: 1,
    fixedPrices: { chat: opts.price, code: opts.price * 1.5, image: opts.price * 4.4 },
  });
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
  if (c.phase >= 2) return phase2Step(state, c, cat, opts);
  const site = c.sites[0]!;
  const spec = siteSpec(site, cat);
  const heOf = (s: Server) => cat.componentOf(s.chassis.componentId, 'chassis')?.height_units ?? 0;
  const servers = site.racks.flatMap((r) => r.servers);

  if (c.prices.chat !== opts.price) act({ type: 'setPrice', price: opts.price });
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
