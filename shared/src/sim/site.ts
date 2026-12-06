import type { Catalog } from './catalog.ts';
import type { Site } from './types.ts';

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
