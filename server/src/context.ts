import { loadConfig, type LoadedConfig } from '@ki-firma/shared/config';
import { join } from 'node:path';
import { AccountService, AdminService } from './auth/accounts.ts';
import { createPasswordHasher, type PasswordHasher } from './auth/password.ts';
import { ADMIN_SESSION, PLAYER_SESSION, SessionStore } from './auth/sessions.ts';
import { createAudit, type Audit } from './audit.ts';
import { openDb, type Db, type DbHandle } from './db/index.ts';
import type { Env } from './env.ts';
import { ConnectionHub } from './ws/hub.ts';

/** Everything the HTTP apps, the CLI and background jobs share. */
export interface AppContext {
  env: Env;
  dbh: DbHandle;
  db: Db;
  config: LoadedConfig;
  hasher: PasswordHasher;
  accounts: AccountService;
  admins: AdminService;
  playerSessions: SessionStore;
  adminSessions: SessionStore;
  audit: Audit;
  hub: ConnectionHub;
  clock: () => number;
  close(): void;
}

export function dbFile(env: Env): string {
  return join(env.DATA_DIR, 'game.db');
}

export function createContext(
  env: Env,
  opts: { dbFile?: string; clock?: () => number } = {},
): AppContext {
  const clock = opts.clock ?? Date.now;
  // Config first: invalid YAML must stop the start before anything is touched.
  const config = loadConfig(env.CONFIG_DEFAULTS_DIR, env.CONFIG_DIR || undefined);
  const dbh = openDb(opts.dbFile ?? dbFile(env));
  const hasher = createPasswordHasher(env.ARGON2_MEMORY_KIB, env.ARGON2_TIME_COST);
  const hub = new ConnectionHub();
  return {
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
    clock,
    close: () => {
      hub.closeAll();
      dbh.close();
    },
  };
}
