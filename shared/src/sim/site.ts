import { siteMaxPowerW } from './actions.ts';
import type { Catalog } from './catalog.ts';
import type { Server, Site } from './types.ts';

export interface SiteSpec {
  powerKw: number;
  coolingKw: number;
  pue: number;
}

/** Effective values of a site: base config + built upgrades + extra power (electrician). */
export function siteSpec(site: Site, cat: Catalog): SiteSpec {
  const def = cat.site(site.type);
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
  return { powerKw: powerKw + site.extraPowerKw, coolingKw, pue };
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
