import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createContext, type AppContext } from './context.ts';
import { loadEnv } from './env.ts';
import { inProcessHost, type HostFactory } from './worlds/host.ts';

export const GAME_ORIGIN = 'https://ai-game.test';
export const ADMIN_ORIGIN = 'https://admin.ai-game.test';
export const GOOD_PW = 'Start-1234';

export interface TestCtx extends AppContext {
  /** Fake clock: advance time in tests. */
  advance(ms: number): void;
  cleanup(): void;
}

export function makeTestContext(
  envOverrides: Record<string, string> = {},
  opts: { worldHost?: HostFactory; autosaveMs?: number } = {},
): TestCtx {
  const dir = mkdtempSync(join(tmpdir(), 'kif-test-'));
  let now = Date.UTC(2026, 11, 5, 12, 0, 0);
  const env = loadEnv({
    NODE_ENV: 'test',
    LOG_LEVEL: 'silent',
    DATA_DIR: join(dir, 'data'),
    BACKUP_DIR: join(dir, 'backups'),
    CLIENT_DIST: join(dir, 'no-client'),
    ADMIN_DIST: join(dir, 'no-admin'),
    PUBLIC_URL: GAME_ORIGIN,
    ADMIN_PUBLIC_URL: ADMIN_ORIGIN,
    ARGON2_MEMORY_KIB: '1024',
    ARGON2_TIME_COST: '1',
    ...envOverrides,
  });
  const ctx = createContext(env, {
    clock: () => now,
    worldHost: opts.worldHost ?? inProcessHost,
    ...(opts.autosaveMs !== undefined && { autosaveMs: opts.autosaveMs }),
  });
  return Object.assign(ctx, {
    advance: (ms: number) => {
      now += ms;
    },
    cleanup: () => {
      ctx.close();
      rmSync(dir, { recursive: true, force: true });
    },
  });
}

/** Extracts "name=value" from a Set-Cookie header for use in a Cookie header. */
export function cookiePair(setCookie: string | string[] | undefined): string {
  const first = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  if (!first) throw new Error('no Set-Cookie header');
  return first.split(';')[0]!;
}
