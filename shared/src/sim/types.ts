import type { RngState } from './rng.ts';

/** Bump when the stored WorldState shape changes; add a migration in migrate.ts. */
export const SCHEMA_VERSION = 2;

export type Speed = 0 | 1 | 2 | 4;
export const SPEEDS: readonly Speed[] = [0, 1, 2, 4];

export const HOURS_PER_DAY = 24;

export interface WorldSettings {
  difficulty: string;
  seed: number;
  mode: 'private' | 'shared';
  botCount: number;
}

export interface WorldState {
  schemaVersion: number;
  /** Game hours since start. */
  tick: number;
  rng: RngState;
  /** Counter for deterministic ids. */
  nextId: number;
  settings: WorldSettings;
  market: Market;
  companies: Record<string, Company>;
}

export interface Market {
  hardware: Record<string, { price: number; stock: number }>;
  /** Current demand per segment in million tokens per hour. */
  demand: Record<string, number>;
}

export type Controller =
  { kind: 'human'; accountId: number } | { kind: 'bot'; personality: string };

/** A physical component the company owns (in stock or installed). */
export interface Item {
  id: string;
  componentId: string;
  ageTicks: number;
}

export interface Delivery {
  item: Item;
  arrivesAt: number;
}

export type ServerStatus = 'off' | 'running' | 'throttled' | 'overheated';

export interface Server {
  id: string;
  name: string;
  chassis: Item;
  parts: Item[];
  on: boolean;
  status: ServerStatus;
  modelId: string | null;
}

export interface Rack {
  id: string;
  tile: [number, number];
  heightUnits: number;
  servers: Server[];
}

export interface Site {
  id: string;
  type: string;
  regionId: string;
  temperatureC: number;
  /** Last hour: electrical load at the wall incl. PUE, kW. */
  loadKw: number;
  /** The fuse blew (load above the grid connection); servers stay off until it is replaced. */
  fuseBlown: boolean;
  racks: Rack[];
}

export interface DayStats {
  day: number;
  revenue: number;
  powerCost: number;
  rent: number;
  purchases: number;
  servedMtok: number;
  wonMtok: number;
  demandMtok: number;
  /** Values at the end of the day. */
  money: number;
  reputation: number;
  capacityMtokPerHour: number;
  shares: Record<string, number>;
}

export interface LogEntry {
  tick: number;
  code: string;
  params?: Record<string, string | number>;
}

export interface Company {
  id: string;
  name: string;
  controller: Controller;
  money: number;
  reputation: number;
  sites: Site[];
  inventory: Item[];
  deliveries: Delivery[];
  service: { price: number };
  /** Market share per segment (0..1). */
  shares: Record<string, number>;
  /** Moving average of served / won demand (0..1). */
  reliability: number;
  /** Last hour, for the UI. */
  lastHour: {
    capacityMtok: number;
    wonMtok: number;
    servedMtok: number;
    revenue: number;
    cost: number;
    utilization: number;
  };
  today: DayStats;
  history: DayStats[];
  log: LogEntry[];
}

export const MAX_HISTORY_DAYS = 365;
export const MAX_LOG = 50;
