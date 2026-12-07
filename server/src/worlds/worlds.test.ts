import type { ServerMessage } from '@ki-firma/shared';
import { applyPatch } from '@ki-firma/shared';
import { SCHEMA_VERSION, type PlayerView } from '@ki-firma/shared/sim';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import WebSocket from 'ws';
import { buildAdminApp } from '../http/admin.ts';
import { buildGameApp } from '../http/game.ts';
import {
  ADMIN_ORIGIN,
  cookiePair,
  GAME_ORIGIN,
  GOOD_PW,
  makeTestContext,
  type TestCtx,
} from '../test-utils.ts';
import { workerHost } from './host.ts';
import { AUTOSAVE_RING } from './store.ts';

let ctx: TestCtx;
const apps: FastifyInstance[] = [];
const clients: WebSocket[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) c.close();
  if (ctx) await ctx.worlds.stopAll();
  await Promise.all(apps.splice(0).map((a) => a.close()));
  ctx?.cleanup();
});

const until = async (fn: () => boolean, ms = 4000) => {
  const t0 = Date.now();
  while (!fn()) {
    if (Date.now() - t0 > ms) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
};

async function setup(opts: Parameters<typeof makeTestContext>[1] = {}) {
  ctx = makeTestContext({}, opts);
  const game = await buildGameApp(ctx, { heartbeatMs: 1000 });
  const admin = await buildAdminApp(ctx);
  apps.push(game, admin);
  await game.listen({ port: 0, host: '127.0.0.1' });
  const acc = await ctx.accounts.create('anna', 'Anna', 'Temp-0000');
  await ctx.accounts.changePassword(acc.id, 'Temp-0000', GOOD_PW);
  const login = await game.inject({
    method: 'POST',
    url: '/api/login',
    payload: { username: 'anna', password: GOOD_PW },
    headers: { origin: GAME_ORIGIN },
  });
  const cookie = cookiePair(login.headers['set-cookie']);
  return { game, admin, cookie, accountId: acc.id };
}

const gamePost = (game: FastifyInstance, url: string, payload: object, cookie: string) =>
  game.inject({ method: 'POST', url, payload, headers: { origin: GAME_ORIGIN, cookie } });

/** A WebSocket client that keeps the player view up to date like the real client. */
async function player(game: FastifyInstance, cookie: string) {
  const address = game.server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, {
    headers: { origin: GAME_ORIGIN, cookie },
  });
  clients.push(ws);
  const p = {
    ws,
    messages: [] as ServerMessage[],
    view: null as PlayerView | null,
    speed: 0,
    results: new Map<number, unknown>(),
    send: (msg: object) => ws.send(JSON.stringify(msg)),
    last: (t: ServerMessage['t']) => p.messages.filter((m) => m.t === t).at(-1),
  };
  ws.on('message', (d) => {
    const m = JSON.parse(d.toString()) as ServerMessage;
    p.messages.push(m);
    if (m.t === 'joined') {
      p.view = m.view;
      p.speed = m.speed;
    }
    if (m.t === 'view' && p.view) p.view = applyPatch(p.view, m.patch);
    if (m.t === 'speed') p.speed = m.speed;
    if (m.t === 'actionResult') p.results.set(m.id, m.result);
  });
  await new Promise((r) => ws.once('open', r));
  await until(() => p.messages.some((m) => m.t === 'welcome'));
  return p;
}

describe('slots API', () => {
  it('creates, refuses to overwrite without confirmation, replaces and deletes', async () => {
    const { game, cookie } = await setup();
    const empty = (await game.inject({ url: '/api/slots', headers: { cookie } })).json();
    expect(empty.slots).toHaveLength(3);
    expect(empty.difficulties.map((d: { id: string }) => d.id)).toEqual([
      'leicht',
      'normal',
      'schwer',
      'brutal',
    ]);

    const created = await gamePost(
      game,
      '/api/slots/1',
      { companyName: 'Rechenkraft AG', difficulty: 'normal' },
      cookie,
    );
    expect(created.statusCode).toBe(200);
    expect(created.json().slots[0].world).toMatchObject({
      companyName: 'Rechenkraft AG',
      gameTick: 0,
    });

    const clash = await gamePost(
      game,
      '/api/slots/1',
      { companyName: 'Neu', difficulty: 'leicht' },
      cookie,
    );
    expect(clash.statusCode).toBe(409);
    const replaced = await gamePost(
      game,
      '/api/slots/1',
      { companyName: 'Neu', difficulty: 'leicht', replaceConfirm: 'Rechenkraft AG' },
      cookie,
    );
    expect(replaced.json().slots[0].world).toMatchObject({
      companyName: 'Neu',
      difficulty: 'leicht',
    });

    expect(
      (await gamePost(game, '/api/slots/4', { companyName: 'X', difficulty: 'normal' }, cookie))
        .statusCode,
    ).toBe(400);
    expect(
      (await gamePost(game, '/api/slots/2', { companyName: 'Y', difficulty: 'unbekannt' }, cookie))
        .statusCode,
    ).toBe(400);

    // Bot count: 1-5 (bots.yaml), default 2, drawn without repeats.
    expect(empty.bots).toEqual({ min: 1, max: 5, default: 2 });
    expect(
      (
        await gamePost(
          game,
          '/api/slots/2',
          { companyName: 'Y', difficulty: 'normal', botCount: 6 },
          cookie,
        )
      ).statusCode,
    ).toBe(400);
    const three = await gamePost(
      game,
      '/api/slots/2',
      { companyName: 'Dreier', difficulty: 'normal', botCount: 3 },
      cookie,
    );
    expect(three.statusCode).toBe(200);
    const row = ctx.dbh.sqlite
      .prepare("SELECT bot_count n FROM worlds WHERE name = 'Dreier'")
      .get();
    expect(row).toEqual({ n: 3 });
    await game.inject({
      method: 'DELETE',
      url: '/api/slots/2',
      payload: { confirm: 'Dreier' },
      headers: { origin: GAME_ORIGIN, cookie },
    });

    const del = await game.inject({
      method: 'DELETE',
      url: '/api/slots/1',
      payload: { confirm: 'Neu' },
      headers: { origin: GAME_ORIGIN, cookie },
    });
    expect(del.json().slots[0].world).toBeNull();
    expect(ctx.dbh.sqlite.prepare('SELECT COUNT(*) n FROM worlds').get()).toEqual({ n: 0 });
  });
});

describe('playing a world over the WebSocket', () => {
  it('joins, acts while paused, runs at 4x, saves on leave and continues later', async () => {
    const { game, cookie } = await setup();
    await gamePost(
      game,
      '/api/slots/1',
      { companyName: 'Rechenkraft AG', difficulty: 'normal' },
      cookie,
    );

    const p = await player(game, cookie);
    p.send({ t: 'join', slot: 1 });
    await until(() => !!p.view);
    expect(p.speed).toBe(0); // worlds start paused
    expect(p.view!.company.money).toBe(20000);
    expect(p.view!.tick).toBe(0);

    // Buying works during the pause.
    p.send({
      t: 'action',
      id: 1,
      action: { type: 'buyComponent', componentId: 'gpu_vx16', quantity: 2 },
    });
    await until(() => p.results.has(1));
    expect(p.results.get(1)).toEqual({ ok: true });
    await until(() => p.view!.company.money < 20000);
    expect(p.view!.company.deliveries).toHaveLength(2);

    // Invalid action -> error code, no state change.
    p.send({
      t: 'action',
      id: 2,
      action: { type: 'buyComponent', componentId: 'gpu_vx16', quantity: 20 },
    });
    await until(() => p.results.has(2));
    expect(p.results.get(2)).toMatchObject({ ok: false, code: 'out_of_stock' });

    // Time runs (tick_ms 1000 / 4 = 4 ticks per second).
    p.send({ t: 'speed', speed: 4 });
    await until(() => p.view!.tick >= 3, 3000);
    p.send({ t: 'speed', speed: 0 });
    await until(() => p.speed === 0);
    const tickAtPause = p.view!.tick;
    const moneyAtPause = p.view!.company.money;
    expect(moneyAtPause).toBeLessThan(20000 - 2 * 900); // rent was paid while time ran

    // Leaving stops the world with a final save.
    p.send({ t: 'leave' });
    await until(() => !ctx.worlds.isActive(p.view!.company.id) && ctx.worlds.activeCount() === 0);
    const row = ctx.dbh.sqlite.prepare('SELECT game_tick FROM worlds').get() as {
      game_tick: number;
    };
    expect(row.game_tick).toBe(tickAtPause);

    // Rejoin continues at the same state.
    p.view = null;
    p.send({ t: 'join', slot: 1 });
    await until(() => !!p.view);
    expect(p.view!.tick).toBe(tickAtPause);
    expect(p.view!.company.money).toBe(moneyAtPause);
  });

  it('stops the world when the socket closes and rejects joins of empty slots', async () => {
    const { game, cookie } = await setup();
    await gamePost(
      game,
      '/api/slots/2',
      { companyName: 'Zwei GmbH', difficulty: 'normal' },
      cookie,
    );
    const p = await player(game, cookie);
    p.send({ t: 'join', slot: 1 });
    await until(() => p.messages.some((m) => m.t === 'error'));
    expect(p.last('error')).toMatchObject({ code: 'slot_empty' });

    p.send({ t: 'join', slot: 2 });
    await until(() => !!p.view);
    expect(ctx.worlds.activeCount()).toBe(1);
    p.ws.close();
    await until(() => ctx.worlds.activeCount() === 0);
  });

  it('keeps only the newest autosaves', async () => {
    const { game, cookie } = await setup({ autosaveMs: 30 });
    await gamePost(game, '/api/slots/1', { companyName: 'Ring AG', difficulty: 'normal' }, cookie);
    const p = await player(game, cookie);
    p.send({ t: 'join', slot: 1 });
    await until(() => !!p.view);
    p.send({ t: 'speed', speed: 4 });
    await new Promise((r) => setTimeout(r, 2500));
    p.send({ t: 'speed', speed: 0 });
    await until(() => p.speed === 0);
    const n = ctx.dbh.sqlite
      .prepare("SELECT COUNT(*) n FROM world_saves WHERE kind='autosave'")
      .get() as { n: number };
    expect(n.n).toBe(AUTOSAVE_RING);
  });
});

describe('admin: worlds, snapshots, config', () => {
  async function adminCookie(admin: FastifyInstance) {
    await ctx.admins.create('root', GOOD_PW);
    const res = await admin.inject({
      method: 'POST',
      url: '/api/login',
      payload: { username: 'root', password: GOOD_PW },
      headers: { origin: ADMIN_ORIGIN },
    });
    return cookiePair(res.headers['set-cookie']);
  }
  const adminPost = (admin: FastifyInstance, url: string, payload: object, cookie: string) =>
    admin.inject({ method: 'POST', url, payload, headers: { origin: ADMIN_ORIGIN, cookie } });

  it('snapshots a running world, restores it and kicks the player back to the slots', async () => {
    const { game, admin, cookie } = await setup();
    const ac = await adminCookie(admin);
    await gamePost(game, '/api/slots/1', { companyName: 'Snap AG', difficulty: 'normal' }, cookie);
    const p = await player(game, cookie);
    p.send({ t: 'join', slot: 1 });
    await until(() => !!p.view);

    const [world] = (await admin.inject({ url: '/api/worlds', headers: { cookie: ac } })).json();
    expect(world).toMatchObject({ name: 'Snap AG', active: true, configOutdated: false });

    const snap = await adminPost(
      admin,
      `/api/worlds/${world.id}/snapshot`,
      { note: 'vor dem Kauf' },
      ac,
    );
    const snapId = snap.json().saveId as number;
    expect(snapId).toBeGreaterThan(0);

    p.send({
      t: 'action',
      id: 1,
      action: { type: 'buyComponent', componentId: 'gpu_vx16', quantity: 1 },
    });
    await until(() => p.view!.company.money === 19100);

    const restored = await adminPost(
      admin,
      `/api/worlds/${world.id}/restore`,
      { saveId: snapId },
      ac,
    );
    expect(restored.statusCode).toBe(200);
    await until(() => p.messages.some((m) => m.t === 'left' && m.reason === 'restored'));

    p.view = null;
    p.send({ t: 'join', slot: 1 });
    await until(() => !!p.view);
    expect(p.view!.company.money).toBe(20000);

    const saves = (
      await admin.inject({ url: `/api/worlds/${world.id}/saves`, headers: { cookie: ac } })
    ).json();
    expect(saves[0]).toMatchObject({ kind: 'admin', note: expect.stringContaining(`#${snapId}`) });

    const exp = await admin.inject({
      url: `/api/worlds/${world.id}/saves/${snapId}/export`,
      headers: { cookie: ac },
    });
    expect(exp.headers['content-disposition']).toContain('attachment');
    expect(exp.json()).toMatchObject({ schemaVersion: SCHEMA_VERSION, tick: 0 });
  });

  it('reloads the config and keeps the old one when the new one is invalid', async () => {
    const { mkdirSync, writeFileSync } = await import('node:fs');
    const { join } = await import('node:path');
    const { admin } = await setup();
    const ac = await adminCookie(admin);
    const dir = join(ctx.env.DATA_DIR, '..', 'overrides');
    mkdirSync(dir, { recursive: true });
    ctx.env.CONFIG_DIR = dir;
    const before = ctx.config.hash;

    writeFileSync(join(dir, 'economy.yaml'), 'slots_per_account: 5\n');
    const ok = await adminPost(admin, '/api/config/reload', {}, ac);
    expect(ok.json()).toMatchObject({ changed: true });
    expect(ctx.config.config.economy.slots_per_account).toBe(5);

    writeFileSync(join(dir, 'economy.yaml'), 'slots_per_account: "viele"\n');
    const bad = await adminPost(admin, '/api/config/reload', {}, ac);
    expect(bad.statusCode).toBe(400);
    expect(bad.json().problems.join()).toContain('slots_per_account');
    expect(ctx.config.config.economy.slots_per_account).toBe(5);
    expect(ctx.config.hash).not.toBe(before);
  });

  it('deletes the private worlds together with the account', async () => {
    const { game, admin, cookie, accountId } = await setup();
    const ac = await adminCookie(admin);
    await gamePost(game, '/api/slots/1', { companyName: 'Weg GmbH', difficulty: 'normal' }, cookie);
    const res = await admin.inject({
      method: 'DELETE',
      url: `/api/accounts/${accountId}`,
      headers: { origin: ADMIN_ORIGIN, cookie: ac },
    });
    expect(res.statusCode).toBe(204);
    expect(ctx.dbh.sqlite.prepare('SELECT COUNT(*) n FROM worlds').get()).toEqual({ n: 0 });
  });
});

describe('worker thread', () => {
  it('runs a world in a real worker_thread', async () => {
    const { game, cookie } = await setup({ worldHost: workerHost });
    await gamePost(
      game,
      '/api/slots/1',
      { companyName: 'Thread AG', difficulty: 'normal' },
      cookie,
    );
    const p = await player(game, cookie);
    p.send({ t: 'join', slot: 1 });
    await until(() => !!p.view, 10000);
    p.send({ t: 'speed', speed: 4 });
    await until(() => p.view!.tick >= 2, 5000);
    p.send({ t: 'leave' });
    await until(() => ctx.worlds.activeCount() === 0, 5000);
  });
});
