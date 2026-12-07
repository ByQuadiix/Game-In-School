import { siteMaxPowerW } from './actions.ts';
import type { Catalog } from './catalog.ts';
import type { Company, Server, Site } from './types.ts';

export interface SiteSpec {
  powerKw: number;
  coolingKw: number;
  pue: number;
}

/** Effective values of a site: base config + built upgrades + extra power (electrician). */
export function siteSpec(site: Site, cat: Catalog): SiteSpec {
  const def = cat.site(site.type);
  if (def.colocation) {
    // Rented racks: power budget per rack, cooling by the provider.
    const kw = def.power_capacity_kw + site.racks.length * def.colocation.rack_power_kw;
    return {
      powerKw: kw + site.extraPowerKw,
      coolingKw: Math.max(def.cooling_capacity_kw, kw * 1.2),
      pue: def.pue,
    };
  }
  let powerKw = def.power_capacity_kw;
  let coolingKw = def.cooling_capacity_kw;
  let pue = def.pue;
  for (const id of site.upgrades) {
    const up = def.upgrades.find((u) => u.id === id);
    if (!up?.set) continue;
    powerKw = up.set.power_capacity_kw ?? powerKw;
    coolingKw = up.set.cooling_capacity_kw ?? coolingKw;
    pue = up.set.pue ?? pue;
  }
  // Own sites feel the climate of their region (cold air: cheaper cooling).
  pue = Math.max(1.05, pue + cat.region(site.regionId).pue_add);
  return { powerKw: powerKw + site.extraPowerKw, coolingKw, pue };
}

/** Outside temperature of a site: the region for own sites, the provider's room otherwise. */
export function siteAmbientC(site: Site, cat: Catalog): number {
  const def = cat.site(site.type);
  return def.kind === 'own' ? cat.region(site.regionId).ambient_c : def.thermal.ambient_c;
}

/** Reputation bonus for running servers in regions with green power (once per region). */
export function regionReputation(c: Company, cat: Catalog): number {
  const regions = new Set(
    c.sites.filter((s) => s.racks.some((r) => r.servers.some((x) => x.on))).map((s) => s.regionId),
  );
  return [...regions].reduce((a, id) => a + cat.region(id).reputation_bonus, 0);
}

/**
 * Phase 1 is done when the garage cannot grow any more (CONCEPT 5.10): no bigger
 * grid connection left and it is >= 85 % used at full load, or no rack left to
 * add and every rack is full.
 */
export function siteMaxedOut(site: Site, cat: Catalog): boolean {
  const def = cat.site(site.type);
  const spec = siteSpec(site, cat);
  const open = def.upgrades.filter((u) => !site.upgrades.includes(u.id));
  const morePower = open.some(
    (u) => (u.set?.power_capacity_kw ?? 0) > spec.powerKw - site.extraPowerKw,
  );
  const moreRacks = open.some((u) => u.add_rack);
  const heOf = (s: Server) => cat.componentOf(s.chassis.componentId, 'chassis')?.height_units ?? 0;
  const racksFull = site.racks.every(
    (r) => r.heightUnits - r.servers.reduce((a, s) => a + heOf(s), 0) < 2,
  );
  const powerFull = siteMaxPowerW(site, cat) / 1000 >= spec.powerKw * 0.85;
  return (!morePower && powerFull) || (!moreRacks && racksFull);
}

/** Monthly rent of a site: base rent + rented racks (colocation). */
export function siteRentPerMonth(site: Site, cat: Catalog): number {
  const def = cat.site(site.type);
  return (
    def.rent_per_month +
    (def.colocation ? def.colocation.rack_rent_per_month * site.racks.length : 0)
  );
}

/** Free height units per rack, minus servers already on their way there. */
export function rackFreeHe(site: Site, rackId: string, cat: Catalog, incomingHe = 0): number {
  const rack = site.racks.find((r) => r.id === rackId);
  if (!rack) return 0;
  const used = rack.servers.reduce(
    (a, s) => a + (cat.componentOf(s.chassis.componentId, 'chassis')?.height_units ?? 0),
    0,
  );
  return rack.heightUnits - used - incomingHe;
}

/** Tile for the n-th rented rack in a colocation cage: rows with an aisle in between. */
export function colocationTile(site: Site, cat: Catalog, index: number): [number, number] {
  const [w] = cat.site(site.type).size;
  const perRow = Math.max(1, w - 2);
  return [1 + (index % perRow), 1 + Math.floor(index / perRow) * 3];
}
