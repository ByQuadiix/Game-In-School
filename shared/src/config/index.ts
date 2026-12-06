import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { CONFIG_FILES, crossCheck, type ConfigName, type GameConfig } from './schemas.ts';

export * from './schemas.ts';

export interface LoadedConfig {
  config: GameConfig;
  /** Stable hash of the effective config; stored with each world (CONCEPT 9.3). */
  hash: string;
  /** Which override files were applied, for logging. */
  overrides: string[];
}

export class ConfigError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid configuration:\n  - ${problems.join('\n  - ')}`);
    this.name = 'ConfigError';
  }
}

type Plain = Record<string, unknown>;
const isPlain = (v: unknown): v is Plain =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Objects are merged recursively; arrays and scalars in the override replace the default. */
export function deepMerge(base: unknown, override: unknown): unknown {
  if (!isPlain(base) || !isPlain(override)) return override === undefined ? base : override;
  const out: Plain = { ...base };
  for (const [k, v] of Object.entries(override)) out[k] = deepMerge(base[k], v);
  return out;
}

function stableStringify(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableStringify).join(',')}]`;
  if (isPlain(v)) {
    const keys = Object.keys(v).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

function readYaml(path: string, problems: string[]): unknown {
  try {
    return parseYaml(readFileSync(path, 'utf8')) ?? {};
  } catch (err) {
    problems.push(`${path}: YAML-Fehler: ${(err as Error).message.split('\n')[0]}`);
    return undefined;
  }
}

/**
 * Loads every known config file from `defaultsDir`, applies optional files with the
 * same name from `overrideDir` and validates the result. Throws ConfigError listing
 * all problems; the caller keeps the previous config in that case.
 */
export function loadConfig(defaultsDir: string, overrideDir?: string): LoadedConfig {
  const problems: string[] = [];
  const overrides: string[] = [];
  const result: Partial<Record<ConfigName, unknown>> = {};

  for (const [name, { file, schema }] of Object.entries(CONFIG_FILES) as [
    ConfigName,
    (typeof CONFIG_FILES)[ConfigName],
  ][]) {
    const defPath = join(defaultsDir, file);
    if (!existsSync(defPath)) {
      problems.push(`${defPath}: Datei fehlt`);
      continue;
    }
    let data = readYaml(defPath, problems);
    if (overrideDir) {
      const ovPath = join(overrideDir, file);
      if (existsSync(ovPath)) {
        overrides.push(ovPath);
        data = deepMerge(data, readYaml(ovPath, problems));
      }
    }
    const parsed = schema.safeParse(data);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const at = issue.path.length ? issue.path.join('.') : '(Wurzel)';
        problems.push(`${file}: ${at}: ${issue.message}`);
      }
      continue;
    }
    result[name] = parsed.data;
  }

  if (problems.length) throw new ConfigError(problems);
  const config = result as GameConfig;
  const crossProblems = crossCheck(config);
  if (crossProblems.length) throw new ConfigError(crossProblems);
  const hash = createHash('sha256').update(stableStringify(config)).digest('hex').slice(0, 16);
  return { config, hash, overrides };
}
