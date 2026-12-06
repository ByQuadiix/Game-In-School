// Blown fuse: three servers in the garage exceed the 3 kW connection.
//   PLAYER_USER=... PLAYER_TEMP=... node tools/e2e/fuse.mjs [shots-dir]   (fresh account)
import { launch, sleep } from './cdp.mjs';

const GAME = process.env.GAME ?? 'http://localhost:8080';
const OUT = process.argv[2] ?? '.';
const { PLAYER_USER, PLAYER_TEMP } = process.env;
const PASS = 'Spieler-Pass-1!';
if (!PLAYER_USER || !PLAYER_TEMP) {
  console.error('Set PLAYER_USER and PLAYER_TEMP (temporary password of a fresh account).');
  process.exit(2);
}
const has = (t) => `document.body.innerText.includes(${JSON.stringify(t)})`;
const speed = (label) =>
  `[...document.querySelectorAll('.speed')].find((b) => b.textContent === '${label}').click()`;

const b = await launch({ port: 9339, headless: process.env.HEADLESS === '1' });
try {
  const p = await b.page();
  await p.viewport(1600, 900);
  await p.goto(GAME, 2500);
  await p.fill('#username', PLAYER_USER);
  await p.fill('#password', PLAYER_TEMP);
  await p.clickText('Anmelden');
  await p.waitFor(`!!document.querySelector('#current')`);
  await p.fill('#current', PLAYER_TEMP);
  await p.fill('#next', PASS);
  await p.fill('#repeat', PASS);
  await p.clickText('Passwort ändern');
  await p.waitFor(has('Deine Spielstände'));
  await p.waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Neues Spiel')`);
  await p.clickText('Neues Spiel');
  await p.fill('#name-1', 'Kurzschluss GmbH');
  await p.clickText('Firma gründen');
  await p.waitFor(has('Gehäuse ins Rack einbauen'), 10000);

  console.log('== 3 Server kaufen');
  await p.clickText('Einkauf');
  await sleep(300);
  for (const [id, n] of [
    ['chassis_2u', 3],
    ['gpu_vx8_used', 6],
    ['cpu_k8', 3],
    ['ram_16', 3],
    ['ssd_2', 3],
    ['psu_750', 3],
  ]) {
    await p.fill(`#q-${id}`, String(n));
    await p.eval(
      `document.querySelector('#q-${id}').closest('li').querySelector('button').click()`,
    );
    await sleep(250);
  }
  await p.eval(speed('4×'));
  await p.waitFor(`!document.body.innerText.includes('Unterwegs')`, 30000);
  await p.eval(speed('Pause'));

  console.log('== Zusammenbauen');
  await p.clickText('Server');
  await sleep(300);
  for (let n = 0; n < 3; n++) {
    await p.clickText('Gehäuse ins Rack einbauen');
    await sleep(300);
  }
  const want = [
    'Voltara VX-8 (gebraucht)',
    'Voltara VX-8 (gebraucht)',
    'Kernwerk K8',
    'Speicherriegel 16 GB',
    'Flitz-SSD 2 TB',
    'Netzteil 750 W (80 %)',
  ];
  for (let n = 0; n < 3; n++) {
    for (const name of want) {
      await p.eval(
        `(() => { const card = document.querySelectorAll('.server')[${n}]; const s = card.querySelector('select'); const o = [...s.options].find((x) => x.textContent === ${JSON.stringify(name)}); s.value = o.value; s.dispatchEvent(new Event('change')); })()`,
      );
      await sleep(80);
      await p.eval(
        `[...document.querySelectorAll('.server')[${n}].querySelectorAll('button')].find((b) => b.textContent.trim() === 'Einbauen').click()`,
      );
      await sleep(250);
    }
  }
  for (let n = 0; n < 3; n++) {
    await p.eval(
      `[...document.querySelectorAll('.server')[${n}].querySelectorAll('button')].find((b) => b.textContent.trim() === 'Einschalten').click()`,
    );
    await sleep(300);
  }
  console.log(
    'Warnung im Panel:',
    await p.eval(`document.querySelector('.room .bad')?.textContent ?? '(keine)'`),
  );
  const money = await p.text('.money');

  console.log('== 4× und warten');
  await p.eval(speed('4×'));
  await p.waitFor(`!!document.querySelector('.alert')`, 10000);
  await sleep(1200);
  console.log('Hinweis:', (await p.text('.alert')).replace(/\n/g, ' | '));
  console.log(
    'Tempo danach:',
    await p.eval(`document.querySelector('.speed[aria-pressed=true]').textContent`),
  );
  console.log(
    'Server:',
    await p.eval(
      `[...document.querySelectorAll('.server .badge')].map((b) => b.textContent).join(', ')`,
    ),
  );
  await p.eval(speed('Pause'));
  await sleep(400);
  await p.shot(`${OUT}/fuse-1-smoke.png`);
  await p.eval(`document.querySelector('[aria-label="Hineinzoomen"]').click()`);
  await p.eval(`document.querySelector('[aria-label="Hineinzoomen"]').click()`);
  await sleep(500);
  await p.shot(`${OUT}/fuse-2-closeup.png`);

  console.log('== Ersetzen');
  const before = await p.text('.money');
  await p.eval(`document.querySelector('.alert button').click()`);
  await p.waitFor(`!document.querySelector('.alert')`);
  console.log('Geld:', money, '->', before, '->', await p.text('.money'));
  await p.clickText('Ereignisse');
  await sleep(300);
  console.log('Ereignisse:', (await p.text('.log')).split('\n').slice(0, 4).join(' | '));
  const errs = p.logs.filter((l) => /EXCEPTION|error|warn/i.test(l) && !/401/.test(l));
  console.log('Konsole:', errs.length ? errs : 'keine Fehler');
} finally {
  await b.close();
}
