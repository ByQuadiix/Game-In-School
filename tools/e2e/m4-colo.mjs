// M4 colocation: open a provider, rent racks, move a server from the garage, run it there,
// hire staff, take a loan. Prepare with seed-phase2.ts (account with own password).
//   PLAYER_USER=... PLAYER_PASS=... [PLAYER_TEMP=... if the password is still temporary] node tools/e2e/m4-colo.mjs [shots]
import { launch, sleep } from './cdp.mjs';

const GAME = process.env.GAME ?? 'http://localhost:8080';
const OUT = process.argv[2] ?? '.';
const { PLAYER_USER, PLAYER_PASS } = process.env;
const has = (t) => `document.body.innerText.includes(${JSON.stringify(t)})`;
const speed = (l) =>
  `[...document.querySelectorAll('.speed')].find((b) => b.textContent === '${l}').click()`;
const step = (s) => console.log(`\n== ${s}`);
const b = await launch({ port: 9343, headless: process.env.HEADLESS === '1' });
try {
  const p = await b.page();
  await p.viewport(1600, 900);
  await p.goto(GAME, 2500);
  await p.fill('#username', PLAYER_USER);
  await p.fill('#password', process.env.PLAYER_TEMP ?? PLAYER_PASS);
  await p.clickText('Anmelden');
  await p.waitFor(
    `!!document.querySelector('#current') || document.body.innerText.includes('Deine Spielstände')`,
  );
  if (await p.eval(`!!document.querySelector('#current')`)) {
    await p.fill('#current', process.env.PLAYER_TEMP);
    await p.fill('#next', PLAYER_PASS);
    await p.fill('#repeat', PLAYER_PASS);
    await p.clickText('Passwort ändern');
  }
  await p.waitFor(
    `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Weiterspielen')`,
  );
  await p.clickText('Weiterspielen');
  await p.waitFor(`!!document.querySelector('.time')`, 10000);
  console.log('Kopfzeile:', (await p.text('.bar')).split('\n').slice(0, 4).join(' | '));

  step('Standort: Vertrag mit Hafenblick, 2 Racks mieten');
  await p.tab('Standort');
  await p.eval(
    `[...document.querySelectorAll('.providers li')].find((li) => li.innerText.includes('Hafenblick')).querySelector('button').click()`,
  );
  await p.waitFor(has('Rechenzentrum Hafenblick'));
  await sleep(300);
  await p.eval(
    `[...document.querySelectorAll('.sites li')].find((li) => li.innerText.includes('Hafenblick')).querySelector('button').click()`,
  );
  await sleep(500);
  for (let i = 0; i < 2; i++) {
    await p.eval(
      `[...document.querySelectorAll('button')].find((b) => b.textContent.startsWith('Rack mieten')).click()`,
    );
    await sleep(250);
  }
  console.log('Raum:', (await p.text('.room')).split('\n').slice(0, 12).join(' | '));

  step('Server aus der Garage umziehen');
  await p.tab('Standort');
  await p.eval(
    `[...document.querySelectorAll('.sites li')].find((li) => li.innerText.includes('Garage')).querySelector('button').click()`,
  );
  await sleep(400);
  await p.eval(
    `[...document.querySelector('.server').querySelectorAll('button')].find((b) => b.textContent.trim() === 'Ausschalten').click()`,
  );
  await sleep(400);
  await p.eval(
    `(() => { const s = document.querySelector('.server select[id^=move]'); const o = [...s.options].find((x) => x.textContent.includes('Hafenblick, Rack 1')); s.value = o.value; s.dispatchEvent(new Event('change')); })()`,
  );
  await sleep(100);
  await p.eval(
    `[...document.querySelector('.server').querySelectorAll('button')].find((b) => b.textContent.trim() === 'Umziehen').click()`,
  );
  await sleep(400);
  await p.tab('Standort');
  console.log(
    'Unterwegs:',
    await p.eval(
      `[...document.querySelectorAll('.box')].find((b) => b.innerText.startsWith('Unterwegs'))?.innerText.replace(/\\n/g, ' | ') ?? '(nichts)'`,
    ),
  );
  await p.eval(speed('4×'));
  await p.waitFor(`!document.body.innerText.includes('Unterwegs')`, 20000);
  await p.eval(speed('Pause'));
  await p.eval(
    `[...document.querySelectorAll('.sites li')].find((li) => li.innerText.includes('Hafenblick')).querySelector('button').click()`,
  );
  await sleep(400);
  await p.eval(
    `[...document.querySelector('.server').querySelectorAll('button')].find((b) => b.textContent.trim() === 'Einschalten').click()`,
  );
  await sleep(400);
  console.log(
    'Server im RZ:',
    await p.eval(`document.querySelector('.server .badge').textContent`),
  );
  await p.shot(`${OUT}/m4-1-colo.png`);

  step('Garage kündigen, Personal, Kredit');
  await p.tab('Standort');
  await p.eval(
    `[...document.querySelectorAll('.sites li')].find((li) => li.innerText.includes('Garage')).querySelectorAll('button')[1]?.click()`,
  );
  await sleep(400);
  console.log(
    'Standorte:',
    await p.eval(
      `[...document.querySelectorAll('.sites li strong')].map((s) => s.textContent).join(', ')`,
    ),
  );
  await p.tab('Personal');
  await p.eval(`document.querySelector('[aria-label="Forscher einstellen"]').click()`);
  await sleep(300);
  await p.eval(`document.querySelector('[aria-label="Techniker einstellen"]').click()`);
  await sleep(300);
  console.log(
    'Gehälter:',
    await p.eval(
      `[...document.querySelectorAll('.box p')].find((x) => x.textContent.startsWith('Gehälter')).textContent`,
    ),
  );
  await p.tab('Übersicht');
  await p.fill('#loan-amount', '20000');
  await p.clickText('Kredit aufnehmen');
  await sleep(500);
  console.log('Kredit:', (await p.text('.box:nth-of-type(2)')).split('\n').slice(0, 9).join(' | '));
  await p.eval(speed('1×'));
  await sleep(3000);
  await p.tab('Standort');
  await sleep(200);
  await p.shot(`${OUT}/m4-2-sites.png`);
  const errs = p.logs.filter((l) => /EXCEPTION|error|warn/i.test(l) && !/401/.test(l));
  console.log('\nKonsole:', errs.length ? errs : 'keine Fehler');
} finally {
  await b.close();
}
