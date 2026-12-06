import type { Company, Market, WorldSettings, WorldState } from './types.ts';

/**
 * What one player may see (CONCEPT 4.2 "Sichtbarkeit"): the own company in full,
 * the public market, and only public facts about other companies.
 */
export interface PlayerView {
  tick: number;
  settings: WorldSettings;
  market: Market;
  company: Company;
  /** Public facts only: price, market share, reputation (CONCEPT 4.2: no bot finances). */
  competitors: {
    id: string;
    name: string;
    bot: string | null;
    price: number;
    reputation: number;
    shares: Record<string, number>;
  }[];
}

export function playerView(state: WorldState, companyId: string): PlayerView {
  const company = state.companies[companyId];
  if (!company) throw new Error(`Unknown company ${companyId}`);
  return structuredClone({
    tick: state.tick,
    settings: state.settings,
    market: state.market,
    company,
    competitors: Object.values(state.companies)
      .filter((c) => c.id !== companyId)
      .map((c) => ({
        id: c.id,
        name: c.name,
        bot: c.controller.kind === 'bot' ? c.controller.personality : null,
        price: c.service.price,
        reputation: Math.round(c.reputation),
        shares: c.shares,
      })),
  });
}
