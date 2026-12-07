import type { GameConfig } from '../config/schemas.ts';
import { siteMaxPowerW } from './actions.ts';
import type { Catalog } from './catalog.ts';
import { assemblingOrders } from './builds.ts';
import { applyEffects } from './effects.ts';
import { compiled, evalExpr } from './expr.ts';
import { rngNext } from './rng.ts';
import { siteSpec } from './site.ts';
import {
  HOURS_PER_DAY,
  type ActiveEvent,
  type BuildOrder,
  type Company,
  type Server,
  type Site,
  type WorldState,
} from './types.ts';

type EventDef = GameConfig['events']['events'][number];
type OptionDef = EventDef['options'][number];

/** Variables for event conditions (see config/events.yaml). */
export function eventVars(
  state: WorldState,
  c: Company,
  cat: Catalog,
  site?: Site | null,
  server?: Server | null,
  order?: BuildOrder | null,
) {
  const servers = c.sites.flatMap((s) => s.racks.flatMap((r) => r.servers));
  const running = (s: Server) => s.on && s.downUntil <= state.tick;
  return (name: string): number | undefined => {
    switch (name) {
      case 'company.money':
        return c.money;
      case 'company.reputation':
        return c.reputation;
      case 'company.servers_running':
        return servers.filter(running).length;
      case 'company.servers_total':
        return servers.length;
      case 'company.utilization':
        return c.lastHour.utilization;
      case 'time.day':
        return Math.floor(state.tick / HOURS_PER_DAY);
      case 'time.hour':
        return state.tick % HOURS_PER_DAY;
      case 'company.technicians':
        return c.staff.technician ?? 0;
      case 'company.phase':
        return c.phase;
      case 'company.sites':
        return c.sites.length;
      case 'market.gpu_scarcity': {
        // 0 = all GPU dealers full, 1 = all empty.
        const gpus = cat.config.hardware.components.filter((x) => x.type === 'gpu');
        const empty = gpus.map(
          (g) => 1 - (state.market.hardware[g.id]?.stock ?? g.stock) / Math.max(1, g.stock),
        );
        return empty.reduce((a, b) => a + b, 0) / Math.max(1, empty.length);
      }
      case 'company.bots':
        return Object.values(state.companies).filter(
          (o) => o.controller.kind === 'bot' && o.status === 'active',
        ).length;
    }
    if (name.startsWith('staff.')) return c.staff[name.slice(6)] ?? 0;
    // region.<id>.servers: running servers of the company in that region.
    const rm = /^region\.([a-z0-9_]+)\.servers$/.exec(name);
    if (rm)
      return c.sites
        .filter((s) => s.regionId === rm[1])
        .reduce((a, s) => a + s.racks.reduce((b, r) => b + r.servers.filter(running).length, 0), 0);
    if (order) {
      if (name === 'build.remaining') return order.remaining;
      if (name === 'build.total') return order.total;
    }
    if (name.startsWith('research.')) return c.research.completed.includes(name.slice(9)) ? 1 : 0;
    if (site) {
      if (name === 'site.load_ratio')
        return siteMaxPowerW(site, cat) / 1000 / siteSpec(site, cat).powerKw;
      if (name === 'site.temperature') return site.temperatureC;
      if (name === 'site.own') return cat.site(site.type).kind === 'own' ? 1 : 0;
      // Heat of the servers (IT load) relative to the cooling capacity.
      if (name === 'site.cooling_ratio')
        return site.loadKw / siteSpec(site, cat).pue / Math.max(0.1, siteSpec(site, cat).coolingKw);
      if (name === 'site.outside_c') return cat.region(site.regionId).ambient_c;
      // Colocation providers have their own backup power: much less risk.
      if (name === 'site.grid_risk')
        return cat.region(site.regionId).grid_risk * (cat.site(site.type).kind === 'own' ? 1 : 0.2);
      if (name === 'site.servers_running')
        return site.racks.flatMap((r) => r.servers).filter(running).length;
      if (name.startsWith('site.upgrade.')) return site.upgrades.includes(name.slice(13)) ? 1 : 0;
    }
    if (server) {
      if (name === 'server.running') return running(server) ? 1 : 0;
      if (name === 'server.age_days')
        return (
          Math.max(server.chassis.ageTicks, ...server.parts.map((p) => p.ageTicks)) / HOURS_PER_DAY
        );
    }
    return undefined;
  };
}

function scopeOf(
  c: Company,
  ev: { siteId: string | null; serverId: string | null; orderId?: string | null },
) {
  const site = c.sites.find((s) => s.id === ev.siteId) ?? null;
  const server = site?.racks.flatMap((r) => r.servers).find((s) => s.id === ev.serverId) ?? null;
  const order = c.buildOrders.find((o) => o.id === ev.orderId) ?? null;
  return { site, server, order };
}

/** Options with their state for the UI and for automatic choices. */
export function eventOptions(state: WorldState, c: Company, cat: Catalog, active: ActiveEvent) {
  const def = cat.config.events.events.find((e) => e.id === active.eventId);
  if (!def) return [];
  const level = cat.config.difficulty.levels[state.settings.difficulty];
  const severity = level?.event_severity_mul ?? 1;
  const { site, server, order } = scopeOf(c, active);
  const vars = eventVars(state, c, cat, site, server, order);
  return def.options.map((o) => {
    const cost = Math.round(o.cost * severity);
    const allowed = !o.requires || !!evalExpr(compiled(o.requires), vars);
    return { option: o, cost, allowed, affordable: c.money >= cost };
  });
}

function startEvent(
  state: WorldState,
  c: Company,
  cat: Catalog,
  def: EventDef,
  site: Site | null,
  server: Server | null,
  order: BuildOrder | null = null,
): void {
  if (def.scope === 'build' && !order?.items.length) return;
  // Events about a bot competitor (#18) pick one now, so the text can name it.
  const aboutRival = def.options.some((o) => o.effects.some((e) => e.type === 'rival_campaign'));
  const bots = Object.values(state.companies).filter(
    (o) => o.controller.kind === 'bot' && o.status === 'active' && o.id !== c.id,
  );
  if (aboutRival && !bots.length) return;
  const rival = aboutRival ? bots[Math.floor(rngNext(state.rng) * bots.length)]! : null;
  // Build events concern one part of the order (e.g. the defective one).
  const part = order ? order.items[Math.floor(rngNext(state.rng) * order.items.length)]! : null;
  const level = cat.config.difficulty.levels[state.settings.difficulty];
  const hours = Math.max(1, Math.round(def.timer_hours * (level?.event_timer_mul ?? 1)));
  c.events.active = {
    instanceId: `e${state.nextId++}`,
    eventId: def.id,
    siteId: site?.id ?? null,
    serverId: server?.id ?? null,
    ...(order && { orderId: order.id, itemId: part?.id ?? null }),
    ...(rival && { rivalId: rival.id }),
    startedAt: state.tick,
    deadline: state.tick + hours,
    params: {
      ...(site && { site: cat.site(site.type).name }),
      ...(server && { server: server.name }),
      ...(order && { order: order.name }),
      ...(part && { part: cat.component(part.componentId).name }),
      ...(rival && { rival: rival.name }),
    },
  };
  c.events.lastStartedAt = state.tick;
  c.log.push({ tick: state.tick, code: 'event_started', params: { eventId: def.id } });
  // Bots answer right away (CONCEPT 8.3, A10).
  if (c.controller.kind === 'bot') resolveEvent(state, c, cat, null, true);
}

/**
 * Resolves the company's active event with an option. optionId null = the
 * default (first allowed and affordable entry of default_option).
 */
export function resolveEvent(
  state: WorldState,
  c: Company,
  cat: Catalog,
  optionId: string | null,
  auto = false,
): 'ok' | 'no_event' | 'unknown_option' | 'locked' | 'not_enough_money' {
  const active = c.events.active;
  if (!active) return 'no_event';
  const def = cat.config.events.events.find((e) => e.id === active.eventId);
  if (!def) {
    c.events.active = null;
    return 'no_event';
  }
  const opts = eventOptions(state, c, cat, active);
  let pick: (typeof opts)[number] | undefined;
  if (optionId === null) {
    pick = def.default_option
      .map((id) => opts.find((o) => o.option.id === id))
      .find((o) => o && o.allowed && o.affordable);
    pick ??= opts.find((o) => o.option.id === def.default_option.at(-1));
  } else {
    pick = opts.find((o) => o.option.id === optionId);
    if (!pick) return 'unknown_option';
    if (!pick.allowed) return 'locked';
    if (!pick.affordable) return 'not_enough_money';
  }
  if (!pick) return 'unknown_option';
  const level = cat.config.difficulty.levels[state.settings.difficulty];
  if (pick.cost > 0) {
    c.money -= pick.cost;
    c.today.otherCosts += pick.cost;
  }
  applyEffects(pick.option.effects, {
    state,
    company: c,
    cat,
    siteId: active.siteId,
    serverId: active.serverId,
    source: `event:${def.id}`,
    severity: level?.event_severity_mul ?? 1,
    eventId: def.id,
    orderId: active.orderId ?? null,
    itemId: active.itemId ?? null,
    rivalId: active.rivalId ?? null,
  });
  c.events.active = null;
  c.events.cooldowns[def.id] = state.tick + def.trigger.cooldown_days * HOURS_PER_DAY;
  c.log.push({
    tick: state.tick,
    code: 'event_resolved',
    params: { eventId: def.id, optionId: pick.option.id, auto: auto ? 1 : 0 },
  });
  return 'ok';
}

/**
 * Per tick: runs out timers (default option), fires scheduled retriggers and
 * rolls new events (CONCEPT 7.1). Returns ids of companies that got a new event.
 */
export function eventsTick(state: WorldState, cat: Catalog): string[] {
  const cfg = cat.config.events;
  const level = cat.config.difficulty.levels[state.settings.difficulty];
  const started: string[] = [];
  for (const c of Object.values(state.companies)) {
    const a = c.events.active;
    if (a && state.tick >= a.deadline) resolveEvent(state, c, cat, null, true);
    if (state.tick < cfg.grace_days * HOURS_PER_DAY) continue;

    // Retriggers (e.g. the fuse trips again) ignore cooldowns.
    if (!c.events.active) {
      const due = c.events.scheduled.findIndex((s) => s.at <= state.tick);
      if (due >= 0) {
        const s = c.events.scheduled.splice(due, 1)[0]!;
        const def = cfg.events.find((e) => e.id === s.eventId);
        const { site, server, order } = scopeOf(c, s);
        if (def && (def.scope !== 'build' || order)) {
          startEvent(state, c, cat, def, site, server, order);
          if (c.events.active) started.push(c.id);
          continue;
        }
      }
    }
    if (c.events.active) continue;
    if (state.tick - c.events.lastStartedAt < (level?.event_min_gap_days ?? 2) * HOURS_PER_DAY)
      continue;

    for (const def of cfg.events) {
      if ((c.events.cooldowns[def.id] ?? -1) > state.tick) continue;
      const scopes: { site: Site | null; server: Server | null; order?: BuildOrder }[] =
        def.scope === 'company'
          ? [{ site: null, server: null }]
          : def.scope === 'site'
            ? c.sites.map((site) => ({ site, server: null }))
            : def.scope === 'build'
              ? assemblingOrders(state, c, cat).map((order) => ({
                  site: c.sites.find((s) => s.id === order.siteId) ?? null,
                  server: null,
                  order,
                }))
              : c.sites.flatMap((site) =>
                  site.racks.flatMap((r) => r.servers.map((server) => ({ site, server }))),
                );
      const cond = compiled(def.trigger.condition);
      let fired = false;
      for (const sc of scopes) {
        const vars = eventVars(state, c, cat, sc.site, sc.server, sc.order);
        if (!evalExpr(cond, vars)) continue;
        let p = (def.trigger.chance_per_day / HOURS_PER_DAY) * (level?.event_frequency_mul ?? 1);
        if (def.trigger.chance_mul)
          p *= Math.max(0, Number(evalExpr(compiled(def.trigger.chance_mul), vars)) || 0);
        for (const pb of def.prevented_by) {
          const has = pb.research
            ? c.research.completed.includes(pb.research)
            : pb.upgrade
              ? !!sc.site?.upgrades.includes(pb.upgrade)
              : false;
          if (has) p *= pb.chance_mul;
        }
        if (rngNext(state.rng) < p) {
          startEvent(state, c, cat, def, sc.site, sc.server, sc.order ?? null);
          fired = !!c.events.active || c.controller.kind === 'bot';
          break;
        }
      }
      if (fired) {
        if (c.events.active) started.push(c.id);
        break;
      }
    }
  }
  return started;
}

/** Starts an event now (admin test button). Picks the first site/running server for the scope. */
export function forceEvent(state: WorldState, c: Company, cat: Catalog, eventId: string): boolean {
  if (c.events.active) return false;
  const def = cat.config.events.events.find((e) => e.id === eventId);
  if (!def) return false;
  const site = def.scope === 'company' ? null : (c.sites[0] ?? null);
  const server =
    def.scope === 'server'
      ? (site?.racks.flatMap((r) => r.servers).find((s) => s.on) ??
        site?.racks.flatMap((r) => r.servers)[0] ??
        null)
      : null;
  if (def.scope === 'server' && !server) return false;
  if (def.scope === 'build') {
    const order =
      assemblingOrders(state, c, cat)[0] ?? c.buildOrders.find((o) => o.items.length) ?? null;
    if (!order) return false;
    const orderSite = c.sites.find((s) => s.id === order.siteId) ?? null;
    startEvent(state, c, cat, def, orderSite, null, order);
    return !!c.events.active;
  }
  startEvent(state, c, cat, def, site, server);
  return !!c.events.active;
}

export type { OptionDef };
