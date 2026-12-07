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
    /** Chat price (for older clients); all prices in `prices`. */
    price: number;
    prices: Record<string, number>;
    reputation: number;
    shares: Record<string, number>;
    /** Insolvent companies are out of the market (public, M6 monopoly progress). */
    status: 'active' | 'bankrupt';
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
        price: c.prices.chat ?? 0,
        prices: c.prices,
        reputation: Math.round(c.reputation),
        shares: c.shares,
        status: c.status,
      })),
  });
}
