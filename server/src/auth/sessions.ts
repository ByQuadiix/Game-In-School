import { createHash, randomBytes } from 'node:crypto';
import type Database from 'better-sqlite3';

export interface SessionPolicy {
  idleMs: number;
  absoluteMs: number;
}

/** Players: 2 h idle, 12 h absolute. Admins: 30 min idle (CONCEPT 4.6). */
export const PLAYER_SESSION: SessionPolicy = { idleMs: 2 * 3600_000, absoluteMs: 12 * 3600_000 };
export const ADMIN_SESSION: SessionPolicy = { idleMs: 30 * 60_000, absoluteMs: 12 * 3600_000 };

/** Only refresh last_seen_at when it is older than this, to avoid a write per request. */
const TOUCH_INTERVAL_MS = 60_000;

export interface SessionRow {
  id: string;
  ownerId: number;
  createdAt: number;
  lastSeenAt: number;
}

export const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * Server-side sessions for one owner table (accounts or admins). The cookie
 * holds a random 256-bit token; the DB only stores its SHA-256.
 */
export class SessionStore {
  private readonly stmts;

  constructor(
    sqlite: Database.Database,
    private readonly table: 'sessions' | 'admin_sessions',
    private readonly ownerColumn: 'account_id' | 'admin_id',
    readonly policy: SessionPolicy,
    private readonly clock: () => number = Date.now,
  ) {
    const t = table;
    const o = ownerColumn;
    this.stmts = {
      insert: sqlite.prepare(
        `INSERT INTO ${t} (id, ${o}, created_at, last_seen_at, ip, user_agent) VALUES (?, ?, ?, ?, ?, ?)`,
      ),
      get: sqlite.prepare(
        `SELECT id, ${o} AS ownerId, created_at AS createdAt, last_seen_at AS lastSeenAt FROM ${t} WHERE id = ?`,
      ),
      touch: sqlite.prepare(`UPDATE ${t} SET last_seen_at = ? WHERE id = ?`),
      delete: sqlite.prepare(`DELETE FROM ${t} WHERE id = ?`),
      deleteOwner: sqlite.prepare(`DELETE FROM ${t} WHERE ${o} = ?`),
      deleteOwnerExcept: sqlite.prepare(`DELETE FROM ${t} WHERE ${o} = ? AND id <> ?`),
      countOwner: sqlite.prepare(
        `SELECT COUNT(*) AS n FROM ${t} WHERE ${o} = ? AND last_seen_at > ? AND created_at > ?`,
      ),
      purge: sqlite.prepare(`DELETE FROM ${t} WHERE last_seen_at <= ? OR created_at <= ?`),
    };
  }

  /** Creates a session and returns the raw token for the cookie. */
  create(ownerId: number, ip: string | null, userAgent: string | null): string {
    const token = randomBytes(32).toString('base64url');
    const now = this.clock();
    this.stmts.insert.run(
      hashToken(token),
      ownerId,
      now,
      now,
      ip,
      userAgent?.slice(0, 300) ?? null,
    );
    return token;
  }

  /** Returns the live session for a token (and refreshes it), or null if missing/expired. */
  validate(token: string | undefined, touch = true): SessionRow | null {
    if (!token || token.length > 100) return null;
    const id = hashToken(token);
    const row = this.stmts.get.get(id) as SessionRow | undefined;
    if (!row) return null;
    const now = this.clock();
    if (now - row.lastSeenAt > this.policy.idleMs || now - row.createdAt > this.policy.absoluteMs) {
      this.stmts.delete.run(id);
      return null;
    }
    if (touch && now - row.lastSeenAt > TOUCH_INTERVAL_MS) {
      this.stmts.touch.run(now, id);
      row.lastSeenAt = now;
    }
    return row;
  }

  destroy(token: string | undefined): void {
    if (token) this.stmts.delete.run(hashToken(token));
  }

  destroyById(id: string): void {
    this.stmts.delete.run(id);
  }

  /** Ends all sessions of an owner, optionally keeping one (e.g. after a password change). */
  destroyAllFor(ownerId: number, exceptId?: string): number {
    return (
      exceptId
        ? this.stmts.deleteOwnerExcept.run(ownerId, exceptId)
        : this.stmts.deleteOwner.run(ownerId)
    ).changes;
  }

  countActive(ownerId: number): number {
    const now = this.clock();
    const r = this.stmts.countOwner.get(
      ownerId,
      now - this.policy.idleMs,
      now - this.policy.absoluteMs,
    ) as { n: number };
    return r.n;
  }

  purgeExpired(): number {
    const now = this.clock();
    return this.stmts.purge.run(now - this.policy.idleMs, now - this.policy.absoluteMs).changes;
  }
}
