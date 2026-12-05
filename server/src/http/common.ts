import fastifyCookie from '@fastify/cookie';
import fastifyRateLimit from '@fastify/rate-limit';
import fastifyStatic from '@fastify/static';
import Fastify, {
  type FastifyBaseLogger,
  type FastifyInstance,
  type FastifyRequest,
} from 'fastify';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../context.ts';
import { AppError } from '../errors.ts';

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  // Svelte transitions and Three.js set inline style attributes.
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export interface BaseAppOptions {
  ctx: AppContext;
  name: 'game' | 'admin';
  /** Origin the browser must send for state-changing requests and WS upgrades. */
  allowedOrigin: string;
  /** Built SPA to serve (index.html + assets); skipped when missing (dev with Vite). */
  distDir: string;
  logger?: FastifyBaseLogger;
}

export function cookieName(ctx: AppContext, base: 'session' | 'admin'): string {
  return ctx.env.INSECURE_DEV_COOKIES ? `kif_${base}` : `__Host-${base}`;
}

export function cookieOptions(ctx: AppContext) {
  // No maxAge/expires: the cookie dies with the browser (no "remember me", CONCEPT 4.6).
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: !ctx.env.INSECURE_DEV_COOKIES,
  };
}

export function clientIp(req: FastifyRequest): string {
  return req.ip;
}

/** True when the request comes from our own page (CSRF / cross-site WebSocket protection). */
export function originAllowed(req: FastifyRequest, allowedOrigin: string): boolean {
  return req.headers.origin === allowedOrigin;
}

export async function createBaseApp(opts: BaseAppOptions): Promise<FastifyInstance> {
  const { ctx } = opts;
  const app = Fastify({
    ...(opts.logger
      ? { loggerInstance: opts.logger.child({ app: opts.name }) }
      : { logger: ctx.env.NODE_ENV === 'test' ? false : { level: ctx.env.LOG_LEVEL } }),
    // Only the reverse proxy may set X-Forwarded-* (CONCEPT 4.4).
    trustProxy: ctx.env.TRUSTED_PROXIES.length ? ctx.env.TRUSTED_PROXIES : false,
    bodyLimit: 64 * 1024,
  });

  await app.register(fastifyCookie);
  await app.register(fastifyRateLimit, {
    global: false,
    errorResponseBuilder: (_req, c) => ({
      statusCode: 429,
      error: 'rate_limited',
      message: `Zu viele Versuche. Bitte in ${Math.ceil(c.ttl / 60_000)} Minuten erneut versuchen.`,
    }),
  });

  app.addHook('onSend', async (req, reply, payload) => {
    reply.header('Content-Security-Policy', CSP);
    reply.header('X-Content-Type-Options', 'nosniff');
    reply.header('Referrer-Policy', 'no-referrer');
    reply.header('X-Frame-Options', 'DENY');
    reply.header('Cross-Origin-Opener-Policy', 'same-origin');
    reply.header('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (req.url.startsWith('/api/')) reply.header('Cache-Control', 'no-store');
    return payload;
  });

  // CSRF protection for state-changing requests (CONCEPT 4.4).
  app.addHook('onRequest', async (req) => {
    if (UNSAFE_METHODS.has(req.method) && !originAllowed(req, opts.allowedOrigin)) {
      throw new AppError(403, 'bad_origin', 'Anfrage von fremder Herkunft abgelehnt.');
    }
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) return reply.status(err.status).send(err.toJSON());
    const status = (err as { statusCode?: number }).statusCode;
    if (status === 429) return reply.status(429).send(err);
    if (status && status >= 400 && status < 500) {
      return reply.status(status).send({ error: 'bad_request', message: 'Ungültige Anfrage.' });
    }
    req.log.error({ err }, 'unhandled error');
    return reply
      .status(500)
      .send({ error: 'internal', message: 'Interner Fehler. Bitte später erneut versuchen.' });
  });

  app.get('/healthz', { logLevel: 'warn' }, async () => {
    ctx.dbh.sqlite.prepare('SELECT 1').get();
    return { ok: true, app: opts.name };
  });

  const hasDist = existsSync(join(opts.distDir, 'index.html'));
  if (hasDist) {
    await app.register(fastifyStatic, {
      root: opts.distDir,
      wildcard: false,
      index: false,
      setHeaders: (res, path) => {
        // Vite puts hashed files into assets/: safe to cache forever.
        res.header(
          'Cache-Control',
          /[\/]assets[\/]/.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache',
        );
      },
    });
  } else {
    app.log.warn({ distDir: opts.distDir }, 'UI build not found, serving API only');
  }

  // SPA fallback: unknown GET paths outside /api get index.html.
  app.setNotFoundHandler((req, reply) => {
    if (hasDist && req.method === 'GET' && !req.url.startsWith('/api/')) {
      return reply.header('Cache-Control', 'no-cache').sendFile('index.html');
    }
    return reply.status(404).send({ error: 'not_found', message: 'Nicht gefunden.' });
  });

  return app;
}
