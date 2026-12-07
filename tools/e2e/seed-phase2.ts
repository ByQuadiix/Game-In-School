// Test helper: creates a world in phase 2 for an existing account (save slot 1):
// research B0 done, 150k EUR, one running server in the garage. Run while the
// server is stopped, with the same DATA_DIR:
//   DATA_DIR=... npx tsx tools/e2e/seed-phase2.ts <username> [contracts]
// With "contracts": B1 and M1 are done and two contract offers wait (chat SLA, training).
// With "phase3": phase 3 (R5 done), 2.5 Mio. EUR.
// With "bighall": like phase3 plus a finished hall L with all rows and 8 servers per rack
// (1248 servers, switched off) for the performance test.
import { applyAction, catalog, hallTile, tick, type Action } from '@ki-firma/shared/sim';
import { zstdCompressSync } from 'node:zlib';
import { createContext } from '../../server/src/context.ts';
import { loadEnv } from '../../server/src/env.ts';

const username = process.argv[2];
if (!username) throw new Error('usage: seed-phase2.ts <username>');
const ctx = createContext(loadEnv());
try {
  const acc = ctx.accounts.byUsername(username);
  if (!acc) throw new Error(`no account ${username}`);
  const cfg = ctx.config.config;
  const worldId = ctx.store.create(cfg, ctx.config.hash, acc.id, 1, 'Wachstum GmbH', 'normal');
  const state = ctx.store.loadLatest(worldId);
  const cid = Object.values(state.companies).find((c) => c.controller.kind === 'human')!.id;
  const c = state.companies[cid]!;
  const act = (a: Action) => {
    const r = applyAction(state, cid, a, cfg);
    if (!r.ok) throw new Error(`${a.type}: ${r.code}`);
  };
  c.money = 150_000;
  for (const p of [
    'chassis_2u',
    'gpu_vx8_used',
    'gpu_vx8_used',
    'cpu_k8',
    'ram_16',
    'ssd_2',
    'psu_750',
  ]) {
    act({ type: 'buyComponent', componentId: p, quantity: 1 });
  }
  for (let i = 0; i < 49; i++) tick(state, cfg);
  const garage = c.sites[0]!;
  const ch = c.inventory.find((i) => i.componentId === 'chassis_2u')!;
  act({ type: 'assembleServer', chassisItemId: ch.id, rackId: garage.racks[0]!.id });
  const srv = garage.racks[0]!.servers[0]!;
  for (const item of [...c.inventory])
    act({ type: 'installPart', serverId: srv.id, itemId: item.id });
  act({ type: 'setServerPower', serverId: srv.id, on: true });
  c.phase = 2;
  c.research.completed.push('B0');
  if (process.argv[3] === 'phase3' || process.argv[3] === 'bighall') {
    c.phase = 3;
    c.money = 2_500_000;
    c.research.completed.push('R1', 'R2', 'R4', 'R5');
  }
  if (process.argv[3] === 'bighall') {
    c.money = 20_000_000;
    act({ type: 'buildSite', siteType: 'dc_l', regionId: 'industrieregion' });
    const hall = c.sites.at(-1)!;
    hall.readyAt = state.tick;
    for (const up of cfg.sites.sites.find((d) => d.id === 'dc_l')!.upgrades) {
      if (!up.add_racks) continue;
      hall.upgrades.push(up.id);
      for (let i = 0; i < up.add_racks; i++)
        hall.racks.push({
          id: `rack_big_${hall.racks.length}`,
          tile: hallTile(catalog(cfg), 'dc_l', hall.racks.length),
          heightUnits: 42,
          servers: [],
        });
    }
    let n = 0;
    for (const rack of hall.racks)
      for (let k = 0; k < Number(process.env.SEED_SERVERS ?? 8); k++) {
        n++;
        rack.servers.push({
          id: `srv_big_${n}`,
          name: `Server H${n}`,
          chassis: { id: `ib_${n}`, componentId: 'chassis_8gpu', ageTicks: 0 },
          parts: [],
          on: false,
          status: 'off',
          modelId: null,
          downUntil: 0,
        });
      }
  }
  if (process.argv[3] === 'contracts') {
    c.research.completed.push('B1', 'M1');
    const until = state.tick + 72;
    c.contracts.offers.push(
      {
        id: 'ct_seed1',
        templateId: 'chat_sla',
        kind: 'service',
        customer: 'Kanzlei Berger & Partner',
        name: 'Chatbot für den Kundendienst',
        service: 'chat',
        volume: 1,
        feePerHour: 2.4,
        sla: 0.99,
        minQuality: 40,
        penalty: 115,
        days: 30,
        expiresAt: until,
      },
      {
        id: 'ct_seed2',
        templateId: 'training_job',
        kind: 'training',
        customer: 'Logistik Hansen',
        name: 'Modell mit Firmendaten trainieren',
        ceHours: 2000,
        pay: 240,
        penalty: 72,
        days: 10,
        expiresAt: until,
      },
    );
  }
  ctx.store.writeSave(
    worldId,
    'admin',
    state.tick,
    state.schemaVersion,
    zstdCompressSync(Buffer.from(JSON.stringify(state))),
    'Testvorbereitung Phase 2',
  );
  console.log(`world ${worldId} prepared for ${username} (slot 1, phase ${c.phase})`);
} finally {
  ctx.close();
}
