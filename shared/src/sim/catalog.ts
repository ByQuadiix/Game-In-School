import type { Component, GameConfig } from '../config/schemas.ts';

type Of<T extends Component['type']> = Extract<Component, { type: T }>;
type Model = GameConfig['models']['open_weight'][number];
type Segment = GameConfig['customers']['segments'][number];
type SiteDef = GameConfig['sites']['sites'][number];
type Region = GameConfig['regions']['regions'][number];

/** Fast lookups into the config. Built once per config object and cached. */
export interface Catalog {
  config: GameConfig;
  component(id: string): Component;
  componentOf<T extends Component['type']>(id: string, type: T): Of<T> | null;
  /** Open-weight and own models (own ones with quality_min as base quality). */
  model(id: string): Model | undefined;
  /** All models, open-weight first. */
  models: Model[];
  isOwnModel(id: string): boolean;
  segments: Segment[];
  site(id: string): SiteDef;
  region(id: string): Region;
}

const cache = new WeakMap<GameConfig, Catalog>();

export function catalog(config: GameConfig): Catalog {
  let c = cache.get(config);
  if (c) return c;
  const comps = new Map(config.hardware.components.map((x) => [x.id, x]));
  const own: Model[] = config.models.own.map((o) => ({
    id: o.id,
    name: o.name,
    kind: o.kind,
    quality: o.quality_min,
    vram_gb: o.vram_gb,
    ce_per_unit: o.ce_per_unit,
    available_from_day: 0,
    available_from_phase: 1,
    market_quality_shift: 0,
    description: '',
  }));
  const allModels = [...config.models.open_weight, ...own];
  const ownIds = new Set(own.map((m) => m.id));
  const models = new Map(allModels.map((x) => [x.id, x]));
  const sites = new Map(config.sites.sites.map((x) => [x.id, x]));
  const regions = new Map(config.regions.regions.map((x) => [x.id, x]));
  const must = <T>(map: Map<string, T>, id: string, what: string): T => {
    const v = map.get(id);
    if (!v) throw new Error(`Unknown ${what} "${id}" (config changed?)`);
    return v;
  };
  c = {
    config,
    component: (id) => must(comps, id, 'component'),
    componentOf: (id, type) => {
      const v = comps.get(id);
      return v && v.type === type ? (v as never) : null;
    },
    model: (id) => models.get(id),
    models: allModels,
    isOwnModel: (id) => ownIds.has(id),
    segments: config.customers.segments,
    site: (id) => must(sites, id, 'site'),
    region: (id) => must(regions, id, 'region'),
  };
  cache.set(config, c);
  return c;
}
