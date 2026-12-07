import type { GameConfig, VictoryKind } from '../config/schemas.ts';
import { marketKey } from './services.ts';
import { catalog } from './catalog.ts';
import { seedRng } from './rng.ts';
import {
  SCHEMA_VERSION,
  type Company,
  type Controller,
  type DayStats,
  type WorldState,
} from './types.ts';

export interface NewCompany {
  name: string;
  controller: Controller;
}

export interface NewWorld {
  seed: number;
  difficulty: string;
  mode?: 'private' | 'shared';
  /** Victory conditions (M6); default: endless. */
  victory?: VictoryKind[];
  companies: NewCompany[];
}

export function emptyDay(day: number, money: number, reputation: number): DayStats {
  return {
    day,
    revenue: 0,
    powerCost: 0,
    rent: 0,
    purchases: 0,
    otherCosts: 0,
    servedMtok: 0,
    wonMtok: 0,
    demandMtok: 0,
    money,
    reputation,
    capacityMtokPerHour: 0,
    shares: {},
  };
}

/** Next deterministic id, e.g. "s12". */
export function newId(state: WorldState, prefix: string): string {
  return `${prefix}${state.nextId++}`;
}

export function createWorld(config: GameConfig, opts: NewWorld): WorldState {
  const cat = catalog(config);
  const level = config.difficulty.levels[opts.difficulty];
  if (!level) throw new Error(`Unknown difficulty "${opts.difficulty}"`);

  const state: WorldState = {
    schemaVersion: SCHEMA_VERSION,
    tick: 0,
    rng: seedRng(opts.seed),
    nextId: 1,
    settings: {
      difficulty: opts.difficulty,
      seed: opts.seed,
      mode: opts.mode ?? 'private',
      botCount: opts.companies.filter((c) => c.controller.kind === 'bot').length,
      victory: opts.victory?.length ? [...new Set(opts.victory)] : ['endless'],
    },
    market: {
      hardware: Object.fromEntries(
        config.hardware.components.map((c) => [c.id, { price: c.price, stock: c.stock }]),
      ),
      demand: Object.fromEntries(
        cat.segments.flatMap((s) =>
          Object.entries(s.demand).map(([svc, d]) => [marketKey(s.id, svc), d]),
        ),
      ),
    },
    companies: {},
  };

  const start = config.economy.start;
  const siteDef = cat.site(start.site);
  for (const nc of opts.companies) {
    const id = newId(state, 'c');
    const bot =
      nc.controller.kind === 'bot'
        ? config.bots.personalities.find(
            (p) => p.id === (nc.controller as { personality: string }).personality,
          )
        : undefined;
    const money = level.player_start_money * (bot ? level.bot_start_money_mul : 1);
    // Start at the reference price of the first segment that buys the service
    // (bots: their own start price).
    const prices = Object.fromEntries(
      config.customers.services.map((svc) => {
        const ref =
          cat.segments.find((s) => svc.id in s.reference.price)?.reference.price[svc.id] ??
          svc.default_price;
        return [svc.id, Math.round(ref * (bot?.base_price_mul ?? 1) * 100) / 100];
      }),
    );
    const company: Company = {
      id,
      name: nc.name,
      controller: nc.controller,
      money,
      reputation: start.reputation,
      sites: [
        {
          id: newId(state, 'site'),
          type: siteDef.id,
          regionId: start.region,
          temperatureC: siteDef.thermal.ambient_c,
          loadKw: 0,
          fuseBlown: false,
          upgrades: [],
          pendingUpgrades: [],
          extraPowerKw: 0,
          racks: siteDef.racks.map((r) => ({
            id: newId(state, 'rack'),
            tile: [r.tile[0], r.tile[1]],
            heightUnits: r.height_units,
            servers: [],
          })),
        },
      ],
      inventory: [],
      deliveries: [],
      prices,
      priceLog: Object.entries(prices).map(([service, price]) => ({ tick: 0, price, service })),
      shares: Object.fromEntries(
        cat.segments.flatMap((s) => Object.keys(s.demand).map((svc) => [marketKey(s.id, svc), 0])),
      ),
      reliability: 1,
      lastHour: {
        capacityMtok: 0,
        wonMtok: 0,
        servedMtok: 0,
        revenue: 0,
        cost: 0,
        utilization: 0,
        trainingCe: 0,
        byService: {},
      },
      today: emptyDay(0, money, start.reputation),
      history: [],
      log: [{ tick: 0, code: 'company_founded', params: { name: nc.name } }],
      modifiers: [],
      research: { completed: [], active: null, queue: [] },
      transit: [],
      ownModels: {},
      blueprints: [],
      contracts: { offers: [], active: [] },
      buildOrders: [],
      staff: {},
      phase: 1,
      status: 'active',
      firmValue: money,
      loans: [],
      negativeDays: 0,
      bailoutUsed: false,
      milestones: [],
      dataPoints: 0,
      trainingReserve: 0,
      events: { active: null, cooldowns: {}, lastStartedAt: -Infinity, scheduled: [] },
    };
    state.companies[id] = company;
  }
  return state;
}
