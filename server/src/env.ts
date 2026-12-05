import { join, resolve } from 'node:path';
import { z } from 'zod';
import { repoRoot } from './paths.ts';

const root = repoRoot ?? process.cwd();
const bool = z
  .enum(['true', 'false', '1', '0', ''])
  .default('false')
  .transform((v) => v === 'true' || v === '1');
const port = z.coerce.number().int().min(1).max(65535);

/** A URL whose origin the browser sends in the Origin header (no path, no trailing slash). */
const publicUrl = z
  .string()
  .url()
  .transform((u) => new URL(u).origin);

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  HOST: z.string().default('0.0.0.0'),
  GAME_PORT: port.default(8080),
  ADMIN_PORT: port.default(8081),
  /** Where browsers open the game / admin panel (used for Origin checks). */
  PUBLIC_URL: publicUrl.default('http://localhost:8080'),
  ADMIN_PUBLIC_URL: publicUrl.default('http://localhost:8081'),
  /** Comma-separated IPs/CIDRs of the reverse proxy (Zoraxy). Empty = trust nobody. */
  TRUSTED_PROXIES: z
    .string()
    .default('')
    .transform((s) =>
      s
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean),
    ),
  DATA_DIR: z.string().default(join(root, 'data')),
  BACKUP_DIR: z.string().default(join(root, 'backups')),
  /** Default balancing YAMLs (in the image). */
  CONFIG_DEFAULTS_DIR: z.string().default(join(root, 'config')),
  /** Optional overrides (./config volume). Empty = none. */
  CONFIG_DIR: z.string().default(''),
  CLIENT_DIST: z.string().default(join(root, 'client', 'dist')),
  ADMIN_DIST: z.string().default(join(root, 'admin', 'dist')),
  BACKUP_CRON: z.string().default('30 3 * * *'),
  BACKUP_KEEP_DAYS: z.coerce.number().int().min(1).max(3650).default(14),
  TZ: z.string().default('Europe/Berlin'),
  /** Cookies without Secure/__Host- prefix, ONLY for testing over plain http in the LAN. */
  INSECURE_DEV_COOKIES: bool,
  /** Argon2id cost (CONCEPT 4.6: 64 MiB, t=3). Lowered only in tests. */
  ARGON2_MEMORY_KIB: z.coerce.number().int().min(1024).default(65536),
  ARGON2_TIME_COST: z.coerce.number().int().min(1).default(3),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const res = EnvSchema.safeParse(source);
  if (!res.success) {
    const lines = res.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`);
    throw new Error(`Invalid environment:\n  - ${lines.join('\n  - ')}`);
  }
  const env = res.data;
  env.DATA_DIR = resolve(env.DATA_DIR);
  env.BACKUP_DIR = resolve(env.BACKUP_DIR);
  return env;
}

/** Plain-http public URL that is not localhost: browsers will drop Secure cookies. */
export function cookieWarning(env: Env): string | null {
  if (env.INSECURE_DEV_COOKIES) {
    return 'INSECURE_DEV_COOKIES is on: session cookies are sent without Secure. Never use this in production.';
  }
  for (const u of [env.PUBLIC_URL, env.ADMIN_PUBLIC_URL]) {
    const url = new URL(u);
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
    if (url.protocol === 'http:' && !local) {
      return `${u} uses plain http: browsers will not store the Secure session cookie. Use https (Zoraxy) or INSECURE_DEV_COOKIES=true for LAN tests.`;
    }
  }
  return null;
}
