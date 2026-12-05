// Docker HEALTHCHECK: exits 0 when the game port answers /healthz.
const port = process.env.GAME_PORT ?? '8080';
try {
  const res = await fetch(`http://127.0.0.1:${port}/healthz`, {
    signal: AbortSignal.timeout(3000),
  });
  process.exit(res.ok ? 0 : 1);
} catch {
  process.exit(1);
}

export {};
