// M4 contracts: accept a chat SLA contract and a training job (seeded offers), let time run,
// check fulfilment and the training progress. Prepare with `seed-phase2.ts <user> contracts`.
//   PLAYER_USER=... PLAYER_TEMP=... PLAYER_PASS=... node tools/e2e/m4-contracts.mjs [shots]
import { launch, sleep } from './cdp.mjs';

const GAME = process.env.GAME ?? 'http://localhost:8080';
const OUT = process.argv[2] ?? '.';
const { PLAYER_USER, PLAYER_PASS, PLAYER_TEMP } = process.env;
const speed = (l) =>
  `[...document.querySelectorAll('.speed')].find((b) => b.textContent === '${l}').click()`;
const step = (s) => console.log(`\n== ${s}`);

const b = await launch({ port: 9346, headless: process.env.HEADLESS === '1' });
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

  step('Angebote ansehen und annehmen');
  await p.tab('Verträge');
  await sleep(300);
  console.log(
    'Angebote:',
    await p.eval(
      `[...document.querySelectorAll('.list li')].map((li) => li.innerText.replace(/\\n+/g, ' | ')).join(' || ')`,
    ),
  );
  await p.shot(`${OUT}/m4-8-offers.png`);
  for (let i = 0; i < 2; i++) {
    await p.eval(
      `[...document.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Annehmen').click()`,
    );
    await sleep(400);
  }

  step('Zwei Spieltage laufen lassen');
  const start = await p.text('.time');
  await p.eval(speed('4×'));
  for (let i = 0; i < 40; i++) {
    await p.eval(
      `(() => { const d = document.querySelector('[role=alertdialog]'); if (d) { const bs = d.querySelectorAll('button.option:not([disabled])'); bs[bs.length - 1]?.click(); } })()`,
    );
    await p.eval(speed('4×'));
    await sleep(500);
  }
  await p.eval(speed('Pause'));
  await sleep(300);
  console.log('Zeit:', start, '->', await p.text('.time'));
  console.log(
    'Laufend:',
    await p.eval(
      `[...document.querySelectorAll('.list li')].map((li) => li.innerText.replace(/\\n+/g, ' | ')).join(' || ')`,
    ),
  );
  await p.shot(`${OUT}/m4-9-contracts.png`);
  const errs = p.logs.filter((l) => /EXCEPTION|error|warn/i.test(l) && !/401/.test(l));
  console.log('\nKonsole:', errs.length ? errs : 'keine Fehler');
} finally {
  await b.close();
}
