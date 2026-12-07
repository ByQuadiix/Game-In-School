// M4 build order events: hire a technician, save a blueprint, order one server, and once the
// parts are there trigger "Garantiefall" via the admin API and answer it in the dialog.
// Prepare with seed-phase2.ts (world "Wachstum GmbH" in slot 1).
//   PLAYER_USER=... PLAYER_TEMP=... PLAYER_PASS=... ADMIN_PASS=... [ADMIN_USER=root]
//   node tools/e2e/m4-build-events.mjs [shots]
import { launch, sleep } from './cdp.mjs';

const GAME = process.env.GAME ?? 'http://localhost:8080';
const ADMIN = process.env.ADMIN ?? 'http://localhost:8081';
const OUT = process.argv[2] ?? '.';
const { PLAYER_USER, PLAYER_PASS, PLAYER_TEMP, ADMIN_PASS, ADMIN_USER = 'root' } = process.env;
const speed = (l) =>
  `[...document.querySelectorAll('.speed')].find((b) => b.textContent === '${l}').click()`;
const step = (s) => console.log(`\n== ${s}`);

async function adminApi() {
  const res = await fetch(`${ADMIN}/api/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin: ADMIN },
    body: JSON.stringify({ username: ADMIN_USER, password: ADMIN_PASS }),
  });
  const cookie = res.headers.get('set-cookie').split(';')[0];
  return async (method, path, body) => {
    const r = await fetch(`${ADMIN}${path}`, {
      method,
      headers: { cookie, origin: ADMIN, ...(body && { 'content-type': 'application/json' }) },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: r.status, json: await r.json().catch(() => null) };
  };
}

const b = await launch({ port: 9344, headless: process.env.HEADLESS === '1' });
try {
  const p = await b.page();
  await p.viewport(1600, 900);
  await p.goto(GAME, 2500);
  await p.fill('#username', PLAYER_USER);
  await p.fill('#password', PLAYER_TEMP ?? PLAYER_PASS);
  await p.clickText('Anmelden');
  await p.waitFor(
    `!!document.querySelector('#current') || document.body.innerText.includes('Deine Spielstände')`,
  );
  if (await p.eval(`!!document.querySelector('#current')`)) {
    await p.fill('#current', PLAYER_TEMP);
    await p.fill('#next', PLAYER_PASS);
    await p.fill('#repeat', PLAYER_PASS);
    await p.clickText('Passwort ändern');
  }
  await p.waitFor(
    `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Weiterspielen')`,
  );
  await p.clickText('Weiterspielen');
  await p.waitFor(`!!document.querySelector('.time')`, 10000);

  step('Techniker einstellen, Bauplan speichern, 1 Server bestellen');
  await p.tab('Personal');
  await p.eval(`document.querySelector('[aria-label="Techniker einstellen"]').click()`);
  await sleep(300);
  await p.tab('Server');
  await p.eval(`document.querySelector('.server .link').click()`);
  await sleep(300);
  await p.fill('.server input.bp-name', 'Standard');
  await p.clickText('Als Bauplan speichern');
  await sleep(400);
  await p.tab('Einkauf');
  await p.eval(
    `[...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('Bestellen')).click()`,
  );
  await sleep(400);
  console.log('Hinweis:', await p.eval(`document.querySelector('.box .small')?.innerText`));

  step('Warten, bis die Teile da sind (48 h)');
  // Random events may pop up meanwhile and slow the game: answer them (last option).
  for (
    let i = 0;
    i < 120 &&
    !(await p.eval(`document.querySelector('.orders')?.innerText.includes('im Bau') ?? false`));
    i++
  ) {
    await p.eval(
      `(() => { const d = document.querySelector('[role=alertdialog]'); if (d) { const bs = d.querySelectorAll('button.option:not([disabled])'); bs[bs.length - 1]?.click(); } })()`,
    );
    await p.eval(speed('4×'));
    await sleep(500);
  }
  await p.eval(speed('Pause'));
  console.log('Auftrag:', await p.eval(`document.querySelector('.orders').innerText`));

  step('Garantiefall auslösen');
  const admin = await adminApi();
  const world = (await admin('GET', '/api/worlds')).json.find((w) => w.name === 'Wachstum GmbH');
  console.log(
    'Admin löst aus:',
    (await admin('POST', `/api/worlds/${world.id}/event`, { eventId: 'warranty_claim' })).status,
  );
  await p.waitFor(`!!document.querySelector('[role=alertdialog]')`, 10000);
  console.log('Dialog:', (await p.text('[role=alertdialog]')).split('\n').slice(0, 8).join(' | '));
  console.log('Auftrag:', await p.eval(`document.querySelector('.orders').innerText`));
  await p.shot(`${OUT}/m4-4-warranty.png`);
  await p.eval(
    `[...document.querySelectorAll('button.option')].find((b) => b.innerText.startsWith('Garantiefall')).click()`,
  );
  await sleep(500);
  console.log('Auftrag danach:', await p.eval(`document.querySelector('.orders').innerText`));
  console.log(
    'Unterwegs:',
    await p.eval(
      `[...document.querySelectorAll('.box')].find((b) => b.innerText.startsWith('Unterwegs'))?.innerText.replace(/\\n/g, ' | ') ?? '(nichts)'`,
    ),
  );
  const errs = p.logs.filter((l) => /EXCEPTION|error|warn/i.test(l) && !/401/.test(l));
  console.log('\nKonsole:', errs.length ? errs : 'keine Fehler');
} finally {
  await b.close();
}
