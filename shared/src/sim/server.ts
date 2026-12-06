import type { Catalog } from './catalog.ts';
import type { Server } from './types.ts';

/** Reasons why a server cannot be switched on (keys for UI texts). */
export type ServerProblem =
  'no_gpu' | 'no_cpu' | 'no_ram' | 'no_storage' | 'no_psu' | 'psu_too_small';

export interface ServerStats {
  gpuCount: number;
  ramCount: number;
  /** Raw compute of all GPUs. */
  ceRaw: number;
  /** Compute after CPU and RAM limits (before temperature). */
  ce: number;
  vramGb: number;
  ramGb: number;
  cores: number;
  /** Sum of the components' power at full load (DC side), W. */
  loadW: number;
  psuMaxW: number;
  psuEfficiency: number;
  heightUnits: number;
  gpuSlots: number;
  ramSlots: number;
  problems: ServerProblem[];
  /** Compute limits that reduce ce, for UI hints. */
  limits: ('cpu_bottleneck' | 'ram_too_small')[];
}

export function serverStats(server: Server, cat: Catalog): ServerStats {
  const rules = cat.config.economy.server_rules;
  const chassis = cat.componentOf(server.chassis.componentId, 'chassis');
  let gpuCount = 0;
  let ramCount = 0;
  let ceRaw = 0;
  let vramGb = 0;
  let ramGb = 0;
  let cores = 0;
  let storage = 0;
  let loadW = chassis?.power_w ?? 0;
  let psuMaxW = 0;
  let psuEfficiency = 1;
  for (const part of server.parts) {
    const c = cat.component(part.componentId);
    loadW += c.power_w;
    switch (c.type) {
      case 'gpu':
        gpuCount++;
        ceRaw += c.ce;
        vramGb += c.vram_gb;
        break;
      case 'cpu':
        cores += c.cores;
        break;
      case 'ram':
        ramCount++;
        ramGb += c.gb;
        break;
      case 'storage':
        storage++;
        break;
      case 'psu':
        psuMaxW = c.max_w;
        psuEfficiency = c.efficiency;
        break;
    }
  }

  const problems: ServerProblem[] = [];
  if (gpuCount === 0) problems.push('no_gpu');
  if (cores === 0) problems.push('no_cpu');
  if (ramCount === 0) problems.push('no_ram');
  if (storage === 0) problems.push('no_storage');
  if (psuMaxW === 0) problems.push('no_psu');
  else if (loadW > psuMaxW * rules.psu_headroom) problems.push('psu_too_small');

  const limits: ServerStats['limits'] = [];
  let ce = ceRaw;
  const coresNeeded = gpuCount * rules.cores_per_gpu;
  if (cores > 0 && cores < coresNeeded) {
    ce *= cores / coresNeeded;
    limits.push('cpu_bottleneck');
  }
  if (ramCount > 0 && ramGb < vramGb * rules.ram_per_vram) {
    ce *= rules.ram_malus;
    limits.push('ram_too_small');
  }

  return {
    gpuCount,
    ramCount,
    ceRaw,
    ce,
    vramGb,
    ramGb,
    cores,
    loadW,
    psuMaxW,
    psuEfficiency,
    heightUnits: chassis?.height_units ?? 0,
    gpuSlots: chassis?.gpu_slots ?? 0,
    ramSlots: chassis?.ram_slots ?? 0,
    problems,
    limits,
  };
}

/** Power drawn from the wall (W) at the given utilization 0..1. */
export function wallPowerW(stats: ServerStats, utilization: number, idleRatio: number): number {
  const u = Math.max(0, Math.min(1, utilization));
  return (stats.loadW * (idleRatio + (1 - idleRatio) * u)) / (stats.psuEfficiency || 1);
}

/** Whether the server's VRAM can hold the model (vramMul: e.g. 0.6 after quantization). */
export function fitsModel(
  stats: ServerStats,
  cat: Catalog,
  modelId: string | null,
  vramMul = 1,
): boolean {
  if (!modelId) return false;
  const m = cat.model(modelId);
  return !!m && stats.vramGb >= m.vram_gb * vramMul;
}

/** Throughput in million tokens per hour (0 when off or no model). */
export function serverCapacity(
  server: Server,
  stats: ServerStats,
  cat: Catalog,
  ceMul: number,
  vramMul = 1,
): number {
  if (!server.on || !server.modelId) return 0;
  const m = cat.model(server.modelId);
  if (!m || stats.vramGb < m.vram_gb * vramMul) return 0;
  return (stats.ce * ceMul) / m.ce_per_unit;
}
