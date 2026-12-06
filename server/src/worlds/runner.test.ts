import { loadConfig } from '@ki-firma/shared/config';
import { applyAction, createWorld, tick, type WorldState } from '@ki-firma/shared/sim';
import { describe, expect, it } from 'vitest';
import { repoRoot } from '../paths.ts';
import type { FromRunner } from './messages.ts';
import { WorldRunner } from './runner.ts';

const { config } = loadConfig(`${repoRoot}/config`);

/** A world with three complete servers in the garage, all off (3 at full load exceed 3 kW). */
function garageWithThreeServers(difficulty: string): { state: WorldState; cid: string } {
  const state = createWorld(config, {
    seed: 3,
    difficulty,
    companies: [{ name: 'T', controller: { kind: 'human', accountId: 1 } }],
  });
  const cid = Object.keys(state.companies)[0]!;
  const c = state.companies[cid]!;
  c.money = 100_000;
  const parts = [
    'chassis_2u',
    'gpu_vx8_used',
    'gpu_vx8_used',
    'cpu_k8',
    'ram_16',
    'ssd_2',
    'psu_750',
  ];
  for (const p of parts)
    applyAction(state, cid, { type: 'buyComponent', componentId: p, quantity: 3 }, config);
  for (let i = 0; i < 49; i++) tick(state, config);
  const rackId = c.sites[0]!.racks[0]!.id;
  for (const ch of c.inventory.filter((i) => i.componentId === 'chassis_2u')) {
    applyAction(state, cid, { type: 'assembleServer', chassisItemId: ch.id, rackId }, config);
  }
  for (const server of c.sites[0]!.racks[0]!.servers) {
    for (const t of ['gpu_vx8_used', 'gpu_vx8_used', 'cpu_k8', 'ram_16', 'ssd_2', 'psu_750']) {
      const item = c.inventory.find((i) => i.componentId === t)!;
      applyAction(
        state,
        cid,
        { type: 'installPart', serverId: server.id, itemId: item.id },
        config,
      );
    }
  }
  return { state, cid };
}

async function runUntilFuse(difficulty: string) {
  const { state, cid } = garageWithThreeServers(difficulty);
  const out: FromRunner[] = [];
  const runner = new WorldRunner(
    state,
    { worldId: 'w', config, tickMs: 40, autosaveMs: 60_000, flushMs: 10 },
    (m) => out.push(m),
  );
  for (const s of state.companies[cid]!.sites[0]!.racks[0]!.servers) {
    runner.handle({
      type: 'action',
      reqId: 1,
      companyId: cid,
      action: { type: 'setServerPower', serverId: s.id, on: true },
    });
  }
  runner.handle({ type: 'speed', speed: 4 });
  const t0 = Date.now();
  while (!state.companies[cid]!.sites[0]!.fuseBlown && Date.now() - t0 < 3000) {
    await new Promise((r) => setTimeout(r, 5));
  }
  await new Promise((r) => setTimeout(r, 30));
  runner.stop();
  return out.filter((m) => m.type === 'speed').map((m) => (m as { speed: number }).speed);
}

describe('WorldRunner', () => {
  it('slows down to 1x when the fuse blows', async () => {
    expect(await runUntilFuse('normal')).toEqual([4, 1]);
  });
  it('pauses on "leicht" (pause_on_event)', async () => {
    expect(await runUntilFuse('leicht')).toEqual([4, 0]);
  });
});
