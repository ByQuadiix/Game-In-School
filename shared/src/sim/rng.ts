// Deterministic PRNG (sfc32). The 4-word state lives inside the world state, so
// the same state + the same actions always give the same result (CLAUDE.md 7).

export type RngState = [number, number, number, number];

/** Expands a 32-bit seed into a well-mixed sfc32 state (splitmix32). */
export function seedRng(seed: number): RngState {
  let x = seed >>> 0;
  const next = () => {
    x = (x + 0x9e3779b9) >>> 0;
    let z = x;
    z = Math.imul(z ^ (z >>> 16), 0x85ebca6b) >>> 0;
    z = Math.imul(z ^ (z >>> 13), 0xc2b2ae35) >>> 0;
    return (z ^ (z >>> 16)) >>> 0;
  };
  const s: RngState = [next(), next(), next(), next()];
  for (let i = 0; i < 12; i++) rngNext(s);
  return s;
}

/** Next float in [0, 1). Mutates the state in place. */
export function rngNext(s: RngState): number {
  let [a, b, c, d] = s;
  const t = (((a + b) | 0) + d) | 0;
  d = (d + 1) | 0;
  a = b ^ (b >>> 9);
  b = (c + (c << 3)) | 0;
  c = (c << 21) | (c >>> 11);
  c = (c + t) | 0;
  s[0] = a >>> 0;
  s[1] = b >>> 0;
  s[2] = c >>> 0;
  s[3] = d >>> 0;
  return (t >>> 0) / 4294967296;
}

/** Uniform float in [min, max). */
export const rngRange = (s: RngState, min: number, max: number) => min + rngNext(s) * (max - min);
