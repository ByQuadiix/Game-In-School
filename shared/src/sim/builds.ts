import { applyAction } from './actions.ts';
import type { Catalog } from './catalog.ts';
import { newId } from './create.ts';
import { modMul } from './modifiers.ts';
import { fitsModel, serverStats } from './server.ts';
import { rackFreeHe } from './site.ts';
import { staffCount } from './staff.ts';
import { addLog } from './tick.ts';
import type { BuildOrder, Company, Item, Server, Site, WorldState } from './types.ts';

// Blueprints (M4): a saved server build is ordered n times at once; technicians
// assemble the servers automatically as soon as the parts are there.

export const MAX_BLUEPRINTS = 10;
export const MAX_BUILD_ORDERS = 10;

/** Servers per game hour all technicians together assemble. */
export function assemblyRate(c: Company, cat: Catalog): number {
  const hours = cat.config.staff.roles.find((r) => r.id === 'technician')?.assembly_hours;
  if (!hours) return 0;
  return staffCount(c, 'technician') / hours;
}

/** Component ids of one server of the order (chassis first). */
const kitOf = (o: { chassis: string; parts: string[] }) => [o.chassis, ...o.parts];

/** Takes one complete kit out of the order's items, or null if parts are missing. */
function takeKit(o: BuildOrder): { chassis: Item; parts: Item[] } | null {
  const pool = [...o.items];
  const picked: Item[] = [];
  for (const cid of kitOf(o)) {
    const i = pool.findIndex((x) => x.componentId === cid);
    if (i < 0) return null;
    picked.push(pool.splice(i, 1)[0]!);
  }
  o.items = pool;
  return { chassis: picked[0]!, parts: picked.slice(1) };
}

const hasKit = (o: BuildOrder) => {
  const pool = o.items.map((x) => x.componentId);
  return kitOf(o).every((cid) => {
    const i = pool.indexOf(cid);
    if (i < 0) return false;
    pool.splice(i, 1);
    return true;
  });
};

/** First rack of the site with room for the chassis (servers moving there count). */
function freeRack(c: Company, site: Site, chassisId: string, cat: Catalog) {
  const he = cat.componentOf(chassisId, 'chassis')?.height_units ?? 0;
  const heOf = (s: Server) => cat.componentOf(s.chassis.componentId, 'chassis')?.height_units ?? 0;
  return site.racks.find((r) => {
    const incoming = c.transit
      .filter((t) => t.toRackId === r.id)
      .reduce((a, t) => a + heOf(t.server), 0);
    return rackFreeHe(site, r.id, cat, incoming) >= he;
  });
}

/** Assembly stops while an event about the order waits for an answer or after a delay. */
const paused = (state: WorldState, c: Company, o: BuildOrder) =>
  (o.pausedUntil ?? 0) > state.tick || (!!o.id && c.events.active?.orderId === o.id);

/** Orders the technicians are working on right now (for events with scope "build"). */
export function assemblingOrders(state: WorldState, c: Company, cat: Catalog): BuildOrder[] {
  if (assemblyRate(c, cat) <= 0) return [];
  return c.buildOrders.filter(
    (o) =>
      o.remaining > 0 &&
      !o.blocked &&
      !paused(state, c, o) &&
      c.sites.some((s) => s.id === o.siteId) &&
      hasKit(o),
  );
}

/** Hourly: technicians assemble servers of the build orders, oldest order first. */
export function assembleOrders(state: WorldState, c: Company, cat: Catalog): void {
  if (!c.buildOrders.length) return;
  let work = assemblyRate(c, cat);
  for (const o of [...c.buildOrders]) {
    const site = c.sites.find((s) => s.id === o.siteId);
    if (!site) {
      // Site closed meanwhile: the parts go back to the stock.
      cancelOrder(c, o);
      continue;
    }
    if (paused(state, c, o)) continue;
    while (work > 0 && o.remaining > 0 && hasKit(o)) {
      const use = Math.min(work, 1 - o.progress);
      o.progress += use;
      work -= use;
      if (o.progress < 1 - 1e-9) break;
      const rack = freeRack(c, site, o.chassis, cat);
      if (!rack) {
        if (!o.blocked)
          addLog(c, { tick: state.tick, code: 'build_no_space', params: { name: o.name } });
        o.blocked = true;
        o.progress = 1;
        break;
      }
      o.blocked = false;
      o.progress = 0;
      buildOne(state, c, o, rack, cat);
    }
    if (o.remaining <= 0) {
      c.buildOrders = c.buildOrders.filter((x) => x !== o);
      c.inventory.push(...o.items); // leftovers (should not happen)
      addLog(c, { tick: state.tick, code: 'build_done', params: { name: o.name, count: o.total } });
    }
  }
}

function buildOne(
  state: WorldState,
  c: Company,
  o: BuildOrder,
  rack: Site['racks'][number],
  cat: Catalog,
): void {
  const kit = takeKit(o)!;
  const n = c.sites.flatMap((s) => s.racks).reduce((a, r) => a + r.servers.length, 0) + 1;
  const server: Server = {
    id: newId(state, 'srv'),
    name: `Server ${n}`,
    chassis: kit.chassis,
    parts: kit.parts,
    on: false,
    status: 'off',
    modelId: null,
    downUntil: 0,
  };
  if (o.modelId && fitsModel(serverStats(server, cat), cat, o.modelId, modMul(c, 'vram_need')))
    server.modelId = o.modelId;
  rack.servers.push(server);
  o.remaining--;
  const started =
    o.autoStart &&
    applyAction(state, c.id, { type: 'setServerPower', serverId: server.id, on: true }, cat.config)
      .ok;
  addLog(c, {
    tick: state.tick,
    code: o.autoStart && !started ? 'build_server_off' : 'build_server',
    params: { name: o.name, server: server.name },
  });
}

/** Ends an order: reserved parts go to the stock; parts still on the way follow there. */
export function cancelOrder(c: Company, o: BuildOrder): void {
  c.inventory.push(...o.items);
  o.items = [];
  for (const d of c.deliveries) if (d.orderId === o.id) delete d.orderId;
  c.buildOrders = c.buildOrders.filter((x) => x !== o);
}
