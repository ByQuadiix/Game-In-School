// Minimal structural JSON diff for state updates (CONCEPT 4.2: deltas, not full
// snapshots). Objects are compared key by key; arrays are replaced as a whole
// unless they have the same length, then compared element by element.

export type Path = (string | number)[];
/** [path, value] sets; [path] (no value) deletes. */
export type PatchOp = [Path] | [Path, unknown];

type Json = unknown;
const isObj = (v: Json): v is Record<string, Json> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

export function diff(a: Json, b: Json, path: Path = [], out: PatchOp[] = []): PatchOp[] {
  if (Object.is(a, b)) return out;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) {
      out.push([path, b]);
      return out;
    }
    for (let i = 0; i < a.length; i++) diff(a[i], b[i], [...path, i], out);
    return out;
  }
  if (isObj(a) && isObj(b)) {
    for (const k of Object.keys(a)) if (!(k in b)) out.push([[...path, k]]);
    for (const k of Object.keys(b)) {
      if (!(k in a)) out.push([[...path, k], b[k]]);
      else diff(a[k], b[k], [...path, k], out);
    }
    return out;
  }
  out.push([path, b]);
  return out;
}

/** Applies ops to `target` in place and returns the (possibly replaced) root. */
export function applyPatch<T>(target: T, ops: PatchOp[]): T {
  let root: unknown = target;
  for (const op of ops) {
    const [path] = op;
    if (path.length === 0) {
      root = op.length === 2 ? op[1] : undefined;
      continue;
    }
    let node = root as Record<string | number, unknown>;
    for (let i = 0; i < path.length - 1; i++)
      node = node[path[i]!] as Record<string | number, unknown>;
    const key = path[path.length - 1]!;
    if (op.length === 2) node[key] = op[1];
    else delete node[key];
  }
  return root as T;
}
