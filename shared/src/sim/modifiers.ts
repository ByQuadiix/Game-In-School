import type { ModifierTarget } from '../config/schemas.ts';
import type { Company, Modifier } from './types.ts';

const applies = (m: Modifier, target: ModifierTarget, siteId?: string | null) =>
  m.target === target && (m.siteId === null || siteId === undefined || m.siteId === siteId);

/** Product of all multiplicative modifiers for a target (1 if none). */
export function modMul(c: Company, target: ModifierTarget, siteId?: string | null): number {
  let v = 1;
  for (const m of c.modifiers) if (m.op === 'mul' && applies(m, target, siteId)) v *= m.value;
  return v;
}

/** Sum of all additive modifiers for a target (0 if none). */
export function modAdd(c: Company, target: ModifierTarget, siteId?: string | null): number {
  let v = 0;
  for (const m of c.modifiers) if (m.op === 'add' && applies(m, target, siteId)) v += m.value;
  return v;
}

export function expireModifiers(c: Company, tick: number): void {
  if (c.modifiers.some((m) => m.until !== null && m.until <= tick)) {
    c.modifiers = c.modifiers.filter((m) => m.until === null || m.until > tick);
  }
}
