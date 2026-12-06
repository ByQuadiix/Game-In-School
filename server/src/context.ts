import { loadConfig, type LoadedConfig } from '@ki-firma/shared/config';
import { join } from 'node:path';
import { AccountService, AdminService } from './auth/accounts.ts';
import { createPasswordHasher, type PasswordHasher } from './auth/password.ts';
import { ADMIN_SESSION, PLAYER_SESSION, SessionStore } from './auth/sessions.ts';
import { createAudit, type Audit } from './audit.ts';
import { openDb, type Db, type DbHandle } from './db/index.ts';
import type { Env } from './env.ts';
import { ConnectionHub } from './ws/hub.ts';
import { workerHost, type HostFactory } from './worlds/host.ts';
import { WorldManager } from './worlds/manager.ts';
import { WorldStore } from './worlds/store.ts';
import type { FastifyBaseLogger } from 'fastify';

/** Everything the HTTP apps, the CLI and background jobs share. */
export interface AppContext {
  env: Env;
  dbh: DbHandle;
  db: Db;
  /** Current balancing config; replaced by "Konfig neu laden". New worlds use it. */
  config: LoadedConfig;
  hasher: PasswordHasher;
  accounts: AccountService;
  admins: AdminService;
  playerSessions: SessionStore;
  adminSessions: SessionStore;
  audit: Audit;
  hub: ConnectionHub;
  store: WorldStore;
  worlds: WorldManager;
  clock: () => number;
  close(): void;
}

const noop = () => {};
/** Placeholder until the Fastify logger exists (main.ts sets ctx.worlds.log). */
export const silentLogger = {
  level: 'silent',
  info: noop,
  warn: noop,
  error: noop,
  debug: noop,
  trace: noop,
  fatal: noop,
  silent: noop,
  child: () => silentLogger,
} as unknown as FastifyBaseLogger;

export function dbFile(env: Env): string {
  return join(env.DATA_DIR, 'game.db');
}

export function createContext(
  env: Env,
  opts: {
    dbFile?: string;
    clock?: () => number;
    worldHost?: HostFactory;
    autosaveMs?: number;
  } = {},
): AppContext {
  const clock = opts.clock ?? Date.now;
  // Config first: invalid YAML must stop the start before anything is touched.
  const config = loadConfig(env.CONFIG_DEFAULTS_DIR, env.CONFIG_DIR || undefined);
  const dbh = openDb(opts.dbFile ?? dbFile(env));
  const hasher = createPasswordHasher(env.ARGON2_MEMORY_KIB, env.ARGON2_TIME_COST);
  const hub = new ConnectionHub();
  const store = new WorldStore(dbh.db, clock);
  const ctx: AppContext = {
    env,
    dbh,
    db: dbh.db,
    config,
    hasher,
    accounts: new AccountService(dbh.db, hasher, clock),
    admins: new AdminService(dbh.db, hasher, clock),
    playerSessions: new SessionStore(dbh.sqlite, 'sessions', 'account_id', PLAYER_SESSION, clock),
    adminSessions: new SessionStore(dbh.sqlite, 'admin_sessions', 'admin_id', ADMIN_SESSION, clock),
    audit: createAudit(dbh.db, clock),
    hub,
    store,
    worlds: null as unknown as WorldManager,
    clock,
    close: () => {
      hub.closeAll();
      dbh.close();
    },
  };
  ctx.worlds = new WorldManager({
    store,
    host: opts.worldHost ?? workerHost,
    getConfig: () => ctx.config,
    log: silentLogger,
    ...(opts.autosaveMs !== undefined && { autosaveMs: opts.autosaveMs }),
  });
  return ctx;
}
