import type { Effect } from '../config/schemas.ts';
import type { Catalog } from './catalog.ts';
import { rngNext } from './rng.ts';
import { repairShare } from './staff.ts';
import { newId } from './create.ts';
import type { Company, WorldState } from './types.ts';

export interface EffectContext {
  state: WorldState;
  company: Company;
  cat: Catalog;
  /** Where it happens (event scope); null = company-wide. */
  siteId: string | null;
  serverId: string | null;
  /** E.g. "event:breaker_trip" or "research:E1". */
  source: string;
  /** Difficulty factor for costs and damage (event_severity_mul); 1 for research. */
  severity: number;
  /** For retrigger. */
  eventId?: string;
  /** Build order and part (events with scope "build"). */
  orderId?: string | null;
  itemId?: string | null;
}

/** Applies effects in order (CONCEPT 7.3: a fixed list of effect types). Deterministic. */
export function applyEffects(effects: Effect[], ctx: EffectContext): void {
  const { state, company: c } = ctx;
  for (const e of effects) {
    switch (e.type) {
      case 'money': {
        const amount = e.amount < 0 ? e.amount * ctx.severity : e.amount;
        c.money += amount;
        if (amount < 0) c.today.otherCosts += -amount;
        else c.today.revenue += amount;
        break;
      }
      case 'reputation': {
        const amount = e.amount < 0 ? e.amount * ctx.severity : e.amount;
        c.reputation = Math.max(0, Math.min(100, c.reputation + amount));
        break;
      }
      case 'modifier':
        c.modifiers.push({
          source: ctx.source,
          target: e.target,
          op: e.op,
          value: e.value,
          until: e.duration_hours ? state.tick + Math.max(1, Math.round(e.duration_hours)) : null,
          siteId: e.target.startsWith('site_') ? ctx.siteId : null,
        });
        break;
      case 'downtime': {
        // The site (or all sites) delivers no compute for the given hours.
        const sites = ctx.siteId ? [ctx.siteId] : c.sites.map((s) => s.id);
        for (const siteId of sites) {
          c.modifiers.push({
            source: ctx.source,
            target: 'site_ce',
            op: 'mul',
            value: 0,
            until: state.tick + Math.max(1, Math.round(e.hours)),
            siteId,
          });
        }
        break;
      }
      case 'server_down':
        for (const site of c.sites)
          for (const rack of site.racks)
            for (const s of rack.servers) {
              if (s.id === ctx.serverId) {
                // Technicians repair faster (CONCEPT 5.9).
                const hours = Math.max(1, Math.round(e.hours * repairShare(c, ctx.cat)));
                s.downUntil = Math.max(s.downUntil, state.tick + hours);
              }
            }
        break;
      case 'site_power': {
        const site = c.sites.find((s) => s.id === ctx.siteId) ?? c.sites[0];
        if (site) site.extraPowerKw += e.add_kw;
        break;
      }
      case 'chance':
        if (rngNext(state.rng) < e.p) applyEffects(e.then, ctx);
        else if (e.else) applyEffects(e.else, ctx);
        break;
      case 'retrigger':
        if (ctx.eventId) {
          c.events.scheduled.push({
            eventId: ctx.eventId,
            at: state.tick + Math.round(e.after_hours),
            siteId: ctx.siteId,
            serverId: ctx.serverId,
            orderId: ctx.orderId ?? null,
          });
        }
        break;
      case 'own_model': {
        // Training finished: quality between min and max, a bit of luck (CONCEPT 5.6).
        const def = ctx.cat.config.models.own.find((m) => m.id === e.model);
        if (!def) break;
        const quality = Math.round(
          def.quality_min + rngNext(state.rng) * (def.quality_max - def.quality_min),
        );
        const name = def.name.replace('{company}', c.name);
        c.ownModels[def.id] = { name, quality, trainedAt: state.tick };
        c.log.push({
          tick: state.tick,
          code: 'own_model_ready',
          params: { name, quality },
        });
        break;
      }
      case 'build_delay': {
        // Technicians need longer: the order pauses (more technicians do not help here).
        const o = c.buildOrders.find((x) => x.id === ctx.orderId);
        if (o) o.pausedUntil = Math.max(o.pausedUntil ?? 0, state.tick + Math.round(e.hours));
        break;
      }
      case 'replace_part': {
        // The defective part leaves the order; a replacement is delivered into it.
        const o = c.buildOrders.find((x) => x.id === ctx.orderId);
        const i = o ? o.items.findIndex((x) => x.id === ctx.itemId) : -1;
        if (!o || i < 0) break;
        const part = o.items.splice(i, 1)[0]!;
        const price = state.market.hardware[part.componentId]?.price ?? 0;
        const cost = Math.round(price * e.price_mul * 100) / 100;
        if (cost > 0) {
          c.money -= cost;
          c.today.purchases += cost;
        }
        c.deliveries.push({
          item: { id: newId(state, 'i'), componentId: part.componentId, ageTicks: 0 },
          arrivesAt: state.tick + Math.max(1, Math.round(e.hours)),
          orderId: o.id,
        });
        break;
      }
    }
  }
}
