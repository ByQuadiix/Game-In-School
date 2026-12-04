// M0 diagnostic server: serves the test page, a WebSocket echo endpoint,
// a download endpoint for bandwidth tests and stores submitted reports.
// Intentionally dependency-light (node:http + ws) so it starts anywhere.

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 8080);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const RESULTS_DIR = path.join(DATA_DIR, 'results');
// Optional token protecting the results overview (?token=...). Empty = open.
const RESULTS_TOKEN = process.env.RESULTS_TOKEN || '';
const MAX_BODY = 256 * 1024;
const PUBLIC_DIR = path.join(__dirname, 'public');
const THREE_FILE = path.join(__dirname, 'node_modules/three/build/three.module.min.js');

fs.mkdirSync(RESULTS_DIR, { recursive: true });

// In Docker the process starts as root so it can take ownership of the
// bind-mounted data directory; it then permanently drops to an unprivileged user.
const RUN_AS = process.env.RUN_AS;
if (RUN_AS && typeof process.getuid === 'function' && process.getuid() === 0) {
  const passwd = fs.readFileSync('/etc/passwd', 'utf8').split('\n').find((l) => l.startsWith(RUN_AS + ':'));
  if (!passwd) throw new Error(`User ${RUN_AS} not found`);
  const [, , uid, gid] = passwd.split(':').map((v, i) => (i === 2 || i === 3 ? Number(v) : v));
  const chownRecursive = (dir) => {
    fs.chownSync(dir, uid, gid);
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) chownRecursive(full);
      else fs.chownSync(full, uid, gid);
    }
  };
  chownRecursive(DATA_DIR);
  process.setgroups?.([gid]);
  process.setgid(gid);
  process.setuid(uid);
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self' ws: wss:; frame-ancestors 'none'",
};

// Random, incompressible payload for the download test (generated once).
const BLOB_MAX = 8 * 1024 * 1024;
const BLOB = crypto.randomBytes(BLOB_MAX);

function send(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY_HEADERS, ...headers });
  res.end(body);
}

function sendJson(res, status, obj) {
  send(res, status, JSON.stringify(obj), {
    'Content-Type': MIME['.json'],
    'Cache-Control': 'no-store',
  });
}

function tokenOk(url) {
  if (!RESULTS_TOKEN) return true;
  const given = url.searchParams.get('token') || '';
  const a = Buffer.from(given);
  const b = Buffer.from(RESULTS_TOKEN);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function serveFile(res, file, cache = 'no-cache') {
  try {
    const data = await fsp.readFile(file);
    send(res, 200, data, {
      'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': cache,
    });
  } catch {
    send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
  }
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > MAX_BODY) {
        reject(new Error('too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

// Very small in-memory rate limit for report submissions (per forwarded IP).
const submitLog = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const list = (submitLog.get(ip) || []).filter((t) => now - t < 10 * 60_000);
  list.push(now);
  submitLog.set(ip, list);
  return list.length > 30;
}

function clientIp(req) {
  // Behind Zoraxy the first X-Forwarded-For entry is the client. Only used for
  // rate limiting, never stored.
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.length) return xff.split(',')[0].trim();
  return req.socket.remoteAddress || 'unknown';
}

async function listResults() {
  const files = (await fsp.readdir(RESULTS_DIR)).filter((f) => f.endsWith('.json')).sort().reverse();
  const out = [];
  for (const f of files.slice(0, 200)) {
    try {
      const r = JSON.parse(await fsp.readFile(path.join(RESULTS_DIR, f), 'utf8'));
      out.push({ id: f.replace(/\.json$/, ''), ...r });
    } catch {
      /* skip broken file */
    }
  }
  return out;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;

  try {
    if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
      return serveFile(res, path.join(PUBLIC_DIR, 'index.html'));
    }
    if (req.method === 'GET' && p === '/results') {
      if (!tokenOk(url)) return send(res, 403, 'Forbidden', { 'Content-Type': 'text/plain' });
      return serveFile(res, path.join(PUBLIC_DIR, 'results.html'));
    }
    if (req.method === 'GET' && p === '/vendor/three.module.js') {
      return serveFile(res, THREE_FILE, 'public, max-age=86400');
    }
    if (req.method === 'GET' && p === '/healthz') {
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/ping') {
      return sendJson(res, 200, { t: Date.now() });
    }
    if (req.method === 'GET' && p === '/api/blob') {
      const size = Math.min(Math.max(Number(url.searchParams.get('size')) || 1_000_000, 1), BLOB_MAX);
      return send(res, 200, BLOB.subarray(0, size), {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': 'no-store',
        'Content-Length': String(size),
      });
    }
    if (req.method === 'GET' && p === '/api/whoami') {
      // Helps verifying reverse-proxy headers (shows what the app receives).
      return sendJson(res, 200, {
        forwardedProto: req.headers['x-forwarded-proto'] || null,
        forwardedHost: req.headers['x-forwarded-host'] || null,
        hasForwardedFor: Boolean(req.headers['x-forwarded-for']),
        host: req.headers.host || null,
      });
    }
    if (req.method === 'POST' && p === '/api/results') {
      if (rateLimited(clientIp(req))) return sendJson(res, 429, { error: 'rate limited' });
      const raw = await readBody(req);
      let data;
      try {
        data = JSON.parse(raw);
      } catch {
        return sendJson(res, 400, { error: 'invalid json' });
      }
      if (typeof data !== 'object' || data === null || Array.isArray(data)) {
        return sendJson(res, 400, { error: 'invalid payload' });
      }
      const record = { receivedAt: new Date().toISOString(), report: data };
      const id =
        new Date().toISOString().replace(/[:.]/g, '-') + '-' + crypto.randomBytes(3).toString('hex');
      await fsp.writeFile(path.join(RESULTS_DIR, id + '.json'), JSON.stringify(record, null, 2));
      return sendJson(res, 200, { ok: true, id });
    }
    if (req.method === 'GET' && p === '/api/results') {
      if (!tokenOk(url)) return sendJson(res, 403, { error: 'forbidden' });
      return sendJson(res, 200, await listResults());
    }
    if (req.method === 'GET' && p.startsWith('/static/')) {
      const rel = path.normalize(p.slice('/static/'.length));
      if (rel.startsWith('..') || path.isAbsolute(rel)) return send(res, 400, 'Bad request');
      return serveFile(res, path.join(PUBLIC_DIR, rel));
    }
    return send(res, 404, 'Not found', { 'Content-Type': 'text/plain' });
  } catch (err) {
    console.error(err);
    if (!res.headersSent) sendJson(res, 500, { error: 'internal' });
  }
});

// --- WebSocket echo ---------------------------------------------------------
const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 64 * 1024 });

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });
  ws.on('message', (msg) => {
    // Echo back unchanged; client measures round-trip time.
    ws.send(msg.toString());
  });
  ws.send(JSON.stringify({ type: 'hello', serverTime: Date.now() }));
});

// Server-side heartbeat like the real game will use (keeps proxies from idling out).
const heartbeat = setInterval(() => {
  for (const ws of wss.clients) {
    if (!ws.isAlive) {
      ws.terminate();
      continue;
    }
    ws.isAlive = false;
    ws.ping();
  }
}, 25_000);
wss.on('close', () => clearInterval(heartbeat));

server.listen(PORT, () => {
  console.log(`Diagnose-Server läuft auf http://0.0.0.0:${PORT}`);
  console.log(`Ergebnisse: ${RESULTS_DIR}${RESULTS_TOKEN ? ' (Übersicht mit Token geschützt)' : ''}`);
});

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    server.close();
    wss.close();
    process.exit(0);
  });
}
