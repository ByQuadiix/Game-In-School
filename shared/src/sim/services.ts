import type { GameConfig, ServiceId } from '../config/schemas.ts';
import type { Catalog } from './catalog.ts';
import { modAdd } from './modifiers.ts';
import { HOURS_PER_DAY, type Company, type Server } from './types.ts';

// Services (M4): chat, code and image, each with its own price, capacity and market.

type Model = GameConfig['models']['open_weight'][number];
type ServiceDef = GameConfig['customers']['services'][number];

/** Key of one market: segment and service, e.g. "startup/code". */
export const marketKey = (segmentId: string, service: string) => `${segmentId}/${service}`;

export function serviceDef(cat: Catalog, id: string): ServiceDef | undefined {
  return cat.config.customers.services.find((s) => s.id === id);
}

/**
 * Quality of a model for a service: full for the service it is made for, minus
 * other_service_penalty for others it can do (text models write code), 0 if it cannot.
 */
export function modelQualityFor(cat: Catalog, m: Model, service: string, c?: Company): number {
  const def = serviceDef(cat, service);
  if (!def || !def.model_kinds.includes(m.kind)) return 0;
  // Own models: the quality the training reached.
  const q = c?.ownModels?.[m.id]?.quality ?? m.quality;
  return def.model_kinds[0] === m.kind
    ? q
    : Math.max(0, q - cat.config.models.other_service_penalty);
}

/** Whether a company may run the model now (release day and phase; own: trained). */
export function modelAvailable(m: Model, c: Company, tick: number, cat?: Catalog): boolean {
  if (cat?.isOwnModel(m.id) || c.ownModels?.[m.id]) return !!c.ownModels?.[m.id];
  return tick >= m.available_from_day * HOURS_PER_DAY && c.phase >= m.available_from_phase;
}

/** Display name; own models carry the company's name. */
export function modelName(cat: Catalog, c: Company | null, id: string): string {
  return c?.ownModels?.[id]?.name ?? cat.model(id)?.name ?? id;
}

/** Whether a company may offer the service (phase). */
export function serviceAvailable(cat: Catalog, c: Company, service: string): boolean {
  const def = serviceDef(cat, service);
  return !!def && c.phase >= def.from_phase;
}

/** The service a server works for: chosen, or the one its model is made for. */
export function serverService(s: Server, cat: Catalog): ServiceId | null {
  if (!s.modelId) return null;
  if (s.service) return s.service;
  const m = cat.model(s.modelId);
  if (!m) return null;
  const svc =
    cat.config.customers.services.find((d) => d.model_kinds[0] === m.kind) ??
    cat.config.customers.services.find((d) => d.model_kinds.includes(m.kind));
  return svc?.id ?? null;
}

export const servicePrice = (c: Company, cat: Catalog, service: string): number =>
  c.prices[service] ?? serviceDef(cat, service)?.default_price ?? 1;

/** Best quality the company currently serves per service (0 if none), incl. research. */
export function serviceQualities(c: Company, cat: Catalog, tick: number): Record<string, number> {
  const q: Record<string, number> = {};
  for (const site of c.sites)
    for (const rack of site.racks)
      for (const s of rack.servers) {
        if (!s.on || s.downUntil > tick || !s.modelId) continue;
        const m = cat.model(s.modelId);
        const svc = serverService(s, cat);
        if (!m || !svc) continue;
        q[svc] = Math.max(q[svc] ?? 0, modelQualityFor(cat, m, svc, c));
      }
  const bonus = modAdd(c, 'quality');
  for (const k of Object.keys(q)) if (q[k]! > 0) q[k] = Math.max(0, Math.min(100, q[k]! + bonus));
  return q;
}

/** Best chat model the company may run that fits into `vramGb` (default when switching on). */
export function defaultModel(
  cat: Catalog,
  c: Company,
  tick: number,
  vramGb: number,
  vramMul: number,
): Model | undefined {
  return cat.models
    .filter(
      (x) =>
        modelAvailable(x, c, tick, cat) &&
        modelQualityFor(cat, x, 'chat', c) > 0 &&
        vramGb >= x.vram_gb * vramMul,
    )
    .sort((a, b) => modelQualityFor(cat, b, 'chat', c) - modelQualityFor(cat, a, 'chat', c))[0];
}

/** Model/service pairs a server can run now (for the model choice in the UI). */
export function modelChoices(
  cat: Catalog,
  c: Company,
  tick: number,
  vramGb: number,
  vramMul: number,
): { model: Model; service: ServiceId; quality: number; fits: boolean }[] {
  const out: { model: Model; service: ServiceId; quality: number; fits: boolean }[] = [];
  for (const m of cat.models) {
    if (!modelAvailable(m, c, tick, cat)) continue;
    for (const svc of cat.config.customers.services) {
      const q = modelQualityFor(cat, m, svc.id, c);
      if (q <= 0 || !serviceAvailable(cat, c, svc.id)) continue;
      out.push({ model: m, service: svc.id, quality: q, fits: vramGb >= m.vram_gb * vramMul });
    }
  }
  return out;
}

/** Distance between two regions on the world map. */
function regionDistance(cat: Catalog, a: string, b: string): number {
  const ra = cat.region(a).map;
  const rb = cat.region(b).map;
  return Math.hypot(ra[0] - rb[0], ra[1] - rb[1]);
}

/** Customer-weighted latency factor for customers served from these regions (raw). */
function rawLatency(cat: Catalog, regions: string[]): number {
  const l = cat.config.economy.latency;
  let f = 0;
  for (const r of cat.config.regions.regions) {
    const d = Math.min(...regions.map((x) => regionDistance(cat, r.id, x)));
    f += r.customer_share * (1 - l.max_penalty * Math.min(1, d / l.full_distance));
  }
  return f;
}

/**
 * Latency factor for a service (M5): how close the company's running servers for that service
 * are to the customers, relative to a company that only runs in the start region (= 1).
 */
export function latencyFactor(c: Company, cat: Catalog, service: string, tick: number): number {
  const regions = new Set<string>();
  for (const site of c.sites)
    for (const rack of site.racks)
      for (const s of rack.servers)
        if (s.on && s.downUntil <= tick && serverService(s, cat) === service)
          regions.add(site.regionId);
  if (!regions.size) return 1;
  return rawLatency(cat, [...regions]) / rawLatency(cat, [cat.config.economy.start.region]);
}

/** Map distance in words (UI). */
export function distanceTo(cat: Catalog, from: string, regions: string[]): number {
  return regions.length ? Math.min(...regions.map((x) => regionDistance(cat, from, x))) : Infinity;
}
