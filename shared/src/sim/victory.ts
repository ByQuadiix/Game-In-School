import type { VictoryKind } from '../config/schemas.ts';
import type { Catalog } from './catalog.ts';
import { serviceQualities } from './services.ts';
import type { Company, WorldState } from './types.ts';

// Victory conditions (CONCEPT 5.14, M6). Checked at the end of each day for human companies;
// after a victory the game goes on (endless mode).

export interface VictoryProgress {
  kind: VictoryKind;
  /** 0..1 */
  progress: number;
  done: boolean;
  /** Short facts for the UI. */
  detail: Record<string, number>;
}

/** Progress of every chosen victory condition for a company. */
export function victoryProgress(state: WorldState, c: Company, cat: Catalog): VictoryProgress[] {
  const v = cat.config.economy.victory;
  const others = Object.values(state.companies).filter((o) => o.id !== c.id);
  const bots = others.filter((o) => o.controller.kind === 'bot');
  return state.settings.victory
    .filter((k) => k !== 'endless')
    .map((kind): VictoryProgress => {
      if (kind === 'market_leader') {
        const share = c.history.at(-1)?.marketShares?.[c.id] ?? 0;
        const days = c.leadDays ?? 0;
        return {
          kind,
          progress: Math.min(1, days / v.market_leader.days),
          done: days >= v.market_leader.days,
          detail: { share, need: v.market_leader.share, days, needDays: v.market_leader.days },
        };
      }
      if (kind === 'monopoly') {
        const gone = bots.filter((b) => b.status === 'bankrupt').length;
        return {
          kind,
          progress: bots.length ? gone / bots.length : 0,
          done: bots.length > 0 && gone === bots.length,
          detail: { gone, bots: bots.length },
        };
      }
      // Technology: best quality in every service and most of the research tree.
      const mine = serviceQualities(c, cat, state.tick);
      const services = cat.config.customers.services.map((s) => s.id);
      const best = services.filter((svc) => {
        const q = mine[svc] ?? 0;
        return (
          q > 0 &&
          others.every(
            (o) => o.status === 'bankrupt' || (serviceQualities(o, cat, state.tick)[svc] ?? 0) < q,
          )
        );
      }).length;
      const nodes = cat.config.research.nodes.length;
      const researched = c.research.completed.length / Math.max(1, nodes);
      const needResearch = v.technology.research_share;
      return {
        kind,
        progress: 0.5 * (best / services.length) + 0.5 * Math.min(1, researched / needResearch),
        done: best === services.length && researched >= needResearch,
        detail: { best, services: services.length, researched, needResearch },
      };
    });
}

/** End of day: market-leader streak and victories. Returns the companies that just won. */
export function victoryEndOfDay(state: WorldState, cat: Catalog): string[] {
  const v = cat.config.economy.victory;
  const winners: string[] = [];
  for (const c of Object.values(state.companies)) {
    if (c.controller.kind !== 'human' || c.status !== 'active') continue;
    const share = c.history.at(-1)?.marketShares?.[c.id] ?? 0;
    c.leadDays = share >= v.market_leader.share ? (c.leadDays ?? 0) + 1 : 0;
    if (c.victory) continue;
    const won = victoryProgress(state, c, cat).find((p) => p.done);
    if (won) {
      c.victory = { kind: won.kind, tick: state.tick, seen: false };
      c.log.push({ tick: state.tick, code: 'victory', params: { kind: won.kind } });
      winners.push(c.id);
    }
  }
  return winners;
}
