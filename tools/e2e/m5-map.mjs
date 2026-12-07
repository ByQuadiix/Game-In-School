// M5 world map: regions, details, a colocation contract in another region (phase 3).
// Prepare with `seed-phase2.ts <user> phase3`.
//   PLAYER_USER=... PLAYER_TEMP=... PLAYER_PASS=... node tools/e2e/m5-map.mjs [shots]
import { launch, sleep } from './cdp.mjs';

const GAME = process.env.GAME ?? 'http://localhost:8080';
const OUT = process.argv[2] ?? '.';
const { PLAYER_USER, PLAYER_PASS, PLAYER_TEMP } = process.env;
const step = (s) => console.log(`\n== ${s}`);

const b = await launch({ port: 9348, headless: process.env.HEADLESS === '1' });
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
  console.log('Kopfzeile:', (await p.text('.bar')).split('\n').slice(0, 3).join(' | '));

  step('Karte: Nordland auswählen');
  await p.tab('Karte');
  await sleep(300);
  console.log(
    'Regionen:',
    await p.eval(
      `[...document.querySelectorAll('.region')].map((g) => g.getAttribute('aria-label')).join(' | ')`,
    ),
  );
  await p.eval(
    `[...document.querySelectorAll('.region')].find((g) => g.getAttribute('aria-label').startsWith('Nordland')).dispatchEvent(new MouseEvent('click', { bubbles: true }))`,
  );
  await sleep(300);
  console.log('Details:', (await p.text('.panel-body .box:nth-of-type(2)')).replace(/\s+/g, ' '));
  await p.shot(`${OUT}/m5-1-map.png`);

  step('Vertrag mit Polarlicht DC');
  await p.eval(
    `[...document.querySelectorAll('.providers li')].find((li) => li.innerText.includes('Polarlicht')).querySelector('button').click()`,
  );
  await sleep(500);
  await p.tab('Standort');
  await sleep(300);
  console.log(
    'Standorte:',
    await p.eval(
      `[...document.querySelectorAll('.sites li')].map((li) => li.innerText.replace(/\\s+/g, ' ')).join(' || ')`,
    ),
  );

  step('Eigenes Rechenzentrum S in der Industrieregion bauen');
  await p.tab('Karte');
  await sleep(300);
  await p.eval(
    `[...document.querySelectorAll('.region')].find((g) => g.getAttribute('aria-label').startsWith('Industrieregion')).dispatchEvent(new MouseEvent('click', { bubbles: true }))`,
  );
  await sleep(300);
  await p.eval(
    `[...document.querySelectorAll('.providers li')].find((li) => li.innerText.includes('Rechenzentrum S')).querySelector('button').click()`,
  );
  await sleep(500);
  await p.tab('Standort');
  await sleep(300);
  console.log(
    'Standorte:',
    await p.eval(
      `[...document.querySelectorAll('.sites li')].map((li) => li.innerText.replace(/\\s+/g, ' ')).join(' || ')`,
    ),
  );
  await p.eval(
    `[...document.querySelectorAll('.sites li')].find((li) => li.innerText.includes('Rechenzentrum S')).querySelector('button').click()`,
  );
  await sleep(800);
  await p.shot(`${OUT}/m5-2-hall-building.png`);
  // Let the construction (20 days) finish at 4x.
  await p.eval(
    `[...document.querySelectorAll('.speed')].find((b) => b.textContent === '4×').click()`,
  );
  for (let i = 0; i < 200 && (await p.eval(`document.body.innerText.includes('Im Bau')`)); i++) {
    await p.eval(
      `(() => { const d = document.querySelector('[role=alertdialog]'); if (d) { const bs = d.querySelectorAll('button.option:not([disabled])'); bs[bs.length - 1]?.click(); } })()`,
    );
    await p.eval(
      `[...document.querySelectorAll('.speed')].find((b) => b.textContent === '4×').click()`,
    );
    await sleep(1000);
  }
  await p.eval(
    `[...document.querySelectorAll('.speed')].find((b) => b.textContent === 'Pause').click()`,
  );
  await sleep(500);
  console.log('Fertig:', !(await p.eval(`document.body.innerText.includes('Im Bau')`)));
  await p.shot(`${OUT}/m5-3-hall.png`);
  const errs = p.logs.filter((l) => /EXCEPTION|error|warn/i.test(l) && !/401/.test(l));
  console.log('\nKonsole:', errs.length ? errs : 'keine Fehler');
} finally {
  await b.close();
}
