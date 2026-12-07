import { launch } from './cdp.mjs';

// Usage: PLAYER_USER=... PLAYER_PASS=... node tools/e2e/perf.mjs
// Checks CLAUDE.md 4.2 / MINDESTSYSTEM.md: 4x CPU throttling, 1920x1080, DPR 1.
const GAME = process.env.GAME ?? 'http://localhost:8080';
const { PLAYER_USER, PLAYER_PASS } = process.env;
if (!PLAYER_USER || !PLAYER_PASS) {
  console.error('Set PLAYER_USER and PLAYER_PASS (an account without pending password change).');
  process.exit(2);
}
const b = await launch({ port: 9336 });
try {
  const p = await b.page();
  await p.viewport(1920, 1080, 1);
  await p.goto(`${GAME}/?debug`, 2500);
  await p.fill('#username', PLAYER_USER);
  await p.fill('#password', PLAYER_PASS);
  await p.clickText('Anmelden');
  // Since M2 the player first lands in the save slot list.
  await p.waitFor(
    `document.body.innerText.includes('Weiterspielen') || document.body.innerText.includes('Verbunden')`,
  );
  if (await p.eval(`document.body.innerText.includes('Weiterspielen')`)) {
    await p.clickText('Weiterspielen');
  }
  await p.waitFor(`!!document.querySelector('.time')`, 10000);
  // Optional: look at another site, e.g. PERF_SITE="Rechenzentrum L" (M5: big hall).
  if (process.env.PERF_SITE) {
    await p.tab('Standort');
    await p.eval(
      `[...document.querySelectorAll('.sites li')].find((li) => li.innerText.includes(${JSON.stringify(process.env.PERF_SITE)})).querySelector('button').click()`,
    );
    await new Promise((r) => setTimeout(r, 1500));
  }
  await p.eval(`document.querySelector('[aria-label="Ansicht zurücksetzen"]').click()`);
  await p.send('Emulation.setCPUThrottlingRate', { rate: Number(process.env.PERF_CPU ?? 4) });
  // Keep the camera animating for 6 s (rotation every 250 ms) and sample frame times.
  const res = await p.eval(`new Promise((resolve) => {
    const times = []; let last = performance.now(); const end = last + 6000;
    const rot = setInterval(() => document.querySelector('[aria-label="Nach rechts drehen"]').click(), 250);
    function f(t) { times.push(t - last); last = t; if (t < end) requestAnimationFrame(f); else { clearInterval(rot); times.sort((a,b)=>a-b);
      const avg = times.reduce((a,b)=>a+b,0)/times.length; resolve({ frames: times.length, fps: +(1000/avg).toFixed(1), p99ms: +times[Math.floor(times.length*0.99)].toFixed(1) }); } }
    requestAnimationFrame(f);
  })`);
  console.log('CPU x4, 1920x1080, DPR 1, Dauerdrehung:', res);
  const stats = await p.eval(`document.querySelector('.debug')?.innerText ?? '(debug aus)'`);
  console.log(stats.split('\n').join(' | '));
  if (process.env.PERF_SHOT) await p.shot(process.env.PERF_SHOT);
  await p.send('Emulation.setCPUThrottlingRate', { rate: 1 });
} finally {
  await b.close();
}
