// npm run dev: game server (tsx watch) + Vite for client (5173) and admin (5174).
// Open http://localhost:5173 (game) and http://localhost:5174 (admin).
import { spawn } from 'node:child_process';

const env = {
  ...process.env,
  PUBLIC_URL: 'http://localhost:5173',
  ADMIN_PUBLIC_URL: 'http://localhost:5174',
  LOG_LEVEL: process.env.LOG_LEVEL ?? 'info',
};
const procs = [
  ['server', ['run', 'dev', '-w', 'server']],
  ['client', ['run', 'dev', '-w', 'client']],
  ['admin ', ['run', 'dev', '-w', 'admin']],
].map(([name, args]) => {
  const p = spawn('npm', args, { env, shell: true, stdio: ['ignore', 'pipe', 'pipe'] });
  const prefix = (chunk) =>
    chunk
      .toString()
      .split(/\r?\n/)
      .filter(Boolean)
      .forEach((line) => console.log(`[${name}] ${line}`));
  p.stdout.on('data', prefix);
  p.stderr.on('data', prefix);
  p.on('exit', (code) => console.log(`[${name}] exited with ${code}`));
  return p;
});

const stop = () => {
  for (const p of procs) p.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
