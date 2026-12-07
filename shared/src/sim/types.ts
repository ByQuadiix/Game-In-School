import type { ModifierTarget, ServiceId, VictoryKind } from '../config/schemas.ts';
import type { RngState } from './rng.ts';

/** Bump when the stored WorldState shape changes; add a migration in migrate.ts. */
export const SCHEMA_VERSION = 13;

export type Speed = 0 | 1 | 2 | 4;
export const SPEEDS: readonly Speed[] = [0, 1, 2, 4];

export const HOURS_PER_DAY = 24;

export interface WorldSettings {
  difficulty: string;
  seed: number;
  mode: 'private' | 'shared';
  botCount: number;
  /** Chosen victory conditions (M6); "endless" = none, only the leaderboard. */
  victory: VictoryKind[];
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
  /** Current demand per market "segment/service" in units per hour. */
  demand: Record<string, number>;
  /** Extra reference quality per service from released open-weight models (event #16). */
  qualityShift?: Record<string, number>;
  /** World-wide supply shock (event #12): until this tick, slower restock and longer delivery. */
  shock?: { until: number; lead_mul: number; restock_mul: number; price_mul: number };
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
  /** Bought for a build order: arrives in that order's kit, not in the stock. */
  orderId?: string;
}

/** A saved server build (M4): chassis, parts and model, ordered n times at once. */
export interface Blueprint {
  id: string;
  name: string;
  chassis: string;
  parts: string[];
  modelId: string | null;
}

/** Servers from a blueprint that technicians assemble automatically. */
export interface BuildOrder {
  id: string;
  name: string;
  chassis: string;
  parts: string[];
  modelId: string | null;
  siteId: string;
  /** Servers still to assemble. */
  remaining: number;
  total: number;
  /** Switch each server on once it is assembled. */
  autoStart: boolean;
  /** Delivered components reserved for this order. */
  items: Item[];
  /** Assembly progress of the next server (0..1). */
  progress: number;
  /** Waiting for rack space (logged once). */
  blocked: boolean;
  /** Assembly paused until this tick (events: technical problems). */
  pausedUntil?: number;
}

export type ServerStatus = 'off' | 'running' | 'throttled' | 'overheated' | 'down';

export interface Server {
  id: string;
  name: string;
  chassis: Item;
  parts: Item[];
  on: boolean;
  status: ServerStatus;
  modelId: string | null;
  /** Service the server works for (M4); null/absent = the one its model is made for. */
  service?: ServiceId | null;
  /** Broken (e.g. fan failure) until this tick; no compute meanwhile. 0 = fine. */
  downUntil: number;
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
  /** Built upgrades (sites.yaml), in build order. */
  upgrades: string[];
  pendingUpgrades: { id: string; readyAt: number }[];
  /** Extra grid capacity, e.g. from the electrician in an event. */
  extraPowerKw: number;
  /** Own data centre under construction until this tick (M5); absent/0 = ready. */
  readyAt?: number;
  /** What the plot and building cost (company value, selling). */
  invested?: number;
  racks: Rack[];
}

/** A contract offer from a large customer (M4). */
export interface ContractOffer {
  id: string;
  templateId: string;
  kind: 'service' | 'training';
  customer: string;
  name: string;
  /** Service contracts: reserved units per hour, fee per hour, SLA. */
  service?: ServiceId;
  volume?: number;
  feePerHour?: number;
  sla?: number;
  minQuality?: number;
  penalty?: number;
  /** Training jobs: compute to deliver and payment. */
  ceHours?: number;
  pay?: number;
  days: number;
  expiresAt: number;
}

export interface Contract extends ContractOffer {
  startedAt: number;
  endsAt: number;
  /** Service: today's reserved and served units. */
  dayNeed: number;
  dayServed: number;
  breaches: number;
  /** Training: CE hours delivered. */
  ceDone: number;
}

export interface DayStats {
  day: number;
  revenue: number;
  powerCost: number;
  rent: number;
  purchases: number;
  /** Upgrades, fuses, event costs. */
  otherCosts: number;
  /** Loan interest. */
  interest?: number;
  /** Staff salaries (from M4). */
  salaries?: number;
  /** Units served for contracts (not in servedMtok, which counts the market). */
  contractServed?: number;
  /** Contract fees and payments (in revenue too) and penalties (M4). */
  contractRevenue?: number;
  penalties?: number;
  servedMtok: number;
  wonMtok: number;
  demandMtok: number;
  /** Values at the end of the day. */
  money: number;
  reputation: number;
  capacityMtokPerHour: number;
  shares: Record<string, number>;
  /** Served units and revenue per service (M4). */
  byService?: Record<string, { served: number; revenue: number }>;
  /** Overall market share of every company at the end of the day (public, for charts). */
  marketShares?: Record<string, number>;
}

export interface LogEntry {
  tick: number;
  code: string;
  params?: Record<string, string | number>;
}

/** A temporary or permanent change from research or events (CONCEPT 7.1). */
export interface Modifier {
  source: string;
  target: ModifierTarget;
  op: 'mul' | 'add';
  value: number;
  /** Tick at which it ends; null = permanent. */
  until: number | null;
  /** Only for site_* targets. */
  siteId: string | null;
}

export interface ActiveEvent {
  instanceId: string;
  eventId: string;
  siteId: string | null;
  serverId: string | null;
  startedAt: number;
  /** When the default option is taken automatically. */
  deadline: number;
  /** Build order and its (defective) part, for events with scope "build". */
  orderId?: string | null;
  itemId?: string | null;
  /** Bot competitor the event is about (event #18). */
  rivalId?: string | null;
  /** Names for the text placeholders. */
  params: { site?: string; server?: string; order?: string; part?: string; rival?: string };
}

export interface ResearchJob {
  nodeId: string;
  fp: number;
  ceHours: number;
  startedAt: number;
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
  /** Price per unit for each service (M4: chat, code, image). */
  prices: Record<string, number>;
  /** Price changes (public), so bots can react with a delay (CONCEPT 8.3). */
  priceLog: { tick: number; price: number; service?: string }[];
  /** Market share per market "segment/service" (0..1). */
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
    /** CE hours that went into training this hour. */
    trainingCe: number;
    /** Per service (M4). */
    byService: Record<
      string,
      { capacity: number; won: number; served: number; revenue: number; utilization: number }
    >;
  };
  today: DayStats;
  history: DayStats[];
  log: LogEntry[];
  modifiers: Modifier[];
  research: { completed: string[]; active: ResearchJob | null; queue: string[] };
  /** Servers on the way to another rack (M4: moving between sites). */
  transit: { server: Server; toSiteId: string; toRackId: string; arrivesAt: number }[];
  /** Own trained models (research effect own_model): only this company may run them. */
  ownModels: Record<string, { name: string; quality: number; trainedAt: number }>;
  blueprints: Blueprint[];
  contracts: { offers: ContractOffer[]; active: Contract[] };
  buildOrders: BuildOrder[];
  /** Staff counts per role (CONCEPT 5.9). */
  staff: Record<string, number>;
  /** Game phase (CONCEPT 5.10): 1 garage, 2 growth, ... */
  phase: number;
  status: 'active' | 'bankrupt';
  /** Company value at the end of the last day (CONCEPT 5.8). */
  firmValue: number;
  loans: { id: string; principal: number; ratePerYear: number; takenAt: number }[];
  /** Consecutive days that ended with money below zero. */
  negativeDays: number;
  bailoutUsed: boolean;
  /** Victory (M6): which condition, when, and whether the player has seen the screen. */
  victory?: { kind: VictoryKind; tick: number; seen: boolean } | null;
  /** Days in a row with a market share above the market-leader threshold. */
  leadDays?: number;
  /** Reached milestones, e.g. "garage_full" (phase 1 done, CONCEPT 5.10). */
  milestones: string[];
  /** Usage data for training (CONCEPT 5.3). */
  dataPoints: number;
  /** Share of compute reserved for a running training (0..1, CONCEPT 6.1). */
  trainingReserve: number;
  events: {
    active: ActiveEvent | null;
    cooldowns: Record<string, number>;
    lastStartedAt: number;
    scheduled: {
      eventId: string;
      at: number;
      siteId: string | null;
      serverId: string | null;
      orderId?: string | null;
    }[];
  };
}

export const MAX_HISTORY_DAYS = 365;
export const MAX_LOG = 50;
