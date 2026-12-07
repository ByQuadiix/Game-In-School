import { z } from 'zod';
import { checkExpr } from '../sim/expr.ts';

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
        scarcity_price_mul: nonneg.default(0.5),
      })
      .strict(),
    research: z.object({ founder_fp_per_hour: nonneg, data_points_per_mtok: nonneg }).strict(),
    firm_value: z
      .object({ profit_years: nonneg, depreciation_years: pos, min_residual: share })
      .strict(),
    phases: z
      .object({
        phase2_firm_value: pos,
        /** Phase 2 at the latest on this game day (fallback for players who never upgrade). */
        phase2_max_day: pos.default(150),
        /** Phase 3 (M5): this company value and the research below. */
        phase3_firm_value: pos.default(2_000_000),
        phase3_research: z.string().default('R5'),
      })
      .strict(),
    loans: z
      .object({
        limit_share_of_firm_value: nonneg,
        min_rate_per_year: nonneg,
        max_rate_per_year: nonneg,
      })
      .strict(),
    bankruptcy: z
      .object({
        days_negative: z.number().int().positive(),
        warn_after_days: z.number().int().positive(),
        bailout_money_share: nonneg,
        bailout_reputation: z.number(),
      })
      .strict(),
    moving: z.object({ between_sites_hours: nonneg, same_site_hours: nonneg }).strict(),
    reputation: z
      .object({ reliability_weight: share, quality_weight: share, adjust_per_day: share })
      .strict(),
    reliability_window_hours: pos,
    /** Victory conditions (M6, CONCEPT 5.14). */
    victory: z
      .object({
        market_leader: z.object({ share: share, days: pos }).strict(),
        technology: z.object({ research_share: share }).strict(),
      })
      .strict()
      .default({ market_leader: { share: 0.4, days: 360 }, technology: { research_share: 0.9 } }),
    /** Latency (M5): attractiveness drops by up to max_penalty at full_distance (map units). */
    latency: z
      .object({ max_penalty: share, full_distance: pos })
      .strict()
      .default({ max_penalty: 0.2, full_distance: 70 }),
  })
  .strict();

const DifficultyLevel = z
  .object({
    name: z.string(),
    description: z.string().default(''),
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
    event_min_gap_days: nonneg,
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

export const SERVICE_IDS = ['chat', 'code', 'image'] as const;
export type ServiceId = (typeof SERVICE_IDS)[number];
const serviceId = z.enum(SERVICE_IDS);
const MODEL_KINDS = ['text', 'code', 'image', 'video', 'multimodal'] as const;

export const ModelsConfig = z
  .object({
    other_service_penalty: nonneg.default(10),
    open_weight: z
      .array(
        z
          .object({
            id,
            name: z.string(),
            kind: z.enum(MODEL_KINDS),
            quality: z.number().min(0).max(100),
            vram_gb: pos,
            ce_per_unit: pos,
            available_from_day: z.number().int().nonnegative().default(0),
            available_from_phase: z.number().int().min(1).default(1),
            market_quality_shift: nonneg.default(0),
            description: z.string().default(''),
          })
          .strict(),
      )
      .min(1),
    own: z
      .array(
        z
          .object({
            id,
            name: z.string(),
            kind: z.enum(MODEL_KINDS),
            quality_min: z.number().min(0).max(100),
            quality_max: z.number().min(0).max(100),
            vram_gb: pos,
            ce_per_unit: pos,
            firm_value: nonneg.default(0),
          })
          .strict(),
      )
      .default([]),
  })
  .strict();

const perService = z.partialRecord(serviceId, pos);

export const CustomersConfig = z
  .object({
    services: z
      .array(
        z
          .object({
            id: serviceId,
            name: z.string(),
            unit: z.string(),
            model_kinds: z.array(z.enum(MODEL_KINDS)).min(1),
            default_price: pos,
            from_phase: z.number().int().min(1),
          })
          .strict(),
      )
      .min(1),
    segments: z
      .array(
        z
          .object({
            id,
            name: z.string(),
            demand: perService,
            growth_per_year: nonneg,
            min_quality: z.number().min(0).max(100),
            exponents: z
              .object({
                quality: nonneg,
                price: nonneg,
                reliability: nonneg,
                reputation: nonneg,
                /** How much the distance to the customers counts (M5, default 1). */
                latency: nonneg.default(1),
              })
              .strict(),
            reference: z.object({ price: perService, quality: pos, weight: nonneg }).strict(),
            max_shift_per_day: share,
            available_from_phase: z.number().int().min(1),
            /** Only companies with this research reach the segment (M5: Enterprise). */
            requires_research: z.string().optional(),
          })
          .strict(),
      )
      .min(1),
    /** Boom curve (M5): after boom_years every segment grows only by late_growth_per_year. */
    boom: z
      .object({ boom_years: pos, late_growth_per_year: nonneg })
      .strict()
      .default({ boom_years: 1000, late_growth_per_year: 0 }),
    daily_cycle: z
      .object({ amplitude: z.number().min(0).max(0.95), peak_hour: z.number().min(0).max(23) })
      .strict(),
  })
  .strict();

// ---- effects: shared by events and research (CONCEPT 7.3) ----

/** What a modifier changes. Site targets apply to the event's site only. */
export const MODIFIER_TARGETS = [
  'ce', // compute of all servers (mul)
  'vram_need', // VRAM a model needs (mul)
  'quality', // model quality (add)
  'attractiveness', // customer attractiveness (mul)
  'share_shift', // how fast customers switch (mul)
  'effective_price', // price customers pay (mul), e.g. promotion
  'fp_rate', // research points per hour (mul)
  'site_ce', // compute in one site (mul)
  'site_heat_c', // extra room temperature in one site (add)
  'data_points', // training data per served unit (mul)
  'hardware_price', // what the company pays for hardware (mul)
  'lead_time', // delivery time of hardware for the company (mul)
  'site_power_price', // power price in one site (mul)
] as const;
export type ModifierTarget = (typeof MODIFIER_TARGETS)[number];

export type Effect =
  | { type: 'money'; amount: number }
  | { type: 'reputation'; amount: number }
  | {
      type: 'modifier';
      target: ModifierTarget;
      op: 'mul' | 'add';
      value: number;
      duration_hours?: number | undefined;
    }
  | { type: 'downtime'; hours: number }
  | { type: 'server_down'; hours: number }
  | { type: 'site_power'; add_kw: number }
  | { type: 'chance'; p: number; then: Effect[]; else?: Effect[] | undefined }
  | { type: 'retrigger'; after_hours: number }
  | { type: 'build_delay'; hours: number }
  | { type: 'own_model'; model: string }
  | { type: 'part_cost'; part: 'gpu' | 'psu' | 'cpu'; price_mul: number }
  | {
      type: 'contract';
      template: string;
      volume_mul: number;
      days: number;
      price_mul: number;
    }
  | { type: 'staff'; role: StaffRole; add: number }
  | { type: 'rival_campaign'; price_mul: number; hours: number }
  | {
      type: 'market_shock';
      days: number;
      lead_mul: number;
      restock_mul: number;
      price_mul: number;
    }
  | { type: 'replace_part'; hours: number; price_mul: number };

export const Effect: z.ZodType<Effect> = z.lazy(() =>
  z.discriminatedUnion('type', [
    z.object({ type: z.literal('money'), amount: z.number() }).strict(),
    z.object({ type: z.literal('reputation'), amount: z.number() }).strict(),
    z
      .object({
        type: z.literal('modifier'),
        target: z.enum(MODIFIER_TARGETS),
        op: z.enum(['mul', 'add']),
        value: z.number(),
        duration_hours: z.number().positive().optional(),
      })
      .strict(),
    z.object({ type: z.literal('downtime'), hours: pos }).strict(),
    z.object({ type: z.literal('server_down'), hours: pos }).strict(),
    z.object({ type: z.literal('site_power'), add_kw: pos }).strict(),
    z
      .object({
        type: z.literal('chance'),
        p: share,
        then: z.array(Effect),
        else: z.array(Effect).optional(),
      })
      .strict(),
    z.object({ type: z.literal('retrigger'), after_hours: pos }).strict(),
    z.object({ type: z.literal('build_delay'), hours: pos }).strict(),
    z.object({ type: z.literal('own_model'), model: id }).strict(),
    z
      .object({
        type: z.literal('part_cost'),
        part: z.enum(['gpu', 'psu', 'cpu']),
        price_mul: nonneg,
      })
      .strict(),
    z
      .object({
        type: z.literal('contract'),
        template: id,
        volume_mul: pos,
        days: pos,
        price_mul: pos,
      })
      .strict(),
    z
      .object({ type: z.literal('staff'), role: z.enum(STAFF_ROLES), add: z.number().int() })
      .strict(),
    z.object({ type: z.literal('rival_campaign'), price_mul: pos, hours: pos }).strict(),
    z
      .object({
        type: z.literal('market_shock'),
        days: pos,
        lead_mul: pos,
        restock_mul: nonneg,
        price_mul: pos,
      })
      .strict(),
    z.object({ type: z.literal('replace_part'), hours: pos, price_mul: nonneg }).strict(),
  ]),
);

const expr = z.string().superRefine((src, ctx) => {
  for (const problem of checkExpr(src))
    ctx.addIssue({ code: 'custom', message: `Formel „${src}“: ${problem}` });
});

export const EventsConfig = z
  .object({
    grace_days: nonneg,
    events: z.array(
      z
        .object({
          id,
          title: z.string(),
          text: z.string(),
          scope: z.enum(['company', 'site', 'server', 'build']),
          trigger: z
            .object({
              condition: expr,
              chance_per_day: share,
              /** Optional factor on the chance, a formula like the condition (e.g. site.grid_risk). */
              chance_mul: expr.optional(),
              cooldown_days: nonneg,
            })
            .strict(),
          prevented_by: z
            .array(
              z
                .object({
                  research: z.string().optional(),
                  upgrade: id.optional(),
                  chance_mul: nonneg,
                })
                .strict(),
            )
            .default([]),
          timer_hours: pos,
          /** First option whose requirement is met is taken when the timer runs out. */
          default_option: z.array(id).min(1),
          options: z
            .array(
              z
                .object({
                  id,
                  label: z.string(),
                  description: z.string().default(''),
                  cost: nonneg.default(0),
                  requires: expr.optional(),
                  requires_text: z.string().optional(),
                  effects: z.array(Effect),
                })
                .strict(),
            )
            .min(1),
        })
        .strict(),
    ),
  })
  .strict();

export const ResearchConfig = z
  .object({
    nodes: z.array(
      z
        .object({
          id: z.string().regex(/^[A-Z][0-9]+$/, 'z. B. E1'),
          branch: z.enum(['models', 'efficiency', 'datacenter', 'hardware', 'business']),
          name: z.string(),
          description: z.string(),
          tier: z.number().int().min(1),
          kind: z.enum(['research', 'training']),
          cost_fp: pos,
          duration_days: nonneg,
          training_ce_hours: nonneg.default(0),
          from_phase: z.number().int().min(1).default(1),
          data_points: nonneg.default(0),
          requires: z.array(z.string()).default([]),
          effects: z.array(Effect),
        })
        .strict(),
    ),
  })
  .strict();

const SiteUpgrade = z
  .object({
    id,
    name: z.string(),
    description: z.string(),
    cost: nonneg,
    install_hours: z.number().int().nonnegative(),
    requires_upgrade: id.optional(),
    requires_research: z.string().optional(),
    set: z
      .object({
        power_capacity_kw: pos.optional(),
        cooling_capacity_kw: pos.optional(),
        pue: z.number().min(1).optional(),
      })
      .strict()
      .optional(),
    add_rack: z
      .object({
        tile: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]),
        height_units: z.number().int().positive(),
      })
      .strict()
      .optional(),
    /** Halls: adds this many racks in the next row (placed by the game). */
    add_racks: z.number().int().positive().optional(),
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
            kind: z.enum(['own', 'colocation']).default('own'),
            description: z.string().default(''),
            /** Region of a colocation provider (default: the start region). */
            region: id.optional(),
            size: z
              .tuple([z.number().int().positive(), z.number().int().positive()])
              .default([10, 8]),
            rent_per_month: nonneg.default(0),
            power_capacity_kw: nonneg.default(0),
            cooling_capacity_kw: pos.default(100),
            pue: z.number().min(1),
            fuse_replacement_cost: nonneg.default(0),
            upgrades: z.array(SiteUpgrade).default([]),
            racks: z
              .array(
                z
                  .object({
                    tile: z.tuple([z.number().int().nonnegative(), z.number().int().nonnegative()]),
                    height_units: z.number().int().positive(),
                  })
                  .strict(),
              )
              .default([]),
            /** Own data centre that is built on a plot in a region (M5). */
            build: z
              .object({
                cost: nonneg,
                land_factor: nonneg,
                construction_days: nonneg,
                from_phase: z.number().int().min(1),
                requires_research: z.string().optional(),
              })
              .strict()
              .optional(),
            /** Rack rows of a hall: racks_per_row racks per row, initial_racks at the start. */
            hall: z
              .object({
                racks_per_row: z.number().int().positive(),
                initial_racks: z.number().int().nonnegative(),
                rack_height_units: z.number().int().positive(),
              })
              .strict()
              .optional(),
            colocation: z
              .object({
                setup_fee: nonneg,
                from_phase: z.number().int().min(1),
                requires_research: z.string().optional(),
                rack_height_units: z.number().int().positive(),
                rack_power_kw: pos,
                rack_rent_per_month: nonneg,
                max_racks: z.number().int().positive(),
              })
              .strict()
              .optional(),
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
              .strict()
              // Colocation: the provider cools; the room only follows the outside air.
              .default({
                ambient_c: 22,
                heat_c_per_kw: 0,
                overload_c_per_kw: 0,
                approach_per_hour: 0.35,
                throttle_c: 30,
                throttle_ce_mul: 0.7,
                critical_c: 40,
                shutdown_c: 50,
              }),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export const RegionsConfig = z
  .object({
    regions: z
      .array(
        z
          .object({
            id,
            name: z.string(),
            description: z.string().default(''),
            power_price_per_kwh: pos,
            /** Chance factor for power outages (event #6). */
            grid_risk: nonneg.default(1),
            /** Outside temperature for own sites (cooling, throttling). */
            ambient_c: z.number().default(22),
            /** Added to the PUE of own sites (cold climate: cheaper cooling). */
            pue_add: z.number().default(0),
            /** Share of all customers that sit here (latency, M5). */
            customer_share: share.default(0),
            /** Price of a plot for an own data centre (M5). */
            land_price: nonneg.default(0),
            /** Reputation bonus per running own site here (green power). */
            reputation_bonus: z.number().default(0),
            from_phase: z.number().int().min(1).default(1),
            /** Position on the world map (0-100). */
            map: z.tuple([z.number(), z.number()]).default([50, 50]),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export const VICTORY_KINDS = ['market_leader', 'monopoly', 'technology', 'endless'] as const;
export type VictoryKind = (typeof VICTORY_KINDS)[number];

export const STAFF_ROLES = ['researcher', 'technician', 'sales', 'support', 'security'] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export const StaffConfig = z
  .object({
    roles: z.array(
      z
        .object({
          id: z.enum(STAFF_ROLES),
          name: z.string(),
          description: z.string(),
          salary_per_month: nonneg,
          from_phase: z.number().int().min(1),
          fp_per_hour: nonneg.optional(),
          repair_speed: nonneg.optional(),
          min_repair_share: share.optional(),
          assembly_hours: pos.optional(),
          share_shift_bonus: nonneg.optional(),
          reputation_bonus: nonneg.optional(),
          max_reputation_bonus: nonneg.optional(),
        })
        .strict(),
    ),
  })
  .strict();

const range = z.tuple([nonneg, nonneg]);

export const ContractsConfig = z
  .object({
    offer_every_days: pos,
    sales_bonus: nonneg,
    offer_valid_days: pos,
    max_offers: z.number().int().min(1),
    max_active: z.number().int().min(1),
    cancel_fee_days: nonneg,
    reputation_per_breach: z.number(),
    reputation_on_completion: z.number(),
    customers: z.array(z.string()).min(1),
    templates: z.array(
      z.discriminatedUnion('kind', [
        z
          .object({
            id,
            kind: z.literal('service'),
            service: serviceId,
            name: z.string(),
            requires_research: z.string().optional(),
            volume: range,
            days: range,
            reference_segment: id,
            price_mul: pos,
            sla: share,
            min_quality: z.number().min(0).max(100),
            penalty_fee_days: nonneg,
          })
          .strict(),
        z
          .object({
            id,
            kind: z.literal('training'),
            name: z.string(),
            requires_research: z.string().optional(),
            ce_hours: range,
            days: range,
            pay_per_ce_hour: pos,
            penalty_share: share,
          })
          .strict(),
      ]),
    ),
  })
  .strict();

export const BotsConfig = z
  .object({
    /** Default number of bots in a new world; players choose min_count..max_count. */
    count: z.number().int().min(0).max(5),
    min_count: z.number().int().min(0).max(5).default(1),
    max_count: z.number().int().min(0).max(5).default(3),
    personalities: z
      .array(
        z
          .object({
            id,
            name: z.string(),
            description: z.string(),
            undercut: pos,
            base_price_mul: pos,
            expand_at_utilization: share,
            cash_reserve: nonneg,
            gpu: id,
            gpu_fallback: id,
            research: z.array(z.string()),
            follow_competitors: z.boolean().default(true),
            min_price_mul: nonneg.default(0.5),
            models: z.array(id).min(1),
            services: z.partialRecord(serviceId, nonneg).default({ chat: 1 }),
            staff: z.partialRecord(z.enum(STAFF_ROLES), z.number().int().min(0)).default({}),
            colocation: id,
            /** Phase 3 (M5): own hall(s) in a region; loan_share of the credit line may go into it. */
            expansion: z
              .object({
                hall: id,
                region: id,
                next_hall: id.optional(),
                max_halls: z.number().int().min(1).default(1),
                loan_share: share.default(0),
                /** GPU for big 4-GPU servers in phase 3 (none: keep the normal servers). */
                gpu: id.optional(),
              })
              .strict()
              .optional(),
            /** Kopierwerk: follows the price and service mix of the strongest competitor. */
            copycat: z.boolean().default(false),
          })
          .strict(),
      )
      .min(1),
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
  events: { file: 'events.yaml', schema: EventsConfig },
  research: { file: 'research.yaml', schema: ResearchConfig },
  bots: { file: 'bots.yaml', schema: BotsConfig },
  staff: { file: 'staff.yaml', schema: StaffConfig },
  contracts: { file: 'contracts.yaml', schema: ContractsConfig },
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
  dupes('models.yaml', [
    ...c.models.open_weight.map((x) => x.id),
    ...c.models.own.map((x) => x.id),
  ]);
  const ownIds = new Set(c.models.own.map((x) => x.id));
  const ownRefs = (effects: Effect[], where: string) => {
    for (const e of effects) {
      if (e.type === 'own_model' && !ownIds.has(e.model))
        problems.push(`${where}: unbekanntes eigenes Modell „${e.model}“`);
      if (e.type === 'contract' && !c.contracts.templates.some((t) => t.id === e.template))
        problems.push(`${where}: unbekannte Vertragsvorlage „${e.template}“`);
      if (e.type === 'chance') {
        ownRefs(e.then, where);
        if (e.else) ownRefs(e.else, where);
      }
    }
  };
  for (const n of c.research.nodes) ownRefs(n.effects, `research.yaml: ${n.id}`);
  for (const ev of c.events.events)
    for (const o of ev.options) ownRefs(o.effects, `events.yaml: ${ev.id}.${o.id}`);
  dupes(
    'contracts.yaml',
    c.contracts.templates.map((t) => t.id),
  );
  for (const t of c.contracts.templates) {
    if (t.requires_research && !c.research.nodes.some((n) => n.id === t.requires_research))
      problems.push(`contracts.yaml: ${t.id}: unbekannte Forschung „${t.requires_research}“`);
    if (t.kind === 'service') {
      const seg = c.customers.segments.find((s) => s.id === t.reference_segment);
      if (!seg)
        problems.push(`contracts.yaml: ${t.id}: unbekannte Kundengruppe „${t.reference_segment}“`);
      else if (!(t.service in seg.reference.price))
        problems.push(`contracts.yaml: ${t.id}: ${seg.id} hat keinen Preis für „${t.service}“`);
    }
  }
  dupes(
    'customers.yaml services',
    c.customers.services.map((x) => x.id),
  );
  const services = new Set<string>(c.customers.services.map((x) => x.id));
  if (!services.has('chat')) problems.push('customers.yaml: der Dienst „chat“ fehlt');
  for (const seg of c.customers.segments) {
    for (const svc of Object.keys(seg.demand)) {
      if (!services.has(svc))
        problems.push(`customers.yaml: ${seg.id}: unbekannter Dienst „${svc}“ in demand`);
      if (!(svc in seg.reference.price))
        problems.push(`customers.yaml: ${seg.id}: reference.price für „${svc}“ fehlt`);
    }
  }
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
  const regionIds = new Set(c.regions.regions.map((r) => r.id));
  for (const site of c.sites.sites)
    if (site.region && !regionIds.has(site.region))
      problems.push(`sites.yaml: ${site.id}: unbekannte Region „${site.region}“`);
  const shareSum = c.regions.regions.reduce((a, r) => a + r.customer_share, 0);
  if (Math.abs(shareSum - 1) > 0.01)
    problems.push(`regions.yaml: customer_share ergibt ${shareSum.toFixed(2)} statt 1`);
  if (!c.regions.regions.some((r) => r.id === c.economy.start.region)) {
    problems.push(`economy.yaml: start.region „${c.economy.start.region}“ fehlt in regions.yaml`);
  }
  if (!(c.difficulty.default_level in c.difficulty.levels)) {
    problems.push(`difficulty.yaml: default_level „${c.difficulty.default_level}“ fehlt in levels`);
  }
  dupes(
    'events.yaml',
    c.events.events.map((x) => x.id),
  );
  dupes(
    'research.yaml',
    c.research.nodes.map((x) => x.id),
  );
  const nodes = new Set(c.research.nodes.map((n) => n.id));
  for (const n of c.research.nodes) {
    for (const r of n.requires)
      if (!nodes.has(r)) problems.push(`research.yaml: ${n.id} braucht unbekannten Knoten „${r}“`);
  }
  // No cycles in the research tree.
  const visiting = new Set<string>();
  const done = new Set<string>();
  const byId = new Map(c.research.nodes.map((n) => [n.id, n]));
  const visit = (nodeId: string): boolean => {
    if (done.has(nodeId)) return true;
    if (visiting.has(nodeId)) return false;
    visiting.add(nodeId);
    const ok = (byId.get(nodeId)?.requires ?? []).every(visit);
    visiting.delete(nodeId);
    done.add(nodeId);
    return ok;
  };
  for (const n of c.research.nodes)
    if (!visit(n.id)) problems.push(`research.yaml: Kreis in den Voraussetzungen bei ${n.id}`);
  const allUpgrades = new Set(c.sites.sites.flatMap((s) => s.upgrades.map((u) => u.id)));
  for (const site of c.sites.sites) {
    const ids = site.upgrades.map((u) => u.id);
    dupes(`sites.yaml ${site.id}.upgrades`, ids);
    for (const u of site.upgrades) {
      if (u.requires_upgrade && !ids.includes(u.requires_upgrade)) {
        problems.push(
          `sites.yaml: ${site.id}.${u.id} braucht unbekannten Ausbau „${u.requires_upgrade}“`,
        );
      }
      if (u.requires_research && !nodes.has(u.requires_research)) {
        problems.push(
          `sites.yaml: ${site.id}.${u.id} braucht unbekannte Forschung „${u.requires_research}“`,
        );
      }
    }
  }
  for (const ev of c.events.events) {
    const opts = new Set(ev.options.map((o) => o.id));
    for (const d of ev.default_option)
      if (!opts.has(d)) problems.push(`events.yaml: ${ev.id}: default_option „${d}“ gibt es nicht`);
    // The last default must always be possible.
    const last = ev.options.find((o) => o.id === ev.default_option.at(-1));
    if (last && (last.requires || last.cost > 0)) {
      problems.push(
        `events.yaml: ${ev.id}: die letzte default_option darf weder Kosten noch Voraussetzungen haben`,
      );
    }
    for (const pb of ev.prevented_by) {
      if (pb.research && !nodes.has(pb.research))
        problems.push(`events.yaml: ${ev.id}: unbekannte Forschung „${pb.research}“`);
      if (pb.upgrade && !allUpgrades.has(pb.upgrade))
        problems.push(`events.yaml: ${ev.id}: unbekannter Ausbau „${pb.upgrade}“`);
    }
  }
  dupes(
    'bots.yaml',
    c.bots.personalities.map((x) => x.id),
  );
  const comps = new Map(c.hardware.components.map((x) => [x.id, x]));
  for (const b of c.bots.personalities) {
    for (const g of [b.gpu, b.gpu_fallback]) {
      if (comps.get(g)?.type !== 'gpu')
        problems.push(`bots.yaml: ${b.id}: „${g}“ ist keine Grafikkarte aus hardware.yaml`);
    }
    for (const r of b.research)
      if (!nodes.has(r)) problems.push(`bots.yaml: ${b.id}: unbekannte Forschung „${r}“`);
    const modelIds = new Set([...c.models.open_weight, ...c.models.own].map((m) => m.id));
    for (const m of b.models)
      if (!modelIds.has(m)) problems.push(`bots.yaml: ${b.id}: unbekanntes Modell „${m}“`);
    if (!c.sites.sites.find((s) => s.id === b.colocation)?.colocation)
      problems.push(`bots.yaml: ${b.id}: „${b.colocation}“ ist kein Colocation-Anbieter`);
    if (b.expansion) {
      for (const h of [b.expansion.hall, b.expansion.next_hall].filter(Boolean) as string[])
        if (!c.sites.sites.find((s) => s.id === h)?.build)
          problems.push(`bots.yaml: ${b.id}: „${h}“ ist keine baubare Halle`);
      if (!c.regions.regions.some((r) => r.id === b.expansion!.region))
        problems.push(`bots.yaml: ${b.id}: unbekannte Region „${b.expansion.region}“`);
      if (b.expansion.gpu && comps.get(b.expansion.gpu)?.type !== 'gpu')
        problems.push(`bots.yaml: ${b.id}: „${b.expansion.gpu}“ ist keine Grafikkarte`);
    }
  }
  if (c.economy.market.price_min_mul > c.economy.market.price_max_mul) {
    problems.push('economy.yaml: market.price_min_mul ist größer als price_max_mul');
  }
  for (const site of c.sites.sites) {
    if (site.kind === 'colocation' && !site.colocation)
      problems.push(`sites.yaml: ${site.id}: kind colocation braucht einen colocation-Block`);
    if (site.colocation?.requires_research && !nodes.has(site.colocation.requires_research)) {
      problems.push(
        `sites.yaml: ${site.id}: unbekannte Forschung „${site.colocation.requires_research}“`,
      );
    }
    const [w, d] = site.size;
    site.racks.forEach((r, i) => {
      if (r.tile[0] >= w || r.tile[1] >= d)
        problems.push(`sites.yaml: ${site.id}.racks[${i}] liegt außerhalb der Fläche`);
    });
  }
  return problems;
}
