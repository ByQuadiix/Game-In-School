import { describe, expect, it } from 'vitest';
import { applyPatch, diff } from './patch.ts';

describe('diff / applyPatch', () => {
  const cases: [unknown, unknown][] = [
    [
      { a: 1, b: { c: [1, 2, 3] } },
      { a: 2, b: { c: [1, 5, 3] }, d: 'x' },
    ],
    [{ a: [1, 2] }, { a: [1, 2, 3] }],
    [{ a: { b: 1 }, z: true }, { a: null }],
    [
      {
        list: [
          { id: 1, v: 1 },
          { id: 2, v: 2 },
        ],
      },
      {
        list: [
          { id: 1, v: 1 },
          { id: 2, v: 3 },
        ],
      },
    ],
    [1, 2],
  ];
  it.each(cases)('round-trips %j -> %j', (a, b) => {
    const ops = diff(a, b);
    expect(applyPatch(structuredClone(a), ops)).toEqual(b);
  });
  it('produces small patches for small changes', () => {
    const a = { tick: 1, company: { money: 10, servers: [{ id: 's1', on: false }] } };
    const b = structuredClone(a);
    b.tick = 2;
    b.company.servers[0]!.on = true;
    expect(diff(a, b)).toEqual([
      [['tick'], 2],
      [['company', 'servers', 0, 'on'], true],
    ]);
    expect(diff(a, structuredClone(a))).toEqual([]);
  });
});
