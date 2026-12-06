import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/index.ts';
import { applyAction, type Action } from './actions.ts';
import { catalog } from './catalog.ts';
import { createWorld } from './create.ts';
import { migrateState } from './migrate.ts';
import { modelQualityFor, serverService, serviceQualities } from './services.ts';
import { tick } from './tick.ts';
import { HOURS_PER_DAY, type WorldState } from './types.ts';

const base = loadConfig(resolve(import.meta.dirname, '../../../config')).config;
const cat = catalog(base);
const SET = ['chassis_2u', 'gpu_vx8_used', 'gpu_vx8_used', 'cpu_k8', 'ram_16', 'ssd_2', 'psu_750'];

function world(phase = 1) {
  const s = createWorld(base, {
    seed: 3,
    difficulty: 'normal',
    companies: [{ name: 'Spieler', controller: { kind: 'human', accountId: 1 } }],
  });
  const cid = Object.keys(s.companies)[0]!;
  const c = s.companies[cid]!;
  c.phase = phase;
  c.money = 100_000;
  return { s, cid, c };
}
const run = (s: WorldState, h: number) => {
  for (let i = 0; i < h; i++) tick(s, base);
};
const act = (s: WorldState, cid: string, a: Action) => applyAction(s, cid, a, base);

/** Buys and assembles one 2-GPU server (24 GB) in the garage, switched off. */
function server(s: WorldState, cid: string) {
  const c = s.companies[cid]!;
  for (const p of SET) act(s, cid, { type: 'buyComponent', componentId: p, quantity: 1 });
  run(s, 49);
  const chassis = c.inventory.find((i) => i.componentId === 'chassis_2u')!;
  const rack = c.sites[0]!.racks[0]!;
  act(s, cid, { type: 'assembleServer', chassisItemId: chassis.id, rackId: rack.id });
  const srv = rack.servers.at(-1)!;
  for (const it of [...c.inventory].filter((i) => SET.includes(i.componentId)))
    act(s, cid, { type: 'installPart', serverId: srv.id, itemId: it.id });
  return srv;
}

describe('services', () => {
  it('has a price per service; text models write code a bit worse', () => {
    const { s, cid, c } = world();
    expect(c.prices).toEqual({ chat: 0.6, code: 1.3, image: 6 });
    expect(act(s, cid, { type: 'setPrice', price: 1.5, service: 'code' })).toEqual({ ok: true });
    expect(c.prices.code).toBe(1.5);
    expect(c.priceLog.at(-1)).toMatchObject({ price: 1.5, service: 'code' });
    const kiwi = cat.model('kiwi_8b')!;
    expect(modelQualityFor(cat, kiwi, 'chat')).toBe(42);
    expect(modelQualityFor(cat, kiwi, 'code')).toBe(32);
    expect(modelQualityFor(cat, kiwi, 'image')).toBe(0);
  });

  it('locks code, image and phase-2 models in phase 1', () => {
    const { s, cid } = world(1);
    const srv = server(s, cid);
    expect(
      act(s, cid, { type: 'assignModel', serverId: srv.id, modelId: 'kiwi_8b', service: 'code' }),
    ).toMatchObject({ code: 'service_locked' });
    expect(
      act(s, cid, { type: 'assignModel', serverId: srv.id, modelId: 'fjord_14b' }),
    ).toMatchObject({ code: 'not_available', params: { phase: 2 } });
    // Switching on picks the best chat model that may run: Kiwi-8B.
    act(s, cid, { type: 'setServerPower', serverId: srv.id, on: true });
    expect(srv.modelId).toBe('kiwi_8b');
    expect(serverService(srv, cat)).toBe('chat');
  });

  it('in phase 2 a server can run Fjord-14B for code and wins code customers', () => {
    const { s, cid, c } = world(2);
    const srv = server(s, cid);
    expect(
      act(s, cid, { type: 'assignModel', serverId: srv.id, modelId: 'fjord_14b', service: 'code' }),
    ).toEqual({ ok: true });
    expect(
      act(s, cid, { type: 'assignModel', serverId: srv.id, modelId: 'kiwi_8b', service: 'image' }),
    ).toMatchObject({ code: 'model_wrong_service' });
    act(s, cid, { type: 'assignModel', serverId: srv.id, modelId: 'fjord_14b', service: 'code' });
    act(s, cid, { type: 'setServerPower', serverId: srv.id, on: true });
    expect(srv.modelId).toBe('fjord_14b');
    run(s, 48);
    expect(serviceQualities(c, cat, s.tick)).toEqual({ code: 42 });
    expect(c.shares['startup/code']).toBeGreaterThan(0);
    expect(c.shares['kmu/code']).toBe(0); // KMU want quality 45
    expect(c.shares['startup/chat'] ?? 0).toBe(0);
    const h = c.lastHour.byService.code!;
    expect(h.capacity).toBeCloseTo(40 / 32, 5);
    expect(h.revenue).toBeCloseTo(h.served * c.prices.code!, 6);
  });

  it('serves images with Pinsel-Diffusion 2 to the creative industry', () => {
    const { s, cid, c } = world(2);
    const srv = server(s, cid);
    act(s, cid, { type: 'assignModel', serverId: srv.id, modelId: 'pinsel_diffusion_2' });
    expect(serverService(srv, cat)).toBe('image');
    act(s, cid, { type: 'setServerPower', serverId: srv.id, on: true });
    run(s, 48);
    expect(c.shares['creative/image']).toBeGreaterThan(0);
    expect(c.lastHour.byService.image!.served).toBeGreaterThan(0);
    expect(c.history.at(-1)!.byService!.image!.revenue).toBeGreaterThan(0);
  });

  it('releases open-weight models during the game and raises the market quality (event #16)', () => {
    const { s, c } = world(2);
    const coder = cat.model('fjord_coder_14b')!;
    s.tick = coder.available_from_day * HOURS_PER_DAY - 1;
    run(s, 2);
    expect(c.log.some((l) => l.code === 'model_released' && l.params?.modelId === coder.id)).toBe(
      true,
    );
    expect(s.market.qualityShift?.code).toBe(coder.market_quality_shift);
  });

  it('migrates v9 worlds: one price becomes the chat price, shares get the service', () => {
    const { s, c } = world();
    const old = structuredClone(s) as unknown as {
      schemaVersion: number;
      market: { demand: Record<string, number> };
      companies: Record<string, Record<string, unknown>>;
    };
    old.schemaVersion = 9;
    old.market.demand = { hobby: 24, startup: 16 };
    const oc = old.companies[c.id]!;
    oc.service = { price: 0.95 };
    delete oc.prices;
    oc.shares = { hobby: 0.1, startup: 0.2 };
    const m = migrateState(old);
    const mc = m.companies[c.id]!;
    expect(mc.prices).toEqual({ chat: 0.95 });
    expect(mc.shares).toEqual({ 'hobby/chat': 0.1, 'startup/chat': 0.2 });
    expect(m.market.demand).toEqual({ 'hobby/chat': 24, 'startup/chat': 16 });
    run(m, 2); // runs with the new market
  });
});
