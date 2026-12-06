import { z } from 'zod';

// One Zod schema per YAML file in config/. Schemas are strict so that typos in
// keys are reported instead of silently ignored. This file is browser-safe
// (only zod); the loader in index.ts needs Node.

const id = z.string().regex(/^[a-z0-9_]+$/, 'nur a-z, 0-9 und _');
const pos = z.number().positive();
const nonneg = z.number().nonnegative();
const share = z.number().min(0).max(1);

export const EconomyConfig = z
  .object({
    slots_per_account: z.number().int().min(1).max(10),
    tick_ms_at_1x: z.number().int().min(100).max(60_000),
    days_per_month: z.number().int().min(1),
    start: z.object({ site: id, region: id, reputation: z.number().min(0).max(100) }).strict(),
    server_rules: z
      .object({
        cores_per_gpu: pos,
        ram_per_vram: nonneg,
        ram_malus: share,
        psu_headroom: share,
        idle_power_ratio: share,
      })
      .strict(),
    market: z
      .object({
        price_volatility_per_day: nonneg,
        price_min_mul: pos,
        price_max_mul: pos,
        price_reversion_per_day: share,
      })
      .strict(),
    reputation: z
      .object({ reliability_weight: share, quality_weight: share, adjust_per_day: share })
      .strict(),
    reliability_window_hours: pos,
  })
  .strict();

const DifficultyLevel = z
  .object({
    name: z.string(),
    player_start_money: nonneg,
    bot_start_money_mul: nonneg,
    bot_research_mul: nonneg,
    bot_decision_interval_hours: pos,
    bot_reaction_delay_hours: nonneg,
    bot_decision_noise: nonneg,
    bot_price_floor_mul: pos,
    bot_info_advantage: z.boolean(),
    event_frequency_mul: nonneg,
    event_severity_mul: nonneg,
    event_timer_mul: nonneg,
    pause_on_event: z.boolean(),
    bailout: z.boolean(),
    leaderboard_mul: nonneg,
  })
  .strict();

export const DifficultyConfig = z
  .object({ levels: z.record(id, DifficultyLevel), default_level: id })
  .strict();

const componentBase = {
  id,
  name: z.string().min(1),
  price: pos,
  condition: z.enum(['new', 'used']).default('new'),
  power_w: nonneg,
  stock: z.number().int().nonnegative().default(20),
  restock_per_day: nonneg.default(5),
  lead_time_hours: z.number().int().nonnegative().default(24),
  available_from_phase: z.number().int().min(1).default(1),
};

export const Component = z.discriminatedUnion('type', [
  z
    .object({ ...componentBase, type: z.literal('gpu'), ce: pos, vram_gb: pos, mtbf_days: pos })
    .strict(),
  z
    .object({ ...componentBase, type: z.literal('cpu'), cores: z.number().int().positive() })
    .strict(),
  z.object({ ...componentBase, type: z.literal('ram'), gb: pos }).strict(),
  z.object({ ...componentBase, type: z.literal('storage'), tb: pos }).strict(),
  // PSU losses come from efficiency, so its own power_w defaults to 0.
  z
    .object({
      ...componentBase,
      type: z.literal('psu'),
      power_w: nonneg.default(0),
      max_w: pos,
      efficiency: share,
    })
    .strict(),
  z
    .object({
      ...componentBase,
      type: z.literal('chassis'),
      height_units: z.number().int().positive(),
      gpu_slots: z.number().int().positive(),
      ram_slots: z.number().int().positive(),
    })
    .strict(),
]);
export type Component = z.infer<typeof Component>;
export type ComponentType = Component['type'];

export const HardwareConfig = z.object({ components: z.array(Component).min(1) }).strict();

export const ModelsConfig = z
  .object({
    open_weight: z
      .array(
        z
          .object({
            id,
            name: z.string(),
            kind: z.enum(['text', 'code', 'image', 'video', 'multimodal']),
            quality: z.number().min(0).max(100),
            vram_gb: pos,
            ce_per_mtok: pos,
            available_from_tick: z.number().int().nonnegative().default(0),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export const CustomersConfig = z
  .object({
    segments: z
      .array(
        z
          .object({
            id,
            name: z.string(),
            base_demand_mtok_per_hour: pos,
            growth_per_year: nonneg,
            min_quality: z.number().min(0).max(100),
            exponents: z
              .object({ quality: nonneg, price: nonneg, reliability: nonneg, reputation: nonneg })
              .strict(),
            reference: z.object({ price: pos, quality: pos, weight: nonneg }).strict(),
            max_shift_per_day: share,
            available_from_phase: z.number().int().min(1),
          })
          .strict(),
      )
      .min(1),
    daily_cycle: z
      .object({ amplitude: z.number().min(0).max(0.95), peak_hour: z.number().min(0).max(23) })
      .strict(),
  })
  .strict();

export const SitesConfig = z
  .object({
    sites: z
      .array(
        z
          .object({
            id,
            name: z.string(),
            size: z.tuple([z.number().int().positive(), z.number().int().positive()]),
            rent_per_month: nonneg,
            power_capacity_kw: pos,
            cooling_capacity_kw: pos,
            pue: z.number().min(1),
            fuse_replacement_cost: nonneg,
            racks: z
              .array(
                z
                  .object({
                    tile: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]),
                    height_units: z.number().int().positive(),
                  })
                  .strict(),
              )
              .min(1),
            thermal: z
              .object({
                ambient_c: z.number(),
                heat_c_per_kw: nonneg,
                overload_c_per_kw: nonneg,
                approach_per_hour: share,
                throttle_c: z.number(),
                throttle_ce_mul: share,
                critical_c: z.number(),
                shutdown_c: z.number(),
              })
              .strict(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export const RegionsConfig = z
  .object({
    regions: z.array(z.object({ id, name: z.string(), power_price_per_kwh: pos }).strict()).min(1),
  })
  .strict();

export const CONFIG_FILES = {
  economy: { file: 'economy.yaml', schema: EconomyConfig },
  difficulty: { file: 'difficulty.yaml', schema: DifficultyConfig },
  hardware: { file: 'hardware.yaml', schema: HardwareConfig },
  models: { file: 'models.yaml', schema: ModelsConfig },
  customers: { file: 'customers.yaml', schema: CustomersConfig },
  sites: { file: 'sites.yaml', schema: SitesConfig },
  regions: { file: 'regions.yaml', schema: RegionsConfig },
} as const;

export type ConfigName = keyof typeof CONFIG_FILES;
export type GameConfig = { [K in ConfigName]: z.infer<(typeof CONFIG_FILES)[K]['schema']> };

/** Checks references between files (ids exist, no duplicates). Returns problems. */
export function crossCheck(c: GameConfig): string[] {
  const problems: string[] = [];
  const dupes = (file: string, ids: string[]) => {
    const seen = new Set<string>();
    for (const i of ids) {
      if (seen.has(i)) problems.push(`${file}: id „${i}“ ist doppelt`);
      seen.add(i);
    }
  };
  dupes(
    'hardware.yaml',
    c.hardware.components.map((x) => x.id),
  );
  dupes(
    'models.yaml',
    c.models.open_weight.map((x) => x.id),
  );
  dupes(
    'customers.yaml',
    c.customers.segments.map((x) => x.id),
  );
  dupes(
    'sites.yaml',
    c.sites.sites.map((x) => x.id),
  );
  dupes(
    'regions.yaml',
    c.regions.regions.map((x) => x.id),
  );
  if (!c.sites.sites.some((s) => s.id === c.economy.start.site)) {
    problems.push(`economy.yaml: start.site „${c.economy.start.site}“ fehlt in sites.yaml`);
  }
  if (!c.regions.regions.some((r) => r.id === c.economy.start.region)) {
    problems.push(`economy.yaml: start.region „${c.economy.start.region}“ fehlt in regions.yaml`);
  }
  if (!(c.difficulty.default_level in c.difficulty.levels)) {
    problems.push(`difficulty.yaml: default_level „${c.difficulty.default_level}“ fehlt in levels`);
  }
  if (c.economy.market.price_min_mul > c.economy.market.price_max_mul) {
    problems.push('economy.yaml: market.price_min_mul ist größer als price_max_mul');
  }
  for (const site of c.sites.sites) {
    const [w, d] = site.size;
    site.racks.forEach((r, i) => {
      if (r.tile[0] >= w || r.tile[1] >= d)
        problems.push(`sites.yaml: ${site.id}.racks[${i}] liegt außerhalb der Fläche`);
    });
  }
  return problems;
}
