import { z } from 'zod';
import { SERVICE_IDS, STAFF_ROLES, type GameConfig } from '../config/schemas.ts';
import { cancelOrder, MAX_BLUEPRINTS, MAX_BUILD_ORDERS } from './builds.ts';
import { catalog, type Catalog } from './catalog.ts';
import { newId } from './create.ts';
import { resolveEvent } from './events.ts';
import { debt, loanHeadroom, loanRate } from './finance.ts';
import { modMul } from './modifiers.ts';
import { cancelResearch, queueResearch } from './research.ts';
import { fitsModel, serverStats, wallPowerW } from './server.ts';
import { defaultModel, modelAvailable, modelQualityFor, serviceAvailable } from './services.ts';
import { buildCost, colocationTile, hallTile, rackFreeHe, siteReady, siteSpec } from './site.ts';
import { staffCount } from './staff.ts';
import {
  HOURS_PER_DAY,
  type Company,
  type Item,
  type Server,
  type Site,
  type WorldState,
} from './types.ts';

// Player (and later bot) intentions. The server validates them here; the client
// only sends them (CONCEPT 4.2). Bots use the same actions (CONCEPT 8.1).

const id = z.string().min(1).max(40);

export const Action = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('buyComponent'),
      componentId: id,
      quantity: z.number().int().min(1).max(20),
    })
    .strict(),
  z.object({ type: z.literal('assembleServer'), chassisItemId: id, rackId: id }).strict(),
  z.object({ type: z.literal('installPart'), serverId: id, itemId: id }).strict(),
  z.object({ type: z.literal('removePart'), serverId: id, itemId: id }).strict(),
  z.object({ type: z.literal('dismantleServer'), serverId: id }).strict(),
  z.object({ type: z.literal('setServerPower'), serverId: id, on: z.boolean() }).strict(),
  z
    .object({
      type: z.literal('assignModel'),
      serverId: id,
      modelId: id.nullable(),
      service: z.enum(SERVICE_IDS).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal('setPrice'),
      price: z.number().min(0.01).max(1000),
      service: z.enum(SERVICE_IDS).optional(),
    })
    .strict(),
  z.object({ type: z.literal('replaceFuse'), siteId: id }).strict(),
  z.object({ type: z.literal('startResearch'), nodeId: id }).strict(),
  z.object({ type: z.literal('cancelResearch'), nodeId: id }).strict(),
  z.object({ type: z.literal('setTrainingReserve'), ratio: z.number().min(0).max(1) }).strict(),
  z.object({ type: z.literal('chooseEventOption'), instanceId: id, optionId: id }).strict(),
  z.object({ type: z.literal('buyUpgrade'), siteId: id, upgradeId: id }).strict(),
  z
    .object({ type: z.literal('takeLoan'), amount: z.number().int().min(100).max(100_000_000) })
    .strict(),
  z
    .object({ type: z.literal('repayLoan'), amount: z.number().int().min(1).max(100_000_000) })
    .strict(),
  z
    .object({
      type: z.literal('setStaff'),
      role: z.enum(STAFF_ROLES),
      count: z.number().int().min(0).max(500),
    })
    .strict(),
  z.object({ type: z.literal('openSite'), siteType: id }).strict(),
  z.object({ type: z.literal('buildSite'), siteType: id, regionId: id }).strict(),
  z.object({ type: z.literal('rentRack'), siteId: id }).strict(),
  z.object({ type: z.literal('returnRack'), siteId: id, rackId: id }).strict(),
  z.object({ type: z.literal('closeSite'), siteId: id }).strict(),
  z.object({ type: z.literal('moveServer'), serverId: id, toRackId: id }).strict(),
  z
    .object({
      type: z.literal('saveBlueprint'),
      serverId: id,
      name: z.string().trim().min(1).max(30),
    })
    .strict(),
  z.object({ type: z.literal('deleteBlueprint'), blueprintId: id }).strict(),
  z
    .object({
      type: z.literal('orderBlueprint'),
      blueprintId: id,
      siteId: id,
      count: z.number().int().min(1).max(20),
      autoStart: z.boolean(),
    })
    .strict(),
  z.object({ type: z.literal('cancelBuildOrder'), orderId: id }).strict(),
  z.object({ type: z.literal('acceptContract'), offerId: id }).strict(),
  z.object({ type: z.literal('declineContract'), offerId: id }).strict(),
  z.object({ type: z.literal('cancelContract'), contractId: id }).strict(),
  z.object({ type: z.literal('acknowledgeVictory') }).strict(),
]);
export type Action = z.infer<typeof Action>;

export type ActionResult =
  { ok: true } | { ok: false; code: ActionError; params?: Record<string, string | number> };

export type ActionError =
  | 'unknown_company'
  | 'unknown_component'
  | 'not_available'
  | 'out_of_stock'
  | 'not_enough_money'
  | 'unknown_item'
  | 'not_a_chassis'
  | 'unknown_rack'
  | 'rack_full'
  | 'unknown_server'
  | 'server_running'
  | 'server_not_empty'
  | 'slot_full'
  | 'cannot_install'
  | 'server_incomplete'
  | 'fuse_blown'
  | 'fuse_ok'
  | 'unknown_site'
  | 'site_too_hot'
  | 'unknown_model'
  | 'model_too_big'
  | 'unknown_research'
  | 'research_done'
  | 'research_already'
  | 'research_locked'
  | 'not_enough_data'
  | 'no_event'
  | 'option_locked'
  | 'unknown_upgrade'
  | 'upgrade_owned'
  | 'upgrade_locked'
  | 'bankrupt'
  | 'loan_limit'
  | 'no_debt'
  | 'unknown_role'
  | 'site_power_exceeded'
  | 'site_open'
  | 'not_colocation'
  | 'max_racks'
  | 'rack_not_empty'
  | 'site_not_empty'
  | 'last_site'
  | 'unknown_blueprint'
  | 'too_many_blueprints'
  | 'too_many_orders'
  | 'no_technician'
  | 'unknown_order'
  | 'service_locked'
  | 'unknown_contract'
  | 'site_not_ready'
  | 'region_locked'
  | 'too_many_contracts'
  | 'model_wrong_service';

/** Delivery time in hours: supply shock (event #12) and the company's own deals. */
export function leadTime(state: WorldState, c: Company, hours: number): number {
  const shock =
    state.market.shock && state.market.shock.until > state.tick ? state.market.shock : null;
  return Math.max(1, Math.round(hours * (shock?.lead_mul ?? 1) * modMul(c, 'lead_time')));
}

const fail = (code: ActionError, params?: Record<string, string | number>): ActionResult =>
  params ? { ok: false, code, params } : { ok: false, code };
const OK: ActionResult = { ok: true };

function findServer(company: Company, serverId: string): { site: Site; server: Server } | null {
  for (const site of company.sites) {
    for (const rack of site.racks) {
      const server = rack.servers.find((s) => s.id === serverId);
      if (server) return { site, server };
    }
  }
  return null;
}

function takeItem(company: Company, itemId: string): Item | null {
  const i = company.inventory.findIndex((x) => x.id === itemId);
  return i < 0 ? null : company.inventory.splice(i, 1)[0]!;
}

/**
 * Maximum load of a site on its grid connection, W: all running servers (plus
 * `extra`) at full load, including cooling overhead (PUE). Same basis as the bill.
 */
export function siteMaxPowerW(site: Site, cat: Catalog, extra?: Server): number {
  const idle = cat.config.economy.server_rules.idle_power_ratio;
  let w = 0;
  for (const rack of site.racks) {
    for (const s of rack.servers) {
      if (s.on || s === extra) w += wallPowerW(serverStats(s, cat), 1, idle);
    }
  }
  return w * siteSpec(site, cat).pue;
}

/**
 * Applies one action for one company. Mutates the state. Deterministic.
 * Returns an error code (for a UI text) when the action is not allowed.
 */
export function applyAction(
  state: WorldState,
  companyId: string,
  action: Action,
  config: GameConfig,
): ActionResult {
  const cat = catalog(config);
  const company = state.companies[companyId];
  if (!company) return fail('unknown_company');
  if (company.status === 'bankrupt') return fail('bankrupt');

  switch (action.type) {
    case 'buyComponent': {
      const def = config.hardware.components.find((c) => c.id === action.componentId);
      const market = state.market.hardware[action.componentId];
      if (!def || !market) return fail('unknown_component');
      if (def.available_from_phase > company.phase) {
        return fail('not_available', { phase: def.available_from_phase });
      }
      if (market.stock < action.quantity) return fail('out_of_stock', { stock: market.stock });
      const cost =
        Math.round(market.price * modMul(company, 'hardware_price') * action.quantity * 100) / 100;
      if (company.money < cost) return fail('not_enough_money', { cost });
      company.money -= cost;
      company.today.purchases += cost;
      market.stock -= action.quantity;
      for (let i = 0; i < action.quantity; i++) {
        company.deliveries.push({
          item: { id: newId(state, 'i'), componentId: def.id, ageTicks: 0 },
          arrivesAt: state.tick + leadTime(state, company, def.lead_time_hours),
        });
      }
      return OK;
    }

    case 'assembleServer': {
      const item = company.inventory.find((x) => x.id === action.chassisItemId);
      if (!item) return fail('unknown_item');
      const chassis = cat.componentOf(item.componentId, 'chassis');
      if (!chassis) return fail('not_a_chassis');
      const rackSite = company.sites.find((s) => s.racks.some((r) => r.id === action.rackId));
      const rack = rackSite?.racks.find((r) => r.id === action.rackId);
      if (!rack || !rackSite) return fail('unknown_rack');
      if (!siteReady(rackSite, state.tick)) return fail('site_not_ready');
      const used = rack.servers.reduce(
        (sum, s) => sum + (cat.componentOf(s.chassis.componentId, 'chassis')?.height_units ?? 0),
        0,
      );
      if (used + chassis.height_units > rack.heightUnits) {
        return fail('rack_full', { free: rack.heightUnits - used });
      }
      takeItem(company, item.id);
      const n =
        company.sites.flatMap((s) => s.racks).reduce((sum, r) => sum + r.servers.length, 0) + 1;
      rack.servers.push({
        id: newId(state, 'srv'),
        name: `Server ${n}`,
        chassis: item,
        parts: [],
        on: false,
        status: 'off',
        modelId: null,
        downUntil: 0,
      });
      return OK;
    }

    case 'installPart': {
      const found = findServer(company, action.serverId);
      if (!found) return fail('unknown_server');
      if (found.server.on) return fail('server_running');
      const item = company.inventory.find((x) => x.id === action.itemId);
      if (!item) return fail('unknown_item');
      const def = cat.component(item.componentId);
      const stats = serverStats(found.server, cat);
      const count = (t: string) =>
        found.server.parts.filter((p) => cat.component(p.componentId).type === t).length;
      switch (def.type) {
        case 'chassis':
          return fail('cannot_install');
        case 'gpu':
          if (stats.gpuCount >= stats.gpuSlots) return fail('slot_full', { slots: stats.gpuSlots });
          break;
        case 'ram':
          if (stats.ramCount >= stats.ramSlots) return fail('slot_full', { slots: stats.ramSlots });
          break;
        case 'cpu':
        case 'psu':
          if (count(def.type) >= 1) return fail('slot_full', { slots: 1 });
          break;
        case 'storage':
          if (count('storage') >= 2) return fail('slot_full', { slots: 2 });
          break;
      }
      takeItem(company, item.id);
      found.server.parts.push(item);
      return OK;
    }

    case 'removePart': {
      const found = findServer(company, action.serverId);
      if (!found) return fail('unknown_server');
      if (found.server.on) return fail('server_running');
      const i = found.server.parts.findIndex((p) => p.id === action.itemId);
      if (i < 0) return fail('unknown_item');
      company.inventory.push(found.server.parts.splice(i, 1)[0]!);
      if (
        found.server.modelId &&
        !fitsModel(
          serverStats(found.server, cat),
          cat,
          found.server.modelId,
          modMul(company, 'vram_need'),
        )
      ) {
        found.server.modelId = null;
      }
      return OK;
    }

    case 'dismantleServer': {
      const found = findServer(company, action.serverId);
      if (!found) return fail('unknown_server');
      if (found.server.on) return fail('server_running');
      if (found.server.parts.length) return fail('server_not_empty');
      for (const rack of found.site.racks) {
        const i = rack.servers.indexOf(found.server);
        if (i >= 0) rack.servers.splice(i, 1);
      }
      company.inventory.push(found.server.chassis);
      return OK;
    }

    case 'setServerPower': {
      const found = findServer(company, action.serverId);
      if (!found) return fail('unknown_server');
      const { site, server } = found;
      if (!action.on) {
        server.on = false;
        server.status = 'off';
        return OK;
      }
      if (server.on) return OK;
      const stats = serverStats(server, cat);
      if (stats.problems.length) return fail('server_incomplete', { problem: stats.problems[0]! });
      const thermal = cat.site(site.type).thermal;
      if (site.temperatureC >= thermal.critical_c) {
        return fail('site_too_hot', { temperature: Math.round(site.temperatureC) });
      }
      if (site.fuseBlown)
        return fail('fuse_blown', { cost: cat.site(site.type).fuse_replacement_cost });
      // Colocation: the provider refuses beyond the rented power budget (no fuse).
      if (cat.site(site.type).kind === 'colocation') {
        const needW = siteMaxPowerW(site, cat, server);
        const capKw = siteSpec(site, cat).powerKw;
        if (needW / 1000 > capKw) {
          return fail('site_power_exceeded', {
            needKw: +(needW / 1000).toFixed(2),
            capacityKw: capKw,
          });
        }
      }
      // Own sites: no power check on purpose: an overloaded connection blows the fuse
      // during the next hour (see tick).
      // Convenience: run the best chat model that fits, if none is chosen yet.
      const vramMul = modMul(company, 'vram_need');
      if (!server.modelId) {
        const m = defaultModel(cat, company, state.tick, stats.vramGb, vramMul);
        server.modelId = m?.id ?? null;
        server.service = null;
      }
      server.on = true;
      server.status = 'running';
      return OK;
    }

    case 'assignModel': {
      const found = findServer(company, action.serverId);
      if (!found) return fail('unknown_server');
      if (action.modelId === null) {
        found.server.modelId = null;
        found.server.service = null;
        return OK;
      }
      const m = cat.model(action.modelId);
      if (!m) return fail('unknown_model');
      if (!modelAvailable(m, company, state.tick, cat))
        return cat.isOwnModel(m.id)
          ? fail('unknown_model')
          : fail('not_available', { phase: m.available_from_phase });
      if (action.service) {
        if (!serviceAvailable(cat, company, action.service))
          return fail('service_locked', { service: action.service });
        if (modelQualityFor(cat, m, action.service, company) <= 0)
          return fail('model_wrong_service', { service: action.service });
      }
      const stats = serverStats(found.server, cat);
      const need = m.vram_gb * modMul(company, 'vram_need');
      if (stats.vramGb < need) return fail('model_too_big', { need, have: stats.vramGb });
      found.server.modelId = m.id;
      found.server.service = action.service ?? null;
      return OK;
    }

    case 'setPrice': {
      const service = action.service ?? 'chat';
      const price = Math.round(action.price * 1000) / 1000;
      if (price !== company.prices[service]) {
        company.prices[service] = price;
        company.priceLog.push({ tick: state.tick, price, service });
        if (company.priceLog.length > 50) company.priceLog.splice(0, company.priceLog.length - 50);
      }
      return OK;
    }

    case 'replaceFuse': {
      const site = company.sites.find((s) => s.id === action.siteId);
      if (!site) return fail('unknown_site');
      if (!site.fuseBlown) return fail('fuse_ok');
      const cost = cat.site(site.type).fuse_replacement_cost;
      if (company.money < cost) return fail('not_enough_money', { cost });
      company.money -= cost;
      company.today.otherCosts += cost;
      site.fuseBlown = false;
      company.log.push({ tick: state.tick, code: 'fuse_replaced', params: { cost } });
      return OK;
    }

    case 'startResearch': {
      const r = queueResearch(state, company, cat, action.nodeId);
      if (r === 'ok') return OK;
      const node = config.research.nodes.find((n) => n.id === action.nodeId);
      return fail(
        (
          {
            unknown: 'unknown_research',
            done: 'research_done',
            already: 'research_already',
            locked: 'research_locked',
            not_enough_data: 'not_enough_data',
            phase: 'not_available',
          } as const
        )[r],
        r === 'phase'
          ? { phase: node!.from_phase }
          : node
            ? { need: node.data_points, have: Math.floor(company.dataPoints) }
            : undefined,
      );
    }

    case 'cancelResearch':
      return cancelResearch(company, action.nodeId) ? OK : fail('unknown_research');

    case 'setTrainingReserve':
      company.trainingReserve = Math.round(action.ratio * 100) / 100;
      return OK;

    case 'chooseEventOption': {
      if (company.events.active?.instanceId !== action.instanceId) return fail('no_event');
      const r = resolveEvent(state, company, cat, action.optionId);
      if (r === 'ok') return OK;
      if (r === 'not_enough_money') return fail('not_enough_money');
      if (r === 'locked' || r === 'unknown_option') return fail('option_locked');
      return fail('no_event');
    }

    case 'buyUpgrade': {
      const site = company.sites.find((s) => s.id === action.siteId);
      if (!site) return fail('unknown_site');
      if (!siteReady(site, state.tick)) return fail('site_not_ready');
      const up = cat.site(site.type).upgrades.find((u) => u.id === action.upgradeId);
      if (!up) return fail('unknown_upgrade');
      if (site.upgrades.includes(up.id) || site.pendingUpgrades.some((p) => p.id === up.id)) {
        return fail('upgrade_owned');
      }
      if (up.requires_upgrade && !site.upgrades.includes(up.requires_upgrade))
        return fail('upgrade_locked');
      if (up.requires_research && !company.research.completed.includes(up.requires_research)) {
        return fail('upgrade_locked');
      }
      if (company.money < up.cost) return fail('not_enough_money', { cost: up.cost });
      company.money -= up.cost;
      company.today.otherCosts += up.cost;
      site.pendingUpgrades.push({ id: up.id, readyAt: state.tick + up.install_hours });
      return OK;
    }

    case 'takeLoan': {
      const headroom = loanHeadroom(company, cat);
      if (action.amount > headroom) return fail('loan_limit', { max: headroom });
      company.loans.push({
        id: newId(state, 'loan'),
        principal: action.amount,
        ratePerYear: Math.round(loanRate(company, cat) * 10000) / 10000,
        takenAt: state.tick,
      });
      company.money += action.amount;
      company.log.push({ tick: state.tick, code: 'loan_taken', params: { amount: action.amount } });
      return OK;
    }

    case 'repayLoan': {
      const total = debt(company);
      if (total <= 0) return fail('no_debt');
      let rest = Math.min(action.amount, total);
      if (company.money < rest) return fail('not_enough_money', { cost: rest });
      company.money -= rest;
      // Most expensive loans first.
      company.loans.sort((a, b) => b.ratePerYear - a.ratePerYear);
      for (const l of company.loans) {
        const pay = Math.min(rest, l.principal);
        l.principal -= pay;
        rest -= pay;
      }
      company.loans = company.loans.filter((l) => l.principal > 0.005);
      return OK;
    }

    case 'setStaff': {
      const r = config.staff.roles.find((x) => x.id === action.role);
      if (!r) return fail('unknown_role');
      const now = company.staff[action.role] ?? 0;
      if (action.count > now && r.from_phase > company.phase)
        return fail('not_available', { phase: r.from_phase });
      company.staff[action.role] = action.count;
      if (action.count !== now) {
        company.log.push({
          tick: state.tick,
          code: action.count > now ? 'staff_hired' : 'staff_fired',
          params: { role: action.role, count: Math.abs(action.count - now) },
        });
      }
      return OK;
    }

    case 'buildSite': {
      const def = config.sites.sites.find((x) => x.id === action.siteType);
      const b = def?.build;
      if (!def || !b) return fail('unknown_site');
      const region = config.regions.regions.find((r) => r.id === action.regionId);
      if (!region) return fail('unknown_site');
      if (b.from_phase > company.phase) return fail('not_available', { phase: b.from_phase });
      if (region.from_phase > company.phase)
        return fail('region_locked', { phase: region.from_phase });
      if (b.requires_research && !company.research.completed.includes(b.requires_research))
        return fail('research_locked');
      const cost = buildCost(cat, def.id, region.id);
      if (company.money < cost) return fail('not_enough_money', { cost });
      company.money -= cost;
      company.today.otherCosts += cost;
      const readyAt = state.tick + Math.round(b.construction_days * HOURS_PER_DAY);
      const site: Site = {
        id: newId(state, 'site'),
        type: def.id,
        regionId: region.id,
        temperatureC: def.thermal.ambient_c,
        loadKw: 0,
        fuseBlown: false,
        upgrades: [],
        pendingUpgrades: [],
        extraPowerKw: 0,
        readyAt,
        invested: cost,
        racks: [],
      };
      for (let i = 0; i < (def.hall?.initial_racks ?? 0); i++) {
        site.racks.push({
          id: newId(state, 'rack'),
          tile: hallTile(cat, def.id, i),
          heightUnits: def.hall?.rack_height_units ?? 42,
          servers: [],
        });
      }
      company.sites.push(site);
      company.log.push({
        tick: state.tick,
        code: 'site_construction',
        params: { siteType: def.id, cost, days: b.construction_days },
      });
      return OK;
    }

    case 'openSite': {
      const def = config.sites.sites.find((x) => x.id === action.siteType);
      if (!def?.colocation) return fail('not_colocation');
      if (company.sites.some((x) => x.type === def.id)) return fail('site_open');
      const co = def.colocation;
      if (co.from_phase > company.phase) return fail('not_available', { phase: co.from_phase });
      if (co.requires_research && !company.research.completed.includes(co.requires_research)) {
        return fail('research_locked');
      }
      if (company.money < co.setup_fee) return fail('not_enough_money', { cost: co.setup_fee });
      company.money -= co.setup_fee;
      company.today.otherCosts += co.setup_fee;
      company.sites.push({
        id: newId(state, 'site'),
        type: def.id,
        regionId: def.region ?? config.economy.start.region,
        temperatureC: def.thermal.ambient_c,
        loadKw: 0,
        fuseBlown: false,
        upgrades: [],
        pendingUpgrades: [],
        extraPowerKw: 0,
        racks: [],
      });
      company.log.push({
        tick: state.tick,
        code: 'site_opened',
        params: { siteType: def.id, cost: co.setup_fee },
      });
      return OK;
    }

    case 'rentRack': {
      const site = company.sites.find((x) => x.id === action.siteId);
      if (!site) return fail('unknown_site');
      const co = cat.site(site.type).colocation;
      if (!co) return fail('not_colocation');
      if (site.racks.length >= co.max_racks) return fail('max_racks', { max: co.max_racks });
      site.racks.push({
        id: newId(state, 'rack'),
        tile: colocationTile(site, cat, site.racks.length),
        heightUnits: co.rack_height_units,
        servers: [],
      });
      return OK;
    }

    case 'returnRack': {
      const site = company.sites.find((x) => x.id === action.siteId);
      if (!site) return fail('unknown_site');
      if (!cat.site(site.type).colocation) return fail('not_colocation');
      const rack = site.racks.find((r) => r.id === action.rackId);
      if (!rack) return fail('unknown_rack');
      if (rack.servers.length || company.transit.some((t) => t.toRackId === rack.id))
        return fail('rack_not_empty');
      site.racks = site.racks.filter((r) => r !== rack);
      site.racks.forEach((r, i) => (r.tile = colocationTile(site, cat, i)));
      return OK;
    }

    case 'closeSite': {
      const site = company.sites.find((x) => x.id === action.siteId);
      if (!site) return fail('unknown_site');
      if (company.sites.length <= 1) return fail('last_site');
      const busy =
        site.racks.some((r) => r.servers.length) ||
        company.transit.some((t) => t.toSiteId === site.id);
      if (busy) return fail('site_not_empty');
      // An own data centre is sold: half of what plot and building cost (M5).
      const refund = Math.round((site.invested ?? 0) * 0.5);
      company.money += refund;
      company.sites = company.sites.filter((x) => x !== site);
      company.log.push({ tick: state.tick, code: 'site_closed', params: { siteType: site.type } });
      return OK;
    }

    case 'moveServer': {
      const found = findServer(company, action.serverId);
      if (!found) return fail('unknown_server');
      if (found.server.on) return fail('server_running');
      const target = company.sites.find((x) => x.racks.some((r) => r.id === action.toRackId));
      if (!target) return fail('unknown_rack');
      if (!siteReady(target, state.tick)) return fail('site_not_ready');
      const heOf = (x: Server) =>
        cat.componentOf(x.chassis.componentId, 'chassis')?.height_units ?? 0;
      const incoming = company.transit
        .filter((t) => t.toRackId === action.toRackId)
        .reduce((a, t) => a + heOf(t.server), 0);
      const free = rackFreeHe(target, action.toRackId, cat, incoming);
      if (free < heOf(found.server)) return fail('rack_full', { free: Math.max(0, free) });
      for (const rack of found.site.racks)
        rack.servers = rack.servers.filter((x) => x !== found.server);
      const mv = config.economy.moving;
      const hours = target === found.site ? mv.same_site_hours : mv.between_sites_hours;
      company.transit.push({
        server: found.server,
        toSiteId: target.id,
        toRackId: action.toRackId,
        arrivesAt: state.tick + hours,
      });
      return OK;
    }

    case 'saveBlueprint': {
      const found = findServer(company, action.serverId);
      if (!found) return fail('unknown_server');
      if (company.blueprints.length >= MAX_BLUEPRINTS)
        return fail('too_many_blueprints', { max: MAX_BLUEPRINTS });
      const stats = serverStats(found.server, cat);
      if (stats.problems.length) return fail('server_incomplete', { problem: stats.problems[0]! });
      company.blueprints.push({
        id: newId(state, 'bp'),
        name: action.name.trim(),
        chassis: found.server.chassis.componentId,
        parts: found.server.parts.map((p) => p.componentId),
        modelId: found.server.modelId,
      });
      return OK;
    }

    case 'deleteBlueprint': {
      const n = company.blueprints.length;
      company.blueprints = company.blueprints.filter((b) => b.id !== action.blueprintId);
      return company.blueprints.length < n ? OK : fail('unknown_blueprint');
    }

    case 'orderBlueprint': {
      const bp = company.blueprints.find((b) => b.id === action.blueprintId);
      if (!bp) return fail('unknown_blueprint');
      const site = company.sites.find((x) => x.id === action.siteId);
      if (!site) return fail('unknown_site');
      if (staffCount(company, 'technician') < 1) return fail('no_technician');
      if (company.buildOrders.length >= MAX_BUILD_ORDERS)
        return fail('too_many_orders', { max: MAX_BUILD_ORDERS });
      // Everything or nothing: check phase, stock and money for all parts first.
      const need = new Map<string, number>();
      for (const cid of [bp.chassis, ...bp.parts])
        need.set(cid, (need.get(cid) ?? 0) + action.count);
      let cost = 0;
      for (const [cid, qty] of need) {
        const def = config.hardware.components.find((c) => c.id === cid);
        const market = state.market.hardware[cid];
        if (!def || !market) return fail('unknown_component');
        if (def.available_from_phase > company.phase)
          return fail('not_available', { phase: def.available_from_phase });
        if (market.stock < qty)
          return fail('out_of_stock', { stock: market.stock, componentId: cid });
        cost += market.price * modMul(company, 'hardware_price') * qty;
      }
      cost = Math.round(cost * 100) / 100;
      if (company.money < cost) return fail('not_enough_money', { cost });
      company.money -= cost;
      company.today.purchases += cost;
      const orderId = newId(state, 'bo');
      for (const [cid, qty] of need) {
        const def = config.hardware.components.find((c) => c.id === cid)!;
        state.market.hardware[cid]!.stock -= qty;
        for (let i = 0; i < qty; i++) {
          company.deliveries.push({
            item: { id: newId(state, 'i'), componentId: cid, ageTicks: 0 },
            arrivesAt: state.tick + leadTime(state, company, def.lead_time_hours),
            orderId,
          });
        }
      }
      company.buildOrders.push({
        id: orderId,
        name: bp.name,
        chassis: bp.chassis,
        parts: [...bp.parts],
        modelId: bp.modelId,
        siteId: site.id,
        remaining: action.count,
        total: action.count,
        autoStart: action.autoStart,
        items: [],
        progress: 0,
        blocked: false,
      });
      company.log.push({
        tick: state.tick,
        code: 'build_ordered',
        params: { name: bp.name, count: action.count, cost },
      });
      return OK;
    }

    case 'cancelBuildOrder': {
      const o = company.buildOrders.find((x) => x.id === action.orderId);
      if (!o) return fail('unknown_order');
      cancelOrder(company, o);
      return OK;
    }

    case 'acceptContract': {
      const offer = company.contracts.offers.find((o) => o.id === action.offerId);
      if (!offer || offer.expiresAt <= state.tick) return fail('unknown_contract');
      const max = config.contracts.max_active;
      if (company.contracts.active.length >= max) return fail('too_many_contracts', { max });
      company.contracts.offers = company.contracts.offers.filter((o) => o !== offer);
      company.contracts.active.push({
        ...offer,
        startedAt: state.tick,
        endsAt: state.tick + offer.days * HOURS_PER_DAY,
        dayNeed: 0,
        dayServed: 0,
        breaches: 0,
        ceDone: 0,
      });
      company.log.push({
        tick: state.tick,
        code: 'contract_accepted',
        params: { customer: offer.customer },
      });
      return OK;
    }

    case 'declineContract': {
      const n = company.contracts.offers.length;
      company.contracts.offers = company.contracts.offers.filter((o) => o.id !== action.offerId);
      return company.contracts.offers.length < n ? OK : fail('unknown_contract');
    }

    case 'cancelContract': {
      const ct = company.contracts.active.find((x) => x.id === action.contractId);
      if (!ct) return fail('unknown_contract');
      // Service: some days of the fee; training: the penalty.
      const fee =
        ct.kind === 'service'
          ? Math.round((ct.feePerHour ?? 0) * HOURS_PER_DAY * config.contracts.cancel_fee_days)
          : (ct.penalty ?? 0);
      company.money -= fee;
      company.today.otherCosts += fee;
      company.today.penalties = (company.today.penalties ?? 0) + fee;
      company.contracts.active = company.contracts.active.filter((x) => x !== ct);
      company.log.push({
        tick: state.tick,
        code: 'contract_cancelled',
        params: { customer: ct.customer, fee },
      });
      return OK;
    }

    case 'acknowledgeVictory':
      // The player has seen the victory screen and plays on (endless mode).
      if (company.victory) company.victory.seen = true;
      return OK;
  }
}
