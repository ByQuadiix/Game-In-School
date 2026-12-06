import { ConfigError } from '@ki-firma/shared/config';
import { accessSync, constants, mkdirSync } from 'node:fs';
import { scheduleBackups } from './backup.ts';
import { createContext } from './context.ts';
import { cookieWarning, loadEnv } from './env.ts';
import { buildAdminApp } from './http/admin.ts';
import { buildGameApp } from './http/game.ts';

/** Fails early with a helpful message when a volume is not writable (root-owned bind mount). */
function assertWritable(dir: string, name: string): void {
  try {
    mkdirSync(dir, { recursive: true });
    accessSync(dir, constants.W_OK);
  } catch {
    const uid = process.getuid?.() ?? '?';
    const gid = process.getgid?.() ?? '?';
    throw new Error(
      `${name} (${dir}) is not writable for uid ${uid}. On the host run: ` +
        `sudo chown -R ${uid}:${gid} ./data ./backups`,
    );
  }
}

async function main(): Promise<void> {
  const env = loadEnv();
  assertWritable(env.DATA_DIR, 'DATA_DIR');
  assertWritable(env.BACKUP_DIR, 'BACKUP_DIR');
  const ctx = createContext(env);

  const game = await buildGameApp(ctx);
  const admin = await buildAdminApp(ctx, { logger: game.log });
  const log = game.log;
  ctx.worlds.log = log.child({ part: 'worlds' });

  log.info(
    { configHash: ctx.config.hash, overrides: ctx.config.overrides, dataDir: env.DATA_DIR },
    'config loaded',
  );
  const warning = cookieWarning(env);
  if (warning) log.warn(warning);
  if (!env.TRUSTED_PROXIES.length) {
    log.warn(
      'TRUSTED_PROXIES is empty: client IPs are taken from the TCP connection (fine without a proxy)',
    );
  }
  if (ctx.admins.list().length === 0) {
    log.warn('No admin exists yet. Create one with: node dist/cli.js admin create <name>');
  }

  const purge = setInterval(() => {
    ctx.playerSessions.purgeExpired();
    ctx.adminSessions.purgeExpired();
  }, 3600_000);
  purge.unref();

  const backups = scheduleBackups(ctx, log);
  log.info({ next: backups.nextRun()?.toISOString(), dir: env.BACKUP_DIR }, 'backup scheduled');

  await game.listen({ host: env.HOST, port: env.GAME_PORT });
  await admin.listen({ host: env.HOST, port: env.ADMIN_PORT });

  let stopping = false;
  const shutdown = async (signal: string) => {
    if (stopping) return;
    stopping = true;
    log.info({ signal }, 'shutting down');
    clearInterval(purge);
    backups.stop();
    const force = setTimeout(() => process.exit(1), 10_000);
    force.unref();
    // Final save of every running world before the database closes.
    await ctx.worlds.stopAll().catch((err) => log.error({ err }, 'stopping worlds failed'));
    await Promise.allSettled([game.close(), admin.close()]);
    ctx.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err) => {
  if (err instanceof ConfigError) {
    console.error(err.message);
  } else {
    console.error(err);
  }
  process.exit(1);
});
