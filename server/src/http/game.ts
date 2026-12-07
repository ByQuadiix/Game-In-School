import fastifyWebsocket from '@fastify/websocket';
import {
  ChangePasswordRequest,
  CloseCode,
  DeleteGameRequest,
  NewGameRequest,
  type SlotsResponse,
  HEARTBEAT_INTERVAL_MS,
  LoginRequest,
  MAX_MESSAGE_BYTES,
  normalizeUsername,
  parseClientMessage,
  PROTOCOL_VERSION,
  WS_PATH,
  type ServerMessage,
} from '@ki-firma/shared';
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { WebSocket } from 'ws';
import { toMe, type Account } from '../auth/accounts.ts';
import type { SessionRow } from '../auth/sessions.ts';
import type { AppContext } from '../context.ts';
import { AppError, parseBody } from '../errors.ts';
import type { Connection } from '../ws/hub.ts';
import { clientIp, cookieName, cookieOptions, createBaseApp, originAllowed } from './common.ts';

export interface GameAppOptions {
  logger?: FastifyBaseLogger;
  heartbeatMs?: number;
}

/** Max client messages per second before the connection is dropped. */
const MAX_MSGS_PER_SECOND = 20;

export async function buildGameApp(
  ctx: AppContext,
  opts: GameAppOptions = {},
): Promise<FastifyInstance> {
  const app = await createBaseApp({
    ctx,
    name: 'game',
    allowedOrigin: ctx.env.PUBLIC_URL,
    distDir: ctx.env.CLIENT_DIST,
    ...(opts.logger && { logger: opts.logger }),
  });
  const COOKIE = cookieName(ctx, 'session');

  interface Auth {
    account: Account;
    session: SessionRow;
  }

  /** Resolves the logged-in account; throws 401/403 otherwise. */
  function requireAccount(req: FastifyRequest, allowMustChange = false): Auth {
    const session = ctx.playerSessions.validate(req.cookies[COOKIE]);
    const account = session && ctx.accounts.byId(session.ownerId);
    if (!session || !account || account.isLocked) {
      if (session) ctx.playerSessions.destroyById(session.id);
      throw new AppError(401, 'not_logged_in', 'Bitte anmelden.');
    }
    if (account.mustChangePassword && !allowMustChange) {
      throw new AppError(403, 'password_change_required', 'Bitte zuerst das Passwort ändern.');
    }
    return { account, session };
  }

  app.post(
    '/api/login',
    { config: { rateLimit: { max: 10, timeWindow: 10 * 60_000 } } },
    async (req, reply) => {
      const body = parseBody(LoginRequest, req.body);
      const ip = clientIp(req);
      let account: Account;
      try {
        account = await ctx.accounts.authenticate(body.username, body.password);
      } catch (err) {
        if (err instanceof AppError) {
          ctx.audit({
            actor: { type: 'anonymous' },
            action: 'login_failed',
            target: normalizeUsername(body.username).slice(0, 40),
            ip,
            detail: err.code,
          });
        }
        throw err;
      }
      const token = ctx.playerSessions.create(account.id, ip, req.headers['user-agent'] ?? null);
      ctx.audit({
        actor: { type: 'account', id: account.id, name: account.username },
        action: 'login',
        ip,
      });
      reply.setCookie(COOKIE, token, cookieOptions(ctx));
      return toMe(account);
    },
  );

  app.post('/api/logout', async (req, reply) => {
    const token = req.cookies[COOKIE];
    const session = ctx.playerSessions.validate(token, false);
    if (session) {
      ctx.playerSessions.destroyById(session.id);
      ctx.hub.disconnectSession(session.id, CloseCode.sessionInvalid);
      const acc = ctx.accounts.byId(session.ownerId);
      ctx.audit({
        actor: acc ? { type: 'account', id: acc.id, name: acc.username } : { type: 'anonymous' },
        action: 'logout',
        ip: clientIp(req),
      });
    }
    reply.clearCookie(COOKIE, cookieOptions(ctx));
    return reply.status(204).send();
  });

  app.get('/api/me', async (req) => toMe(requireAccount(req, true).account));

  app.post('/api/password', async (req) => {
    const { account, session } = requireAccount(req, true);
    const body = parseBody(ChangePasswordRequest, req.body);
    await ctx.accounts.changePassword(account.id, body.currentPassword, body.newPassword);
    // Other devices are logged out; this one stays.
    ctx.playerSessions.destroyAllFor(account.id, session.id);
    const live = ctx.hub.all().find((c) => c.accountId === account.id);
    if (live && live.sessionId !== session.id) {
      ctx.hub.disconnectAccount(account.id, CloseCode.sessionInvalid);
    }
    ctx.audit({
      actor: { type: 'account', id: account.id, name: account.username },
      action: 'password_changed',
      ip: clientIp(req),
    });
    return toMe(ctx.accounts.require(account.id));
  });

  // ---- save slots (CONCEPT 5.12) ----

  const SlotParam = z.object({ slot: z.coerce.number().int().min(1).max(10) });

  function slotsResponse(accountId: number): SlotsResponse {
    const cfg = ctx.config.config;
    return {
      slotsPerAccount: cfg.economy.slots_per_account,
      difficulties: Object.entries(cfg.difficulty.levels).map(([id, l]) => ({
        id,
        name: l.name,
        description: l.description,
      })),
      defaultDifficulty: cfg.difficulty.default_level,
      bots: { min: cfg.bots.min_count, max: cfg.bots.max_count, default: cfg.bots.count },
      slots: ctx.store.slotsOf(accountId, cfg.economy.slots_per_account),
    };
  }

  function requireSlot(slot: number): void {
    if (slot > ctx.config.config.economy.slots_per_account) {
      throw new AppError(400, 'invalid_slot', 'Diesen Slot gibt es nicht.');
    }
  }

  app.get('/api/slots', async (req) => slotsResponse(requireAccount(req).account.id));

  app.post('/api/slots/:slot', async (req) => {
    const { account } = requireAccount(req);
    const { slot } = parseBody(SlotParam, req.params);
    requireSlot(slot);
    const body = parseBody(NewGameRequest, req.body);
    const cfg = ctx.config.config;
    if (!(body.difficulty in cfg.difficulty.levels)) {
      throw new AppError(400, 'invalid_difficulty', 'Unbekannte Schwierigkeit.');
    }
    const botCount = body.botCount ?? cfg.bots.count;
    if (botCount < cfg.bots.min_count || botCount > cfg.bots.max_count) {
      throw new AppError(
        400,
        'invalid_bot_count',
        `Wähle ${cfg.bots.min_count} bis ${cfg.bots.max_count} Bots.`,
      );
    }
    const existing = ctx.store.slotsOf(account.id, cfg.economy.slots_per_account)[slot - 1]?.world;
    if (existing) {
      // Overwriting needs the old company name typed in (CONCEPT 5.12).
      if (body.replaceConfirm !== existing.companyName) {
        throw new AppError(
          409,
          'slot_occupied',
          `Slot ${slot} ist belegt. Zum Überschreiben „${existing.companyName}“ eintippen.`,
        );
      }
      await ctx.worlds.stop(existing.id, 'replaced');
      ctx.store.delete(existing.id);
    }
    const worldId = ctx.store.create(
      cfg,
      ctx.config.hash,
      account.id,
      slot,
      body.companyName,
      body.difficulty,
      botCount,
      body.victory ?? ['endless'],
    );
    ctx.audit({
      actor: { type: 'account', id: account.id, name: account.username },
      action: existing ? 'world_replaced' : 'world_created',
      target: `${body.companyName} (Slot ${slot})`,
      ip: clientIp(req),
      detail: {
        worldId,
        difficulty: body.difficulty,
        botCount,
        victory: body.victory ?? ['endless'],
      },
    });
    return slotsResponse(account.id);
  });

  app.delete('/api/slots/:slot', async (req) => {
    const { account } = requireAccount(req);
    const { slot } = parseBody(SlotParam, req.params);
    requireSlot(slot);
    const body = parseBody(DeleteGameRequest, req.body);
    const existing = ctx.store.slotsOf(account.id, ctx.config.config.economy.slots_per_account)[
      slot - 1
    ]?.world;
    if (!existing) throw new AppError(404, 'slot_empty', 'In diesem Slot gibt es kein Spiel.');
    if (body.confirm !== existing.companyName) {
      throw new AppError(
        400,
        'confirm_mismatch',
        `Zum Löschen „${existing.companyName}“ genau so eintippen.`,
      );
    }
    await ctx.worlds.stop(existing.id, 'deleted');
    ctx.store.delete(existing.id);
    ctx.audit({
      actor: { type: 'account', id: account.id, name: account.username },
      action: 'world_deleted',
      target: `${existing.companyName} (Slot ${slot})`,
      ip: clientIp(req),
    });
    return slotsResponse(account.id);
  });

  // ---- WebSocket ----

  await app.register(fastifyWebsocket, { options: { maxPayload: MAX_MESSAGE_BYTES } });

  interface Live {
    conn: Connection;
    token: string;
    alive: boolean;
  }
  const live = new Map<WebSocket, Live>();
  const send = (socket: WebSocket, msg: ServerMessage) => socket.send(JSON.stringify(msg));

  app.get(WS_PATH, { websocket: true }, (socket, req) => {
    // Cross-site WebSocket hijacking protection (CONCEPT 4.4).
    if (!originAllowed(req, ctx.env.PUBLIC_URL)) {
      socket.close(CloseCode.protocolError, 'bad origin');
      return;
    }
    const token = req.cookies[COOKIE] ?? '';
    const session = ctx.playerSessions.validate(token);
    const account = session && ctx.accounts.byId(session.ownerId);
    if (!session || !account) return socket.close(CloseCode.sessionInvalid, 'not logged in');
    if (account.isLocked) return socket.close(CloseCode.accountLocked, 'account locked');
    if (account.mustChangePassword) {
      return socket.close(CloseCode.passwordChangeRequired, 'password change required');
    }

    const conn: Connection = { socket, accountId: account.id, sessionId: session.id };
    const state: Live = { conn, token, alive: true };
    ctx.hub.add(conn);
    live.set(socket, state);
    req.log.info({ accountId: account.id }, 'ws connected');

    let windowStart = Date.now();
    let windowCount = 0;

    socket.on('pong', () => {
      state.alive = true;
    });

    socket.on('message', (data, isBinary) => {
      const now = Date.now();
      if (now - windowStart >= 1000) {
        windowStart = now;
        windowCount = 0;
      }
      if (++windowCount > MAX_MSGS_PER_SECOND || isBinary) {
        return socket.close(CloseCode.protocolError, 'rate limit or binary');
      }
      const msg = parseClientMessage(data.toString());
      if (!msg) return socket.close(CloseCode.protocolError, 'invalid message');
      // Client messages count as activity and keep the session alive (idle timeout 2 h).
      if (!ctx.playerSessions.validate(token)) {
        return socket.close(CloseCode.sessionInvalid, 'session expired');
      }
      switch (msg.t) {
        case 'hello':
          if (msg.protocol !== PROTOCOL_VERSION) {
            send(socket, {
              t: 'error',
              code: 'protocol_mismatch',
              message: 'Das Spiel wurde aktualisiert. Bitte die Seite neu laden.',
            });
            socket.close(CloseCode.protocolError, 'protocol mismatch');
          }
          return;
        case 'ping':
          return send(socket, { t: 'pong', n: msg.n, serverTime: Date.now() });
        case 'join':
          ctx.worlds.join(conn, msg.slot).catch((err: unknown) => {
            const e = err instanceof AppError ? err : null;
            if (!e) req.log.error({ err }, 'join failed');
            send(socket, {
              t: 'error',
              code: e?.code ?? 'join_failed',
              message: e?.message ?? 'Das Spiel konnte nicht geladen werden.',
            });
          });
          return;
        case 'leave':
          void ctx.worlds.leave(conn);
          return;
        case 'action':
          return ctx.worlds.action(conn, msg.id, msg.action);
        case 'speed':
          return ctx.worlds.speed(conn, msg.speed);
      }
    });

    socket.on('close', () => {
      live.delete(socket);
      ctx.hub.remove(conn);
      ctx.worlds.connectionClosed(conn);
      req.log.info({ accountId: account.id }, 'ws disconnected');
    });

    send(socket, {
      t: 'welcome',
      protocol: PROTOCOL_VERSION,
      account: { id: account.id, username: account.username, displayName: account.displayName },
      serverTime: Date.now(),
    });
  });

  // Heartbeat: keeps proxies from closing idle connections and detects dead peers.
  // It also ends connections whose session expired or was deleted in the meantime.
  const heartbeat = setInterval(() => {
    for (const [socket, state] of live) {
      if (!state.alive) {
        socket.terminate();
        continue;
      }
      if (!ctx.playerSessions.validate(state.token, false)) {
        socket.close(CloseCode.sessionInvalid, 'session expired');
        continue;
      }
      state.alive = false;
      socket.ping();
    }
  }, opts.heartbeatMs ?? HEARTBEAT_INTERVAL_MS);
  heartbeat.unref();
  app.addHook('onClose', async () => {
    clearInterval(heartbeat);
    for (const socket of live.keys())
      socket.close(CloseCode.serverShutdown, 'server shutting down');
  });

  return app;
}
