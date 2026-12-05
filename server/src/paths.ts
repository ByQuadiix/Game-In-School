import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** Walks up from `start` until `marker` exists; returns that directory or null. */
export function findUp(start: string, marker: string): string | null {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, marker))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/**
 * Repository root in development (contains tsconfig.base.json). Works from
 * server/src/*.ts (tsx) and from the bundled server/dist/*.js alike. In the
 * Docker image there is no repo root; paths come from environment variables.
 */
export const repoRoot: string | null = findUp(import.meta.dirname, 'tsconfig.base.json');

/** Folder with Drizzle SQL migrations: server/drizzle in dev, dist/drizzle when bundled. */
export function migrationsDir(): string {
  const bundled = join(import.meta.dirname, 'drizzle');
  if (existsSync(join(bundled, 'meta'))) return bundled;
  const pkg = findUp(import.meta.dirname, 'drizzle.config.ts');
  if (pkg) return join(pkg, 'drizzle');
  throw new Error('Drizzle migrations folder not found');
}
