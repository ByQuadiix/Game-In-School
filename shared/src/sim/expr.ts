// Tiny, safe expression language for event conditions (CONCEPT 7.3: no eval).
// Grammar:  or := and ('||' and)* ; and := not ('&&' not)* ; not := '!' not | cmp
//           cmp := sum (('<'|'<='|'>'|'>='|'=='|'!=') sum)? ; sum := prod (('+'|'-') prod)*
//           prod := unary (('*'|'/') unary)* ; unary := '-' unary | atom
//           atom := number | identifier(.identifier)* | '(' or ')'
// Booleans are numbers: true = 1, false = 0.

export type Expr =
  | { k: 'num'; v: number }
  | { k: 'var'; name: string }
  | { k: 'not'; e: Expr }
  | { k: 'neg'; e: Expr }
  | { k: 'bin'; op: string; a: Expr; b: Expr };

type Tok = { t: 'num'; v: number } | { t: 'id'; v: string } | { t: 'op'; v: string };

const OPS = ['&&', '||', '<=', '>=', '==', '!=', '<', '>', '+', '-', '*', '/', '!', '(', ')'];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i]!;
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const num = /^\d+(\.\d+)?/.exec(src.slice(i));
    if (num) {
      out.push({ t: 'num', v: Number(num[0]) });
      i += num[0].length;
      continue;
    }
    const id = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z0-9_]+)*/.exec(src.slice(i));
    if (id) {
      out.push({ t: 'id', v: id[0] });
      i += id[0].length;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new Error(`Unerwartetes Zeichen „${ch}“ an Stelle ${i + 1}`);
    out.push({ t: 'op', v: op });
    i += op.length;
  }
  return out;
}

export function parseExpr(src: string): Expr {
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (...v: string[]) => {
    const t = peek();
    return t?.t === 'op' && v.includes(t.v) ? t.v : null;
  };
  const expectOp = (v: string) => {
    if (!isOp(v)) throw new Error(`„${v}“ erwartet`);
    p++;
  };
  const binary =
    (next: () => Expr, ...ops: string[]) =>
    (): Expr => {
      let a = next();
      for (let op = isOp(...ops); op; op = isOp(...ops)) {
        p++;
        a = { k: 'bin', op, a, b: next() };
      }
      return a;
    };
  const atom = (): Expr => {
    const t = peek();
    if (!t) throw new Error('Ausdruck endet unerwartet');
    if (t.t === 'num') {
      p++;
      return { k: 'num', v: t.v };
    }
    if (t.t === 'id') {
      p++;
      return { k: 'var', name: t.v };
    }
    if (isOp('(')) {
      p++;
      const e = or();
      expectOp(')');
      return e;
    }
    throw new Error(`Unerwartetes „${t.v}“`);
  };
  const unary = (): Expr => {
    if (isOp('-')) {
      p++;
      return { k: 'neg', e: unary() };
    }
    return atom();
  };
  const prod = binary(unary, '*', '/');
  const sum = binary(prod, '+', '-');
  const cmp = (): Expr => {
    const a = sum();
    const op = isOp('<', '<=', '>', '>=', '==', '!=');
    if (!op) return a;
    p++;
    return { k: 'bin', op, a, b: sum() };
  };
  const not = (): Expr => {
    if (isOp('!')) {
      p++;
      return { k: 'not', e: not() };
    }
    return cmp();
  };
  const and = binary(not, '&&');
  const or: () => Expr = binary(and, '||');

  const e = or();
  if (p < toks.length) throw new Error(`Unerwartetes „${String(toks[p]!.v)}“`);
  return e;
}

export function exprVariables(e: Expr, out = new Set<string>()): Set<string> {
  switch (e.k) {
    case 'var':
      out.add(e.name);
      break;
    case 'not':
    case 'neg':
      exprVariables(e.e, out);
      break;
    case 'bin':
      exprVariables(e.a, out);
      exprVariables(e.b, out);
      break;
  }
  return out;
}

/** Evaluates; unknown variables count as 0. */
export function evalExpr(e: Expr, vars: (name: string) => number | undefined): number {
  switch (e.k) {
    case 'num':
      return e.v;
    case 'var':
      return vars(e.name) ?? 0;
    case 'not':
      return evalExpr(e.e, vars) ? 0 : 1;
    case 'neg':
      return -evalExpr(e.e, vars);
    case 'bin': {
      const a = evalExpr(e.a, vars);
      if (e.op === '&&') return a && evalExpr(e.b, vars) ? 1 : 0;
      if (e.op === '||') return a || evalExpr(e.b, vars) ? 1 : 0;
      const b = evalExpr(e.b, vars);
      switch (e.op) {
        case '+':
          return a + b;
        case '-':
          return a - b;
        case '*':
          return a * b;
        case '/':
          return b === 0 ? 0 : a / b;
        case '<':
          return a < b ? 1 : 0;
        case '<=':
          return a <= b ? 1 : 0;
        case '>':
          return a > b ? 1 : 0;
        case '>=':
          return a >= b ? 1 : 0;
        case '==':
          return a === b ? 1 : 0;
        case '!=':
          return a !== b ? 1 : 0;
      }
      throw new Error(`Unknown operator ${e.op}`);
    }
  }
}

const cache = new Map<string, Expr>();
/** Parses once per source string. */
export function compiled(src: string): Expr {
  let e = cache.get(src);
  if (!e) {
    e = parseExpr(src);
    cache.set(src, e);
  }
  return e;
}

/** Variable names an expression may use (see config/events.yaml). */
export const EXPR_VARIABLE_PATTERNS: RegExp[] = [
  /^company\.(money|reputation|servers_running|servers_total|utilization|technicians|phase|bots|sites)$/,
  /^market\.gpu_scarcity$/,
  /^staff\.(researcher|technician|sales|support|security)$/,
  /^time\.(day|hour)$/,
  /^research\.[A-Za-z0-9_]+$/,
  /^site\.(load_ratio|temperature|servers_running|own|grid_risk|cooling_ratio|outside_c)$/,
  /^region\.[a-z0-9_]+\.servers$/,
  /^site\.upgrade\.[a-z0-9_]+$/,
  /^server\.(running|age_days)$/,
  /^build\.(remaining|total)$/,
];

/** Problems with an expression (syntax, unknown variables), for config validation. */
export function checkExpr(src: string): string[] {
  try {
    const vars = exprVariables(parseExpr(src));
    return [...vars]
      .filter((v) => !EXPR_VARIABLE_PATTERNS.some((re) => re.test(v)))
      .map((v) => `unbekannte Variable „${v}“`);
  } catch (err) {
    return [(err as Error).message];
  }
}
