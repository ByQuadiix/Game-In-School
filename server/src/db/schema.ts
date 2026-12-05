import { sql } from 'drizzle-orm';
import {
  blob,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core';

// All timestamps are Unix epoch milliseconds (integer). Relational data only;
// the simulation state lives as a compressed document in world_saves (CONCEPT 9.1).

const now = sql`(CAST(unixepoch('subsec') * 1000 AS INTEGER))`;
const ts = (name: string) => integer(name, { mode: 'number' });

export const accounts = sqliteTable('accounts', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  /** Normalized (lowercase), see normalizeUsername(). */
  username: text('username').notNull().unique(),
  displayName: text('display_name').notNull(),
  passwordHash: text('password_hash').notNull(),
  mustChangePassword: integer('must_change_password', { mode: 'boolean' }).notNull().default(true),
  /** Locked by an admin (permanent until unlocked). */
  isLocked: integer('is_locked', { mode: 'boolean' }).notNull().default(false),
  failedLogins: integer('failed_logins').notNull().default(0),
  /** Temporary lock after repeated failed logins. */
  lockedUntil: ts('locked_until'),
  createdAt: ts('created_at').notNull().default(now),
  lastLoginAt: ts('last_login_at'),
});

export const sessions = sqliteTable(
  'sessions',
  {
    /** SHA-256 of the cookie token; the token itself is never stored. */
    id: text('id').primaryKey(),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    createdAt: ts('created_at').notNull(),
    lastSeenAt: ts('last_seen_at').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
  },
  (t) => [index('sessions_account_idx').on(t.accountId)],
);

export const admins = sqliteTable('admins', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  username: text('username').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  failedLogins: integer('failed_logins').notNull().default(0),
  lockedUntil: ts('locked_until'),
  createdAt: ts('created_at').notNull().default(now),
  lastLoginAt: ts('last_login_at'),
});

export const adminSessions = sqliteTable(
  'admin_sessions',
  {
    id: text('id').primaryKey(),
    adminId: integer('admin_id')
      .notNull()
      .references(() => admins.id, { onDelete: 'cascade' }),
    createdAt: ts('created_at').notNull(),
    lastSeenAt: ts('last_seen_at').notNull(),
    ip: text('ip'),
    userAgent: text('user_agent'),
  },
  (t) => [index('admin_sessions_admin_idx').on(t.adminId)],
);

export const worlds = sqliteTable('worlds', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  mode: text('mode', { enum: ['private', 'shared'] }).notNull(),
  difficulty: text('difficulty').notNull(),
  botCount: integer('bot_count').notNull(),
  /** JSON array of victory condition ids. */
  victoryConditions: text('victory_conditions').notNull(),
  configHash: text('config_hash').notNull(),
  seed: integer('seed').notNull(),
  gameTick: integer('game_tick').notNull().default(0),
  status: text('status', { enum: ['active', 'won', 'bankrupt', 'archived'] })
    .notNull()
    .default('active'),
  ownerAccountId: integer('owner_account_id').references(() => accounts.id, {
    onDelete: 'set null',
  }),
  createdAt: ts('created_at').notNull().default(now),
  updatedAt: ts('updated_at').notNull().default(now),
});

export const worldMembers = sqliteTable(
  'world_members',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    worldId: text('world_id')
      .notNull()
      .references(() => worlds.id, { onDelete: 'cascade' }),
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    companyId: text('company_id').notNull(),
    desiredSpeed: integer('desired_speed').notNull().default(1),
  },
  (t) => [uniqueIndex('world_members_world_account_uq').on(t.worldId, t.accountId)],
);

export const slots = sqliteTable(
  'slots',
  {
    accountId: integer('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    slotNo: integer('slot_no').notNull(),
    worldMemberId: integer('world_member_id').references(() => worldMembers.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [primaryKey({ columns: [t.accountId, t.slotNo] })],
);

export const worldSaves = sqliteTable(
  'world_saves',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    worldId: text('world_id')
      .notNull()
      .references(() => worlds.id, { onDelete: 'cascade' }),
    kind: text('kind', { enum: ['autosave', 'manual', 'admin'] }).notNull(),
    schemaVersion: integer('schema_version').notNull(),
    gameTick: integer('game_tick').notNull(),
    /** zstd-compressed JSON of the WorldState. */
    stateZstd: blob('state_zstd', { mode: 'buffer' }).notNull(),
    createdAt: ts('created_at').notNull().default(now),
    note: text('note'),
  },
  (t) => [index('world_saves_world_idx').on(t.worldId, t.createdAt)],
);

export const auditLog = sqliteTable(
  'audit_log',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    at: ts('at').notNull(),
    actorType: text('actor_type', { enum: ['account', 'admin', 'system', 'anonymous'] }).notNull(),
    actorId: integer('actor_id'),
    /** Kept as text so the entry stays readable after the actor is deleted. */
    actorName: text('actor_name'),
    action: text('action').notNull(),
    target: text('target'),
    ip: text('ip'),
    detail: text('detail'),
  },
  (t) => [index('audit_log_at_idx').on(t.at)],
);
