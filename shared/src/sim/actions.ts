import { z } from 'zod';
import type { GameConfig } from '../config/schemas.ts';
import { catalog, type Catalog } from './catalog.ts';
import { newId } from './create.ts';
import { fitsModel, serverStats, wallPowerW } from './server.ts';
import type { Company, Item, Server, Site, WorldState } from './types.ts';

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
  z.object({ type: z.literal('assignModel'), serverId: id, modelId: id.nullable() }).strict(),
  z.object({ type: z.literal('setPrice'), price: z.number().min(0.01).max(100) }).strict(),
  z.object({ type: z.literal('replaceFuse'), siteId: id }).strict(),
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
  | 'model_too_big';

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
  return w * cat.site(site.type).pue;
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

  switch (action.type) {
    case 'buyComponent': {
      const def = config.hardware.components.find((c) => c.id === action.componentId);
      const market = state.market.hardware[action.componentId];
      if (!def || !market) return fail('unknown_component');
      if (def.available_from_phase > 1) return fail('not_available');
      if (market.stock < action.quantity) return fail('out_of_stock', { stock: market.stock });
      const cost = Math.round(market.price * action.quantity * 100) / 100;
      if (company.money < cost) return fail('not_enough_money', { cost });
      company.money -= cost;
      company.today.purchases += cost;
      market.stock -= action.quantity;
      for (let i = 0; i < action.quantity; i++) {
        company.deliveries.push({
          item: { id: newId(state, 'i'), componentId: def.id, ageTicks: 0 },
          arrivesAt: state.tick + def.lead_time_hours,
        });
      }
      return OK;
    }

    case 'assembleServer': {
      const item = company.inventory.find((x) => x.id === action.chassisItemId);
      if (!item) return fail('unknown_item');
      const chassis = cat.componentOf(item.componentId, 'chassis');
      if (!chassis) return fail('not_a_chassis');
      const rack = company.sites.flatMap((s) => s.racks).find((r) => r.id === action.rackId);
      if (!rack) return fail('unknown_rack');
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
        !fitsModel(serverStats(found.server, cat), cat, found.server.modelId)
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
      // No power check here on purpose: an overloaded connection blows the fuse
      // during the next hour (tick), see blowFuseIfOverloaded().
      // Convenience: run the first model that fits, if none is chosen yet.
      if (!server.modelId) {
        const m = config.models.open_weight.find(
          (x) => x.available_from_tick <= state.tick && stats.vramGb >= x.vram_gb,
        );
        server.modelId = m?.id ?? null;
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
        return OK;
      }
      const m = cat.model(action.modelId);
      if (!m || m.available_from_tick > state.tick) return fail('unknown_model');
      const stats = serverStats(found.server, cat);
      if (stats.vramGb < m.vram_gb)
        return fail('model_too_big', { need: m.vram_gb, have: stats.vramGb });
      found.server.modelId = m.id;
      return OK;
    }

    case 'setPrice':
      company.service.price = Math.round(action.price * 1000) / 1000;
      return OK;

    case 'replaceFuse': {
      const site = company.sites.find((s) => s.id === action.siteId);
      if (!site) return fail('unknown_site');
      if (!site.fuseBlown) return fail('fuse_ok');
      const cost = cat.site(site.type).fuse_replacement_cost;
      if (company.money < cost) return fail('not_enough_money', { cost });
      company.money -= cost;
      company.today.purchases += cost;
      site.fuseBlown = false;
      company.log.push({ tick: state.tick, code: 'fuse_replaced', params: { cost } });
      return OK;
    }
  }
}
