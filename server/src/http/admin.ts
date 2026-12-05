import {
  ChangePasswordRequest,
  CloseCode,
  CreateAccountRequest,
  LoginRequest,
  normalizeUsername,
  ResetPasswordRequest,
  SetLockedRequest,
  type AdminAccountRow,
  type AdminWorldRow,
  type AuditRow,
} from '@ki-firma/shared';
import { count, desc, eq, lt } from 'drizzle-orm';
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Admin } from '../auth/accounts.ts';
import type { SessionRow } from '../auth/sessions.ts';
import type { AppContext } from '../context.ts';
import { accounts, auditLog, worlds, worldSaves } from '../db/schema.ts';
import { AppError, parseBody } from '../errors.ts';
import { clientIp, cookieName, cookieOptions, createBaseApp } from './common.ts';

const iso = (ms: number | null) => (ms === null ? null : new Date(ms).toISOString());
const IdParam = z.object({ id: z.coerce.number().int().positive() });
const AuditQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  before: z.coerce.number().int().positive().optional(),
});

export async function buildAdminApp(
  ctx: AppContext,
  opts: { logger?: FastifyBaseLogger } = {},
): Promise<FastifyInstance> {
  const app = await createBaseApp({
    ctx,
    name: 'admin',
    allowedOrigin: ctx.env.ADMIN_PUBLIC_URL,
    distDir: ctx.env.ADMIN_DIST,
    ...(opts.logger && { logger: opts.logger }),
  });
  const COOKIE = cookieName(ctx, 'admin');

  function requireAdmin(req: FastifyRequest): { admin: Admin; session: SessionRow } {
    const session = ctx.adminSessions.validate(req.cookies[COOKIE]);
    const admin = session && ctx.admins.byId(session.ownerId);
    if (!session || !admin) throw new AppError(401, 'not_logged_in', 'Bitte anmelden.');
    return { admin, session };
  }

  const actor = (a: Admin) => ({ type: 'admin' as const, id: a.id, name: a.username });

  app.post(
    '/api/login',
    { config: { rateLimit: { max: 10, timeWindow: 10 * 60_000 } } },
    async (req, reply) => {
      const body = parseBody(LoginRequest, req.body);
      const ip = clientIp(req);
      let admin: Admin;
      try {
        admin = await ctx.admins.authenticate(body.username, body.password);
      } catch (err) {
        if (err instanceof AppError) {
          ctx.audit({
            actor: { type: 'anonymous' },
            action: 'admin_login_failed',
            target: normalizeUsername(body.username).slice(0, 40),
            ip,
            detail: err.code,
          });
        }
        throw err;
      }
      const token = ctx.adminSessions.create(admin.id, ip, req.headers['user-agent'] ?? null);
      ctx.audit({ actor: actor(admin), action: 'admin_login', ip });
      reply.setCookie(COOKIE, token, cookieOptions(ctx));
      return { id: admin.id, username: admin.username };
    },
  );

  app.post('/api/logout', async (req, reply) => {
    const session = ctx.adminSessions.validate(req.cookies[COOKIE], false);
    if (session) {
      ctx.adminSessions.destroyById(session.id);
      const admin = ctx.admins.byId(session.ownerId);
      if (admin) ctx.audit({ actor: actor(admin), action: 'admin_logout', ip: clientIp(req) });
    }
    reply.clearCookie(COOKIE, cookieOptions(ctx));
    return reply.status(204).send();
  });

  app.get('/api/me', async (req) => {
    const { admin } = requireAdmin(req);
    return { id: admin.id, username: admin.username };
  });

  app.post('/api/password', async (req) => {
    const { admin, session } = requireAdmin(req);
    const body = parseBody(ChangePasswordRequest, req.body);
    await ctx.admins.changePassword(admin.id, body.currentPassword, body.newPassword);
    ctx.adminSessions.destroyAllFor(admin.id, session.id);
    ctx.audit({ actor: actor(admin), action: 'admin_password_changed', ip: clientIp(req) });
    return { ok: true };
  });

  // ---- accounts ----

  const accountRow = (id: number): AdminAccountRow => {
    const a = ctx.accounts.require(id);
    return {
      id: a.id,
      username: a.username,
      displayName: a.displayName,
      mustChangePassword: a.mustChangePassword,
      isLocked: a.isLocked,
      lockedUntil: a.lockedUntil && a.lockedUntil > ctx.clock() ? iso(a.lockedUntil) : null,
      failedLogins: a.failedLogins,
      createdAt: iso(a.createdAt)!,
      lastLoginAt: iso(a.lastLoginAt),
      activeSessions: ctx.playerSessions.countActive(a.id),
      online: ctx.hub.isOnline(a.id),
    };
  };

  app.get('/api/accounts', async (req) => {
    requireAdmin(req);
    return ctx.accounts.list().map((a) => accountRow(a.id));
  });

  app.post('/api/accounts', async (req, reply) => {
    const { admin } = requireAdmin(req);
    const body = parseBody(CreateAccountRequest, req.body);
    const acc = await ctx.accounts.create(body.username, body.displayName, body.password);
    ctx.audit({
      actor: actor(admin),
      action: 'account_created',
      target: acc.username,
      ip: clientIp(req),
    });
    return reply.status(201).send(accountRow(acc.id));
  });

  app.post('/api/accounts/:id/reset-password', async (req) => {
    const { admin } = requireAdmin(req);
    const { id } = parseBody(IdParam, req.params);
    const body = parseBody(ResetPasswordRequest, req.body);
    await ctx.accounts.resetPassword(id, body.password);
    ctx.playerSessions.destroyAllFor(id);
    ctx.hub.disconnectAccount(id, CloseCode.sessionInvalid);
    const acc = ctx.accounts.require(id);
    ctx.audit({
      actor: actor(admin),
      action: 'account_password_reset',
      target: acc.username,
      ip: clientIp(req),
    });
    return accountRow(id);
  });

  app.post('/api/accounts/:id/lock', async (req) => {
    const { admin } = requireAdmin(req);
    const { id } = parseBody(IdParam, req.params);
    const { locked } = parseBody(SetLockedRequest, req.body);
    ctx.accounts.setLocked(id, locked);
    if (locked) {
      // Locked accounts are disconnected immediately (CONCEPT 4.6).
      ctx.playerSessions.destroyAllFor(id);
      ctx.hub.disconnectAccount(id, CloseCode.accountLocked);
    }
    const acc = ctx.accounts.require(id);
    ctx.audit({
      actor: actor(admin),
      action: locked ? 'account_locked' : 'account_unlocked',
      target: acc.username,
      ip: clientIp(req),
    });
    return accountRow(id);
  });

  app.post('/api/accounts/:id/logout-all', async (req) => {
    const { admin } = requireAdmin(req);
    const { id } = parseBody(IdParam, req.params);
    const acc = ctx.accounts.require(id);
    const ended = ctx.playerSessions.destroyAllFor(id);
    ctx.hub.disconnectAccount(id, CloseCode.sessionInvalid);
    ctx.audit({
      actor: actor(admin),
      action: 'account_sessions_ended',
      target: acc.username,
      ip: clientIp(req),
      detail: { sessions: ended },
    });
    return accountRow(id);
  });

  app.delete('/api/accounts/:id', async (req, reply) => {
    const { admin } = requireAdmin(req);
    const { id } = parseBody(IdParam, req.params);
    ctx.hub.disconnectAccount(id, CloseCode.sessionInvalid);
    const acc = ctx.accounts.delete(id);
    ctx.audit({
      actor: actor(admin),
      action: 'account_deleted',
      target: acc.username,
      ip: clientIp(req),
    });
    return reply.status(204).send();
  });

  // ---- worlds (read-only in M1; snapshots follow in M2) ----

  app.get('/api/worlds', async (req): Promise<AdminWorldRow[]> => {
    requireAdmin(req);
    const rows = ctx.db
      .select({
        id: worlds.id,
        name: worlds.name,
        mode: worlds.mode,
        difficulty: worlds.difficulty,
        status: worlds.status,
        ownerUsername: accounts.username,
        gameTick: worlds.gameTick,
        updatedAt: worlds.updatedAt,
      })
      .from(worlds)
      .leftJoin(accounts, eq(worlds.ownerAccountId, accounts.id))
      .orderBy(desc(worlds.updatedAt))
      .all();
    const saves = new Map(
      ctx.db
        .select({ worldId: worldSaves.worldId, n: count() })
        .from(worldSaves)
        .groupBy(worldSaves.worldId)
        .all()
        .map((r) => [r.worldId, r.n]),
    );
    return rows.map((r) => ({ ...r, saves: saves.get(r.id) ?? 0, updatedAt: iso(r.updatedAt)! }));
  });

  // ---- audit log ----

  app.get('/api/audit', async (req): Promise<AuditRow[]> => {
    requireAdmin(req);
    const q = parseBody(AuditQuery, req.query);
    return ctx.db
      .select()
      .from(auditLog)
      .where(q.before ? lt(auditLog.id, q.before) : undefined)
      .orderBy(desc(auditLog.id))
      .limit(q.limit)
      .all()
      .map((r) => ({
        id: r.id,
        at: iso(r.at)!,
        actorType: r.actorType,
        actorName: r.actorName,
        action: r.action,
        target: r.target,
        ip: r.ip,
        detail: r.detail,
      }));
  });

  // ---- system info ----

  app.get('/api/system', async (req) => {
    requireAdmin(req);
    return {
      configHash: ctx.config.hash,
      configOverrides: ctx.config.overrides,
      onlinePlayers: ctx.hub.size,
      nodeVersion: process.version,
      uptimeSeconds: Math.round(process.uptime()),
    };
  });

  return app;
}
