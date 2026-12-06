// M3 steps 1-3: research, events (triggered via the admin API), garage upgrades.
//   PLAYER_USER=... PLAYER_TEMP=... ADMIN_PASS=... [ADMIN_USER=root] node tools/e2e/m3-events.mjs [shots]
import { launch, sleep } from './cdp.mjs';

const GAME = process.env.GAME ?? 'http://localhost:8080';
const ADMIN = process.env.ADMIN ?? 'http://localhost:8081';
const OUT = process.argv[2] ?? '.';
const { PLAYER_USER, PLAYER_TEMP, ADMIN_PASS, ADMIN_USER = 'root' } = process.env;
if (!PLAYER_USER || !PLAYER_TEMP || !ADMIN_PASS) {
  console.error('Set PLAYER_USER, PLAYER_TEMP (fresh account) and ADMIN_PASS.');
  process.exit(2);
}
const has = (t) => `document.body.innerText.includes(${JSON.stringify(t)})`;
const speed = (l) =>
  `[...document.querySelectorAll('.speed')].find((b) => b.textContent === '${l}').click()`;
const step = (s) => console.log(`\n== ${s}`);

// Admin session via fetch (cookie jar by hand).
async function adminApi() {
  const res = await fetch(`${ADMIN}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ADMIN },
    body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS }),
  });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  const call = async (method, path, body) => {
    const r = await fetch(`${ADMIN}${path}`, {
      method,
      headers: { cookie, origin: ADMIN, ...(body && { 'content-type': 'application/json' }) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
  return call;
}

const b = await launch({ port: 9340, headless: process.env.HEADLESS === '1' });
try {
  const p = await b.page();
  await p.viewport(1600, 900);
  step('Login, neues Spiel, Server bauen');
  await p.goto(GAME, 2500);
  await p.fill('#username', PLAYER_USER);
  await p.fill('#password', PLAYER_TEMP);
  await p.clickText('Anmelden');
  await p.waitFor(`!!document.querySelector('#current')`);
  await p.fill('#current', PLAYER_TEMP);
  await p.fill('#next', 'Spieler-Pass-1!');
  await p.fill('#repeat', 'Spieler-Pass-1!');
  await p.clickText('Passwort ändern');
  await p.waitFor(has('Deine Spielstände'));
  await p.waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Neues Spiel')`);
  await p.clickText('Neues Spiel');
  await p.fill('#name-1', 'Ereignis AG');
  await p.clickText('Firma gründen');
  await p.waitFor(has('Gehäuse ins Rack einbauen'), 10000);
  await p.clickText('Einkauf');
  await sleep(300);
  for (const [id, n] of [
    ['chassis_2u', 1],
    ['gpu_vx8_used', 2],
    ['cpu_k8', 1],
    ['ram_16', 1],
    ['ssd_2', 1],
    ['psu_750', 1],
  ]) {
    await p.fill(`#q-${id}`, String(n));
    await p.eval(
      `document.querySelector('#q-${id}').closest('li').querySelector('button').click()`,
    );
    await sleep(200);
  }
  await p.eval(speed('4×'));
  await p.waitFor(`!document.body.innerText.includes('Unterwegs')`, 30000);
  await p.eval(speed('Pause'));
  await p.clickText('Server');
  await sleep(300);
  await p.clickText('Gehäuse ins Rack einbauen');
  await sleep(300);
  for (let i = 0; i < 6; i++) {
    await p.eval(
      `(() => { const s = document.querySelector('.server select'); const o = [...s.options].find((x) => x.value); s.value = o.value; s.dispatchEvent(new Event('change')); })()`,
    );
    await sleep(80);
    await p.eval(
      `[...document.querySelector('.server').querySelectorAll('button')].find((b) => b.textContent.trim() === 'Einbauen').click()`,
    );
    await sleep(250);
  }
  await p.clickText('Einschalten');
  await p.waitFor(`document.querySelector('.server .badge')?.textContent.includes('läuft')`);

  step('Forschung E1 starten, R4 einreihen');
  await p.clickText('Forschung');
  await sleep(300);
  const startBtn = (id) =>
    `[...document.querySelectorAll('.node')].find((n) => n.querySelector('header strong').textContent === '${id}').querySelector('button').click()`;
  await p.eval(startBtn('E1'));
  await sleep(300);
  await p.eval(startBtn('R4'));
  await sleep(300);
  console.log(
    'Status:',
    await p.eval(
      `[...document.querySelectorAll('.node')].map((n) => n.querySelector('header strong').textContent + '=' + n.querySelector('.state').textContent).join(', ')`,
    ),
  );
  await p.shot(`${OUT}/m3-1-research.png`);

  step('Ausbau: zweites Rack');
  await p.clickText('Server');
  await sleep(300);
  await p.eval(
    `[...document.querySelectorAll('.upgrades li')].find((li) => li.innerText.includes('Zweites Rack')).querySelector('button').click()`,
  );
  await sleep(400);
  console.log(
    'Rack-Ausbau:',
    await p.eval(
      `[...document.querySelectorAll('.upgrades li')].find((li) => li.innerText.includes('Zweites Rack')).innerText.replace(/\\n/g, ' | ')`,
    ),
  );

  step('Admin löst "Lüfter defekt" aus');
  const admin = await adminApi();
  const worlds = (await admin('GET', '/api/worlds')).json;
  const world = worlds.find((w) => w.name === 'Ereignis AG');
  await p.eval(speed('1×'));
  console.log(
    'Trigger:',
    (await admin('POST', `/api/worlds/${world.id}/event`, { eventId: 'fan_failure' })).status,
  );
  await p.waitFor(`!!document.querySelector('.event')`, 5000);
  await sleep(400);
  console.log(
    'Dialog:',
    (await p.text('.event')).split('\n').filter(Boolean).slice(0, 12).join(' | '),
  );
  await p.shot(`${OUT}/m3-2-event-fan.png`);
  await p.eval(
    `[...document.querySelectorAll('.event .option')].find((b) => b.innerText.startsWith('Ersatzlüfter')).click()`,
  );
  await p.waitFor(`!document.querySelector('.event')`);
  await sleep(1500);
  console.log(
    'Server danach:',
    await p.eval(`document.querySelector('.server .badge').textContent`),
  );

  step('Admin löst "Sicherung fliegt raus" aus, Elektriker');
  console.log(
    'Trigger:',
    (await admin('POST', `/api/worlds/${world.id}/event`, { eventId: 'breaker_trip' })).status,
  );
  await p.waitFor(`!!document.querySelector('.event')`, 5000);
  await sleep(300);
  console.log(
    'Gesperrt:',
    await p.eval(
      `[...document.querySelectorAll('.event .option:disabled')].map((b) => b.innerText.replace(/\\n/g, ' / ')).join(' || ')`,
    ),
  );
  await p.shot(`${OUT}/m3-3-event-breaker.png`);
  await p.eval(
    `[...document.querySelectorAll('.event .option')].find((b) => b.innerText.startsWith('Elektriker')).click()`,
  );
  await p.waitFor(`!document.querySelector('.event')`);
  await sleep(500);
  console.log('Strom:', await p.eval(`[...document.querySelectorAll('.room dd')][0].textContent`));

  step('4× bis Forschung fertig');
  await p.eval(speed('4×'));
  await p
    .waitFor(
      `[...document.querySelectorAll('.log li, .toast')].length >= 0 && document.querySelector('.toast.info') !== null`,
      40000,
    )
    .catch(() => {});
  console.log(
    'Info:',
    await p.eval(`document.querySelector('.toast')?.textContent ?? '(kein Toast)'`),
  );
  await sleep(500);
  await p.eval(speed('Pause'));
  await p.clickText('Forschung');
  await sleep(300);
  console.log(
    'Status:',
    await p.eval(
      `[...document.querySelectorAll('.node')].map((n) => n.querySelector('header strong').textContent + '=' + n.querySelector('.state').textContent).join(', ')`,
    ),
  );
  await p.clickText('Server');
  await sleep(300);
  console.log(
    'Racks:',
    await p.eval(
      `[...document.querySelectorAll('.room dt')].map((d) => d.textContent).filter((t) => t.startsWith('Rack')).join(', ')`,
    ),
  );
  await p.shot(`${OUT}/m3-4-after.png`);
  await p.clickText('Ereignisse');
  await sleep(300);
  console.log('Ereignisse:', (await p.text('.log')).split('\n').slice(0, 12).join(' | '));
  const errs = p.logs.filter((l) => /EXCEPTION|error|warn/i.test(l) && !/401/.test(l));
  console.log('\nKonsole:', errs.length ? errs : 'keine Fehler');
} finally {
  await b.close();
}
