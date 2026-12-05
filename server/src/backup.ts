import { Cron } from 'croner';
import type { FastifyBaseLogger } from 'fastify';
import { mkdirSync, readdirSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from './context.ts';

const BACKUP_RE = /^game-(\d{4})-(\d{2})-(\d{2})(?:-\d{6})?\.db$/;

function dateParts(ms: number, timeZone: string) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(ms)
      .map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${parts.hour}${parts.minute}${parts.second}`,
  };
}

/**
 * Consistent copy of the live database via SQLite's online backup API
 * (never copy the file while it is written). Daily runs produce
 * game-YYYY-MM-DD.db, manual runs get a time suffix.
 */
export async function backupNow(ctx: AppContext, kind: 'daily' | 'manual'): Promise<string> {
  const { BACKUP_DIR, TZ } = ctx.env;
  mkdirSync(BACKUP_DIR, { recursive: true });
  const { date, time } = dateParts(ctx.clock(), TZ);
  const name = kind === 'daily' ? `game-${date}.db` : `game-${date}-${time}.db`;
  const target = join(BACKUP_DIR, name);
  const tmp = `${target}.partial`;
  await ctx.dbh.sqlite.backup(tmp);
  renameSync(tmp, target);
  return target;
}

/** Deletes backups whose date (from the file name) is older than keepDays. */
export function pruneBackups(ctx: AppContext): string[] {
  const { BACKUP_DIR, BACKUP_KEEP_DAYS, TZ } = ctx.env;
  const cutoff = dateParts(ctx.clock() - BACKUP_KEEP_DAYS * 86_400_000, TZ).date;
  const removed: string[] = [];
  let files: string[];
  try {
    files = readdirSync(BACKUP_DIR);
  } catch {
    return removed;
  }
  for (const f of files) {
    const m = BACKUP_RE.exec(f);
    if (m && `${m[1]}-${m[2]}-${m[3]}` < cutoff) {
      rmSync(join(BACKUP_DIR, f));
      removed.push(f);
    }
  }
  return removed;
}

/** Daily backup job (CONCEPT 4.5, default 03:30 Europe/Berlin, 14 days). */
export function scheduleBackups(ctx: AppContext, log: FastifyBaseLogger): Cron {
  return new Cron(ctx.env.BACKUP_CRON, { timezone: ctx.env.TZ, protect: true }, async () => {
    try {
      const file = await backupNow(ctx, 'daily');
      const removed = pruneBackups(ctx);
      ctx.audit({
        actor: { type: 'system', name: 'backup' },
        action: 'backup_created',
        target: file,
      });
      log.info({ file, removed }, 'backup created');
    } catch (err) {
      log.error({ err }, 'backup failed');
    }
  });
}
