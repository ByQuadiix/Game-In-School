import type { GameConfig } from '../config/schemas.ts';
import type { Catalog } from './catalog.ts';
import { applyEffects } from './effects.ts';
import { modMul } from './modifiers.ts';
import { staffFp } from './staff.ts';
import { HOURS_PER_DAY, type Company, type WorldState } from './types.ts';

type Node = GameConfig['research']['nodes'][number];

export type ResearchState = 'done' | 'active' | 'queued' | 'available' | 'locked' | 'phase';

export function researchState(c: Company, node: Node): ResearchState {
  if (c.research.completed.includes(node.id)) return 'done';
  if (c.research.active?.nodeId === node.id) return 'active';
  if (c.research.queue.includes(node.id)) return 'queued';
  if (c.phase < node.from_phase) return 'phase';
  return node.requires.every((r) => c.research.completed.includes(r)) ? 'available' : 'locked';
}

/** Research points per hour: the founder (phase 1), bots scaled by difficulty. */
export function fpPerHour(state: WorldState, c: Company, cat: Catalog): number {
  const level = cat.config.difficulty.levels[state.settings.difficulty];
  const botMul = c.controller.kind === 'bot' ? (level?.bot_research_mul ?? 1) : 1;
  return (
    (cat.config.economy.research.founder_fp_per_hour + staffFp(c, cat)) *
    modMul(c, 'fp_rate') *
    botMul
  );
}

/** Starts the first queued node whose requirements and data are there. */
function startNext(state: WorldState, c: Company, cat: Catalog): void {
  if (c.research.active) return;
  for (const id of c.research.queue) {
    const node = cat.config.research.nodes.find((n) => n.id === id);
    if (!node) continue;
    if (!node.requires.every((r) => c.research.completed.includes(r))) continue;
    if (c.dataPoints < node.data_points) continue;
    c.dataPoints -= node.data_points;
    c.research.queue = c.research.queue.filter((q) => q !== id);
    c.research.active = { nodeId: id, fp: 0, ceHours: 0, startedAt: state.tick };
    return;
  }
}

/** Is the active job a training run (it gets the reserved compute)? */
export function activeTraining(c: Company, cat: Catalog): Node | null {
  const job = c.research.active;
  if (!job) return null;
  const node = cat.config.research.nodes.find((n) => n.id === job.nodeId);
  return node?.kind === 'training' ? node : null;
}

/**
 * Per tick: research points, training compute, completion (CONCEPT 6.1: FP and a
 * minimum duration; training also needs CE hours). Returns completed node ids.
 */
export function researchTick(
  state: WorldState,
  c: Company,
  cat: Catalog,
  trainingCe: number,
): string[] {
  startNext(state, c, cat);
  const job = c.research.active;
  if (!job) return [];
  const node = cat.config.research.nodes.find((n) => n.id === job.nodeId);
  if (!node) {
    c.research.active = null;
    return [];
  }
  job.fp += fpPerHour(state, c, cat);
  job.ceHours += trainingCe;
  const elapsed = state.tick + 1 - job.startedAt;
  const done =
    job.fp >= node.cost_fp &&
    elapsed >= node.duration_days * HOURS_PER_DAY &&
    job.ceHours >= node.training_ce_hours;
  if (!done) return [];
  c.research.completed.push(node.id);
  c.research.active = null;
  applyEffects(node.effects, {
    state,
    company: c,
    cat,
    siteId: null,
    serverId: null,
    source: `research:${node.id}`,
    severity: 1,
  });
  c.log.push({ tick: state.tick, code: 'research_done', params: { nodeId: node.id } });
  startNext(state, c, cat);
  return [node.id];
}

/** Puts a node into the queue (and starts it if nothing runs). */
export function queueResearch(
  state: WorldState,
  c: Company,
  cat: Catalog,
  nodeId: string,
): 'ok' | 'unknown' | 'done' | 'already' | 'locked' | 'not_enough_data' | 'phase' {
  const node = cat.config.research.nodes.find((n) => n.id === nodeId);
  if (!node) return 'unknown';
  const st = researchState(c, node);
  if (st === 'done') return 'done';
  if (st === 'active' || st === 'queued') return 'already';
  if (st === 'phase') return 'phase';
  // Requirements must be done or come earlier in the queue.
  const planned = new Set([
    ...c.research.completed,
    ...c.research.queue,
    ...(c.research.active ? [c.research.active.nodeId] : []),
  ]);
  if (!node.requires.every((r) => planned.has(r))) return 'locked';
  if (
    !c.research.active &&
    node.requires.every((r) => c.research.completed.includes(r)) &&
    c.dataPoints < node.data_points
  ) {
    return 'not_enough_data';
  }
  c.research.queue.push(nodeId);
  startNext(state, c, cat);
  return 'ok';
}

/** Cancels a queued or running node (progress of a running node is lost). */
export function cancelResearch(c: Company, nodeId: string): boolean {
  if (c.research.active?.nodeId === nodeId) {
    c.research.active = null;
    return true;
  }
  const before = c.research.queue.length;
  c.research.queue = c.research.queue.filter((q) => q !== nodeId);
  return c.research.queue.length !== before;
}
