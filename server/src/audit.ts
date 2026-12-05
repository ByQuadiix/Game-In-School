import type { Db } from './db/index.ts';
import { auditLog } from './db/schema.ts';

export type AuditActor =
  | { type: 'account'; id: number; name: string }
  | { type: 'admin'; id: number; name: string }
  | { type: 'system'; name?: string }
  | { type: 'anonymous' };

export interface AuditEntry {
  actor: AuditActor;
  action: string;
  target?: string | null;
  ip?: string | null;
  detail?: string | Record<string, unknown> | null;
}

export type Audit = (entry: AuditEntry) => void;

/** Writes admin actions and logins to the audit_log table (CONCEPT 4.6). */
export function createAudit(db: Db, clock: () => number = Date.now): Audit {
  return ({ actor, action, target = null, ip = null, detail = null }) => {
    db.insert(auditLog)
      .values({
        at: clock(),
        actorType: actor.type,
        actorId: 'id' in actor ? actor.id : null,
        actorName: 'name' in actor ? (actor.name ?? null) : null,
        action,
        target,
        ip,
        detail: detail === null || typeof detail === 'string' ? detail : JSON.stringify(detail),
      })
      .run();
  };
}
