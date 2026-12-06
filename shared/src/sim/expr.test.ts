import { describe, expect, it } from 'vitest';
import { checkExpr, evalExpr, parseExpr } from './expr.ts';

const ev = (src: string, vars: Record<string, number> = {}) =>
  evalExpr(parseExpr(src), (n) => vars[n]);

describe('expression language', () => {
  it('computes with precedence and booleans', () => {
    expect(ev('1 + 2 * 3')).toBe(7);
    expect(ev('(1 + 2) * 3')).toBe(9);
    expect(ev('-2 * -3')).toBe(6);
    expect(ev('10 / 4')).toBe(2.5);
    expect(ev('1 / 0')).toBe(0);
    expect(ev('3 > 2 && 2 > 3')).toBe(0);
    expect(ev('3 > 2 || 2 > 3')).toBe(1);
    expect(ev('!(1 == 1)')).toBe(0);
  });
  it('reads variables (unknown = 0)', () => {
    expect(
      ev('site.load_ratio > 0.85 && site.servers_running > 0', {
        'site.load_ratio': 0.9,
        'site.servers_running': 2,
      }),
    ).toBe(1);
    expect(ev('research.R4 == 1')).toBe(0);
  });
  it('rejects broken syntax and unknown variables', () => {
    expect(checkExpr('site.load_ratio >')).not.toEqual([]);
    expect(checkExpr('1 +* 2')).not.toEqual([]);
    expect(checkExpr('a ; b')).not.toEqual([]);
    expect(checkExpr('company.mony > 1')).toEqual(['unbekannte Variable „company.mony“']);
    expect(checkExpr('company.money > 1 && site.upgrade.ups == 1 && research.E1 == 1')).toEqual([]);
  });
  it('cannot run code', () => {
    expect(checkExpr('process.exit(1)')).not.toEqual([]);
    expect(checkExpr('constructor.constructor')).not.toEqual([]);
  });
});
