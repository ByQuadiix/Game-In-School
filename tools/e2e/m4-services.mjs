// M4 services: switch the seeded server to Fjord-14B for the code service, set the code price,
// let time run and check the service panel. Prepare with seed-phase2.ts.
//   PLAYER_USER=... PLAYER_TEMP=... PLAYER_PASS=... node tools/e2e/m4-services.mjs [shots]
import { launch, sleep } from './cdp.mjs';

const GAME = process.env.GAME ?? 'http://localhost:8080';
const OUT = process.argv[2] ?? '.';
const { PLAYER_USER, PLAYER_PASS, PLAYER_TEMP } = process.env;
const speed = (l) =>
  `[...document.querySelectorAll('.speed')].find((b) => b.textContent === '${l}').click()`;
const step = (s) => console.log(`\n== ${s}`);

const b = await launch({ port: 9345, headless: process.env.HEADLESS === '1' });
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

  step('Server: Modell und Dienst wählen');
  await p.tab('Server');
  const options = await p.eval(
    `[...document.querySelector('select[id^=model-]').options].map((o) => (o.disabled ? '(x) ' : '') + o.textContent.trim().replace(/\\s+/g, ' '))`,
  );
  console.log('Auswahl:', options.join(' | '));
  await p.eval(
    `(() => { const s = document.querySelector('select[id^=model-]'); s.value = 'fjord_14b|code'; s.dispatchEvent(new Event('change', { bubbles: true })); })()`,
  );
  await sleep(400);
  console.log('Server:', (await p.text('.server')).split('\n').slice(0, 3).join(' | '));
  await p.shot(`${OUT}/m4-5-model.png`);

  step('Dienst: Code-Preis 1,20 €');
  await p.tab('Dienst');
  await p.fill('#price-code', '1.2');
  await p.eval(
    `[...document.querySelectorAll('form.price')].find((f) => f.querySelector('#price-code')).querySelector('button').click()`,
  );
  await sleep(300);
  await p.eval(speed('4×'));
  for (let i = 0; i < 30; i++) {
    await p.eval(
      `(() => { const d = document.querySelector('[role=alertdialog]'); if (d) { const bs = d.querySelectorAll('button.option:not([disabled])'); bs[bs.length - 1]?.click(); } })()`,
    );
    await p.eval(speed('4×'));
    await sleep(500);
  }
  await p.eval(speed('Pause'));
  await sleep(300);
  const boxes = await p.eval(
    `[...document.querySelectorAll('.panel-body .box')].slice(0, 3).map((b) => b.innerText.replace(/\\n+/g, ' | '))`,
  );
  for (const x of boxes) console.log('-', x);
  console.log(
    'Kundengruppen:',
    await p.eval(
      `[...document.querySelectorAll('.tbl')][0].innerText.replace(/\\t/g, ' ').replace(/\\n+/g, ' | ')`,
    ),
  );
  await p.shot(`${OUT}/m4-6-services.png`);

  step('Forschung Phase 2');
  await p.tab('Forschung');
  await sleep(300);
  console.log(
    'Knoten:',
    await p.eval(
      `[...document.querySelectorAll('.node')].map((n) => n.querySelector('header').innerText + ' [' + n.querySelector('.state').innerText + ']').join(', ')`,
    ),
  );
  await p.shot(`${OUT}/m4-7-research.png`);
  const errs = p.logs.filter((l) => /EXCEPTION|error|warn/i.test(l) && !/401/.test(l));
  console.log('\nKonsole:', errs.length ? errs : 'keine Fehler');
} finally {
  await b.close();
}
