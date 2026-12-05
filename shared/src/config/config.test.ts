import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ConfigError, deepMerge, loadConfig } from './index.ts';

const repoConfig = resolve(import.meta.dirname, '../../../config');
const tmp = () => mkdtempSync(join(tmpdir(), 'kif-config-'));

describe('loadConfig', () => {
  it('loads and validates the default config shipped in the repo', () => {
    const { config, hash } = loadConfig(repoConfig);
    expect(config.economy.slots_per_account).toBe(3);
    expect(hash).toMatch(/^[0-9a-f]{16}$/);
  });

  it('applies overrides key by key and changes the hash', () => {
    const base = loadConfig(repoConfig);
    const dir = tmp();
    writeFileSync(join(dir, 'economy.yaml'), 'slots_per_account: 5\n');
    const res = loadConfig(repoConfig, dir);
    expect(res.config.economy.slots_per_account).toBe(5);
    expect(res.config.economy.tick_ms_at_1x).toBe(1000); // untouched key stays
    expect(res.overrides).toHaveLength(1);
    expect(res.hash).not.toBe(base.hash);
  });

  it('reports typos, wrong types and broken YAML with file and path', () => {
    const dir = tmp();
    writeFileSync(join(dir, 'economy.yaml'), 'slots_per_acount: 4\ntick_ms_at_1x: "fast"\n');
    try {
      loadConfig(repoConfig, dir);
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(ConfigError);
      const text = (err as ConfigError).problems.join('\n');
      expect(text).toContain('slots_per_acount');
      expect(text).toContain('tick_ms_at_1x');
    }
    writeFileSync(join(dir, 'economy.yaml'), 'a: [unclosed\n');
    expect(() => loadConfig(repoConfig, dir)).toThrow(/YAML-Fehler/);
  });

  it('fails when a default file is missing', () => {
    expect(() => loadConfig(tmp())).toThrow(/Datei fehlt/);
  });
});

describe('deepMerge', () => {
  it('merges objects and replaces arrays', () => {
    expect(deepMerge({ a: { b: 1, c: 2 }, l: [1, 2] }, { a: { c: 3 }, l: [9] })).toEqual({
      a: { b: 1, c: 3 },
      l: [9],
    });
  });
});
