import { CloseCode, PROTOCOL_VERSION } from '@ki-firma/shared';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import {
  ADMIN_ORIGIN,
  cookiePair,
  GAME_ORIGIN,
  GOOD_PW,
  makeTestContext,
  type TestCtx,
} from '../test-utils.ts';
import { buildAdminApp } from './admin.ts';
import { buildGameApp } from './game.ts';

let ctx: TestCtx;
const apps: FastifyInstance[] = [];
afterEach(async () => {
  await Promise.all(apps.splice(0).map((a) => a.close()));
  ctx?.cleanup();
});

async function setup(env: Record<string, string> = {}) {
  ctx = makeTestContext(env);
  const game = await buildGameApp(ctx, { heartbeatMs: 200 });
  const admin = await buildAdminApp(ctx);
  apps.push(game, admin);
  return { game, admin };
}

const post = (
  app: FastifyInstance,
  url: string,
  body: unknown,
  cookie?: string,
  origin = GAME_ORIGIN,
) =>
  app.inject({
    method: 'POST',
    url,
    payload: body as object,
    headers: { origin, ...(cookie && { cookie }) },
  });

async function loginPlayer(game: FastifyInstance, username = 'anna', password = GOOD_PW) {
  const res = await post(game, '/api/login', { username, password });
  expect(res.statusCode, res.body).toBe(200);
  return cookiePair(res.headers['set-cookie']);
}

async function activeAccount(username = 'anna') {
  const acc = await ctx.accounts.create(username, username.toUpperCase(), 'Temp-0000');
  await ctx.accounts.changePassword(acc.id, 'Temp-0000', GOOD_PW);
  return acc;
}

describe('game API', () => {
  it('serves health and security headers', async () => {
    const { game } = await setup();
    const res = await game.inject('/healthz');
    expect(res.json()).toEqual({ ok: true, app: 'game' });
    expect(res.headers['content-security-policy']).toContain("frame-ancestors 'none'");
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it('logs in with a secure __Host- cookie and logs out', async () => {
    const { game } = await setup();
    await activeAccount();
    const res = await post(game, '/api/login', { username: 'Anna', password: GOOD_PW });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ username: 'anna', mustChangePassword: false });
    const raw = String(res.headers['set-cookie']);
    expect(raw).toMatch(/^__Host-session=/);
    expect(raw).toMatch(/HttpOnly/);
    expect(raw).toMatch(/Secure/);
    expect(raw).toMatch(/SameSite=Lax/);
    expect(raw).not.toMatch(/Max-Age|Expires/);

    const cookie = cookiePair(res.headers['set-cookie']);
    expect((await game.inject({ url: '/api/me', headers: { cookie } })).statusCode).toBe(200);
    expect((await post(game, '/api/logout', {}, cookie)).statusCode).toBe(204);
    expect((await game.inject({ url: '/api/me', headers: { cookie } })).statusCode).toBe(401);
  });

  it('rejects state-changing requests from a foreign origin', async () => {
    const { game } = await setup();
    await activeAccount();
    const evil = await post(
      game,
      '/api/login',
      { username: 'anna', password: GOOD_PW },
      undefined,
      'https://evil.example',
    );
    expect(evil.statusCode).toBe(403);
    const none = await game.inject({
      method: 'POST',
      url: '/api/login',
      payload: { username: 'anna', password: GOOD_PW },
    });
    expect(none.statusCode).toBe(403);
  });

  it('forces a password change before anything else', async () => {
    const { game } = await setup();
    await ctx.accounts.create('anna', 'Anna', 'Temp-0000');
    const cookie = await loginPlayer(game, 'anna', 'Temp-0000');
    const me = await game.inject({ url: '/api/me', headers: { cookie } });
    expect(me.json()).toMatchObject({ mustChangePassword: true });

    const weak = await post(
      game,
      '/api/password',
      { currentPassword: 'Temp-0000', newPassword: 'abc' },
      cookie,
    );
    expect(weak.statusCode).toBe(400);
    expect(weak.json().problems.length).toBeGreaterThan(0);

    const ok = await post(
      game,
      '/api/password',
      { currentPassword: 'Temp-0000', newPassword: GOOD_PW },
      cookie,
    );
    expect(ok.json()).toMatchObject({ mustChangePassword: false });
  });

  it('rate-limits login attempts per IP and audits failures', async () => {
    const { game } = await setup();
    const codes: number[] = [];
    for (let i = 0; i < 11; i++) {
      codes.push((await post(game, '/api/login', { username: `u${i}`, password: 'x' })).statusCode);
    }
    expect(codes.slice(0, 10).every((c) => c === 401)).toBe(true);
    expect(codes[10]).toBe(429);
    const audits = ctx.dbh.sqlite
      .prepare("SELECT COUNT(*) n FROM audit_log WHERE action='login_failed'")
      .get() as { n: number };
    expect(audits.n).toBe(10);
  });

  it('ignores X-Forwarded-For from untrusted peers and honours it from the proxy', async () => {
    const { game } = await setup();
    await activeAccount();
    await game.inject({
      method: 'POST',
      url: '/api/login',
      payload: { username: 'anna', password: GOOD_PW },
      headers: { origin: GAME_ORIGIN, 'x-forwarded-for': '6.6.6.6' },
    });
    const ip1 = ctx.dbh.sqlite.prepare("SELECT ip FROM audit_log WHERE action='login'").get() as {
      ip: string;
    };
    expect(ip1.ip).toBe('127.0.0.1');
    await Promise.all(apps.splice(0).map((a) => a.close()));
    ctx.cleanup();

    const trusted = await setup({ TRUSTED_PROXIES: '127.0.0.1' });
    await activeAccount();
    await trusted.game.inject({
      method: 'POST',
      url: '/api/login',
      payload: { username: 'anna', password: GOOD_PW },
      headers: { origin: GAME_ORIGIN, 'x-forwarded-for': '10.8.0.7' },
    });
    const ip2 = ctx.dbh.sqlite.prepare("SELECT ip FROM audit_log WHERE action='login'").get() as {
      ip: string;
    };
    expect(ip2.ip).toBe('10.8.0.7');
  });

  it('uses plain cookie names only with INSECURE_DEV_COOKIES', async () => {
    const { game } = await setup({ INSECURE_DEV_COOKIES: 'true' });
    await activeAccount();
    const res = await post(game, '/api/login', { username: 'anna', password: GOOD_PW });
    const raw = String(res.headers['set-cookie']);
    expect(raw).toMatch(/^kif_session=/);
    expect(raw).not.toMatch(/Secure/);
  });
});

// ---- WebSocket ----

interface WsResult {
  messages: any[];
  closeCode: number | null;
  ws: WebSocket;
  closed: Promise<number>;
}

async function openWs(
  game: FastifyInstance,
  cookie: string | undefined,
  origin = GAME_ORIGIN,
): Promise<WsResult> {
  const address = game.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
    headers: { origin, ...(cookie && { cookie }) },
  });
  const result: WsResult = { messages: [], closeCode: null, ws, closed: null as never };
  result.closed = new Promise((resolve) =>
    ws.on('close', (code) => {
      result.closeCode = code;
      resolve(code);
    }),
  );
  ws.on('message', (d) => result.messages.push(JSON.parse(d.toString())));
  await new Promise<void>((resolve) => {
    ws.once('open', () => resolve());
    ws.once('close', () => resolve());
    ws.once('error', () => resolve());
  });
  return result;
}

const until = async (fn: () => boolean, ms = 2000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe('game WebSocket', () => {
  async function listening() {
    const apps = await setup();
    await apps.game.listen({ port: 0, host: '127.0.0.1' });
    return apps;
  }

  it('welcomes a logged-in player and answers pings', async () => {
    const { game } = await listening();
    await activeAccount();
    const c = await openWs(game, await loginPlayer(game));
    await until(() => c.messages.length > 0);
    expect(c.messages[0]).toMatchObject({
      t: 'welcome',
      protocol: PROTOCOL_VERSION,
      account: { username: 'anna' },
    });
    c.ws.send(JSON.stringify({ t: 'ping', n: 7 }));
    await until(() => c.messages.length > 1);
    expect(c.messages[1]).toMatchObject({ t: 'pong', n: 7 });
    expect(ctx.hub.isOnline(ctx.accounts.byUsername('anna')!.id)).toBe(true);
    c.ws.close();
  });

  it('refuses missing sessions, foreign origins and pending password changes', async () => {
    const { game } = await listening();
    expect(await (await openWs(game, undefined)).closed).toBe(CloseCode.sessionInvalid);
    await activeAccount();
    const cookie = await loginPlayer(game);
    expect(await (await openWs(game, cookie, 'https://evil.example')).closed).toBe(
      CloseCode.protocolError,
    );
    await ctx.accounts.create('bert', 'Bert', 'Temp-0000');
    const bert = await loginPlayer(game, 'bert', 'Temp-0000');
    expect(await (await openWs(game, bert)).closed).toBe(CloseCode.passwordChangeRequired);
  });

  it('closes on invalid messages', async () => {
    const { game } = await listening();
    await activeAccount();
    const c = await openWs(game, await loginPlayer(game));
    c.ws.send('{"t":"hack"}');
    expect(await c.closed).toBe(CloseCode.protocolError);
  });

  it('replaces an older connection of the same account', async () => {
    const { game } = await listening();
    await activeAccount();
    const first = await openWs(game, await loginPlayer(game));
    const second = await openWs(game, await loginPlayer(game));
    expect(await first.closed).toBe(CloseCode.replaced);
    await until(() => second.messages.length > 0);
    expect(second.closeCode).toBeNull();
    second.ws.close();
  });

  it('disconnects on logout and when the session is gone', async () => {
    const { game } = await listening();
    await activeAccount();
    const cookie = await loginPlayer(game);
    const c = await openWs(game, cookie);
    await post(game, '/api/logout', {}, cookie);
    expect(await c.closed).toBe(CloseCode.sessionInvalid);

    const cookie2 = await loginPlayer(game);
    const c2 = await openWs(game, cookie2);
    ctx.dbh.sqlite.prepare('DELETE FROM sessions').run(); // e.g. expired and purged
    expect(await c2.closed).toBe(CloseCode.sessionInvalid); // detected by the heartbeat
  });
});

// ---- admin ----

describe('admin API', () => {
  async function adminLogin(admin: FastifyInstance) {
    await ctx.admins.create('root', GOOD_PW);
    const res = await post(
      admin,
      '/api/login',
      { username: 'root', password: GOOD_PW },
      undefined,
      ADMIN_ORIGIN,
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(String(res.headers['set-cookie'])).toMatch(/^__Host-admin=/);
    return cookiePair(res.headers['set-cookie']);
  }
  const adminPost = (admin: FastifyInstance, url: string, body: unknown, cookie: string) =>
    post(admin, url, body, cookie, ADMIN_ORIGIN);

  it('keeps player and admin logins apart', async () => {
    const { game, admin } = await setup();
    await activeAccount();
    const player = await loginPlayer(game);
    expect(
      (await admin.inject({ url: '/api/accounts', headers: { cookie: player } })).statusCode,
    ).toBe(401);
    const res = await post(
      admin,
      '/api/login',
      { username: 'anna', password: GOOD_PW },
      undefined,
      ADMIN_ORIGIN,
    );
    expect(res.statusCode).toBe(401);
  });

  it('creates, locks, resets and deletes accounts with audit entries', async () => {
    const { game, admin } = await setup();
    await game.listen({ port: 0, host: '127.0.0.1' });
    const cookie = await adminLogin(admin);

    const created = await adminPost(
      admin,
      '/api/accounts',
      { username: 'Bert', displayName: 'Bert B.', password: 'Temp-0000' },
      cookie,
    );
    expect(created.statusCode).toBe(201);
    const id = created.json().id as number;
    expect(created.json()).toMatchObject({
      username: 'bert',
      mustChangePassword: true,
      online: false,
    });

    // Player changes password and connects.
    const player = await loginPlayer(game, 'bert', 'Temp-0000');
    await post(
      game,
      '/api/password',
      { currentPassword: 'Temp-0000', newPassword: GOOD_PW },
      player,
    );
    const ws = await openWs(game, player);
    await until(() => ws.messages.length > 0);
    const list = await admin.inject({ url: '/api/accounts', headers: { cookie } });
    expect(list.json()[0]).toMatchObject({ username: 'bert', online: true, activeSessions: 1 });

    // Locking disconnects immediately.
    const locked = await adminPost(admin, `/api/accounts/${id}/lock`, { locked: true }, cookie);
    expect(locked.json()).toMatchObject({ isLocked: true, online: false, activeSessions: 0 });
    expect(await ws.closed).toBe(CloseCode.accountLocked);
    expect(
      (await post(game, '/api/login', { username: 'bert', password: GOOD_PW })).statusCode,
    ).toBe(403);

    await adminPost(admin, `/api/accounts/${id}/lock`, { locked: false }, cookie);
    const reset = await adminPost(
      admin,
      `/api/accounts/${id}/reset-password`,
      { password: 'Neu-00000' },
      cookie,
    );
    expect(reset.json()).toMatchObject({ mustChangePassword: true });
    expect(
      (await post(game, '/api/login', { username: 'bert', password: 'Neu-00000' })).statusCode,
    ).toBe(200);

    const del = await admin.inject({
      method: 'DELETE',
      url: `/api/accounts/${id}`,
      headers: { cookie, origin: ADMIN_ORIGIN },
    });
    expect(del.statusCode).toBe(204);
    expect((await admin.inject({ url: '/api/accounts', headers: { cookie } })).json()).toEqual([]);

    const audit = (
      await admin.inject({ url: '/api/audit?limit=100', headers: { cookie } })
    ).json() as { action: string }[];
    const actions = audit.map((a) => a.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        'admin_login',
        'account_created',
        'account_locked',
        'account_unlocked',
        'account_password_reset',
        'account_deleted',
        'password_changed',
      ]),
    );
  });

  it('lists worlds (empty in M1) and system info', async () => {
    const { admin } = await setup();
    const cookie = await adminLogin(admin);
    expect((await admin.inject({ url: '/api/worlds', headers: { cookie } })).json()).toEqual([]);
    const sys = (await admin.inject({ url: '/api/system', headers: { cookie } })).json();
    expect(sys.configHash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('expires admin sessions after 30 minutes idle', async () => {
    const { admin } = await setup();
    const cookie = await adminLogin(admin);
    ctx.advance(31 * 60_000);
    expect((await admin.inject({ url: '/api/me', headers: { cookie } })).statusCode).toBe(401);
  });
});
