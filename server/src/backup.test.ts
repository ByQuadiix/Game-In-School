import Database from 'better-sqlite3';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { backupNow, pruneBackups } from './backup.ts';
import { GOOD_PW, makeTestContext, type TestCtx } from './test-utils.ts';

let ctx: TestCtx;
afterEach(() => ctx?.cleanup());

describe('backup', () => {
  it('creates a readable copy of the live database', async () => {
    ctx = makeTestContext();
    await ctx.accounts.create('anna', 'Anna', GOOD_PW);
    const file = await backupNow(ctx, 'daily');
    expect(file).toMatch(/game-2026-12-05\.db$/);
    const copy = new Database(file, { readonly: true });
    expect(
      (copy.prepare('SELECT username FROM accounts').get() as { username: string }).username,
    ).toBe('anna');
    copy.close();
    expect(await backupNow(ctx, 'manual')).toMatch(/game-2026-12-05-\d{6}\.db$/);
  });

  it('keeps 14 days and ignores foreign files', () => {
    ctx = makeTestContext();
    const dir = ctx.env.BACKUP_DIR;
    mkdirSync(dir, { recursive: true });
    for (const f of [
      'game-2026-11-20.db',
      'game-2026-11-21-030000.db',
      'game-2026-11-22.db',
      'notes.txt',
    ]) {
      writeFileSync(join(dir, f), '');
    }
    expect(pruneBackups(ctx).sort()).toEqual(['game-2026-11-20.db']);
    expect(readdirSync(dir).sort()).toEqual([
      'game-2026-11-21-030000.db',
      'game-2026-11-22.db',
      'notes.txt',
    ]);
    expect(existsSync(join(dir, 'notes.txt'))).toBe(true);
  });
});
