import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../config/index.ts';
import type { VictoryKind } from '../config/schemas.ts';
import { applyAction } from './actions.ts';
import { catalog } from './catalog.ts';
import { createWorld } from './create.ts';
import { migrateState } from './migrate.ts';
import { tick } from './tick.ts';
import { victoryProgress } from './victory.ts';

const base = loadConfig(resolve(import.meta.dirname, '../../../config')).config;
const cat = catalog(base);

function world(victory: VictoryKind[]) {
  const s = createWorld(base, {
    seed: 4,
    difficulty: 'normal',
    victory,
    companies: [
      { name: 'Spieler', controller: { kind: 'human', accountId: 1 } },
      { name: 'BilligByte', controller: { kind: 'bot', personality: 'billigbyte' } },
    ],
  });
  const [cid, botId] = Object.keys(s.companies) as [string, string];
  return { s, cid, c: s.companies[cid]!, bot: s.companies[botId]! };
}
const day = (s: ReturnType<typeof world>['s']) => {
  for (let i = 0; i < 24; i++) tick(s, base);
};

describe('victory (M6)', () => {
  it('default is an endless game without goals', () => {
    const s = createWorld(base, { seed: 1, difficulty: 'normal', companies: [] });
    expect(s.settings.victory).toEqual(['endless']);
  });

  it('monopoly: all bots out of the market; the game goes on afterwards', () => {
    const { s, cid, c, bot } = world(['monopoly']);
    day(s);
    expect(c.victory ?? null).toBeNull();
    bot.status = 'bankrupt';
    const alerts: string[] = [];
    for (let i = 0; i < 24; i++) alerts.push(...tick(s, base).alerts.map((a) => a.code));
    expect(c.victory).toMatchObject({ kind: 'monopoly', seen: false });
    expect(alerts).toContain('victory');
    expect(applyAction(s, cid, { type: 'acknowledgeVictory' }, base)).toEqual({ ok: true });
    expect(c.victory!.seen).toBe(true);
    day(s); // endless: nothing breaks, no second victory
    expect(c.log.filter((l) => l.code === 'victory')).toHaveLength(1);
  });

  it('market leader: needs the share for the configured number of days in a row', () => {
    const { s, c } = world(['market_leader']);
    const need = base.economy.victory.market_leader;
    day(s);
    // Pretend a dominant share every day.
    for (let d = 0; d < need.days - 1; d++) {
      c.history.at(-1)!.marketShares = { [c.id]: need.share + 0.01 };
      c.leadDays = d;
    }
    c.leadDays = need.days - 1;
    c.history.at(-1)!.marketShares = { [c.id]: need.share + 0.01 };
    expect(victoryProgress(s, c, cat)[0]!.done).toBe(false);
    // The next day end checks the share of that day: without a real share the streak breaks.
    day(s);
    expect(c.leadDays).toBe(0);
    expect(c.victory ?? null).toBeNull();
  });

  it('technology: best quality everywhere and 90 % of the research tree', () => {
    const { s, c } = world(['technology']);
    const p = victoryProgress(s, c, cat)[0]!;
    expect(p.done).toBe(false);
    expect(p.detail.services).toBe(3);
    c.research.completed = base.research.nodes.map((n) => n.id);
    expect(victoryProgress(s, c, cat)[0]!.detail.researched).toBe(1);
    expect(victoryProgress(s, c, cat)[0]!.done).toBe(false); // no servers yet
  });

  it('old worlds become endless games (schema v13)', () => {
    const { s } = world(['monopoly']);
    const old = structuredClone(s) as unknown as {
      schemaVersion: number;
      settings: Record<string, unknown>;
    };
    old.schemaVersion = 12;
    delete old.settings.victory;
    expect(migrateState(old).settings.victory).toEqual(['endless']);
  });
});
