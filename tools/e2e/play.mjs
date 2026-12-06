// M2 end-to-end: new game, buy parts, build a server, earn money, save and continue.
// Needs a running server and an account with a temporary password:
//   PLAYER_USER=... PLAYER_TEMP=... [PLAYER_PASS=...] ADMIN_USER=... ADMIN_PASS=... node tools/e2e/play.mjs [shots-dir]
import { launch, sleep } from './cdp.mjs';

const GAME = process.env.GAME ?? 'http://localhost:8080';
const ADMIN = process.env.ADMIN ?? 'http://localhost:8081';
const OUT = process.argv[2] ?? '.';
const { PLAYER_USER, PLAYER_TEMP, ADMIN_USER = 'root', ADMIN_PASS } = process.env;
const PLAYER_PASS = process.env.PLAYER_PASS ?? 'Spieler-Pass-1!';
if (!PLAYER_USER || !PLAYER_TEMP || !ADMIN_PASS) {
  console.error('Set PLAYER_USER, PLAYER_TEMP (temporary password) and ADMIN_PASS.');
  process.exit(2);
}
const step = (s) => console.log(`\n== ${s}`);
const has = (text) => `document.body.innerText.includes(${JSON.stringify(text)})`;

const browser = await launch({ port: 9337, headless: process.env.HEADLESS === '1' });
try {
  const p = await browser.page();
  await p.viewport(1600, 900);

  step('Login und Passwort festlegen');
  await p.goto(GAME, 2500);
  await p.fill('#username', PLAYER_USER);
  await p.fill('#password', PLAYER_TEMP);
  await p.clickText('Anmelden');
  await p.waitFor(`!!document.querySelector('#current')`);
  await p.fill('#current', PLAYER_TEMP);
  await p.fill('#next', PLAYER_PASS);
  await p.fill('#repeat', PLAYER_PASS);
  await p.clickText('Passwort ändern');
  await p.waitFor(has('Deine Spielstände'));
  await p.waitFor(`[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Neues Spiel')`);
  await sleep(500);
  await p.shot(`${OUT}/m2-1-lobby.png`);

  step('Neues Spiel in Slot 1');
  await p.clickText('Neues Spiel');
  await p.fill('#name-1', 'Rechenkraft AG');
  await p.clickText('Firma gründen');
  await p.waitFor(has('Gehäuse ins Rack einbauen'), 10000);
  console.log('Kopfzeile:', (await p.text('.bar')).replace(/\n/g, ' | '));

  step('Bauteile kaufen');
  await p.clickText('Einkauf');
  await sleep(300);
  const buy = async (componentId, qty = 1) => {
    await p.fill(`#q-${componentId}`, String(qty));
    await p.eval(
      `document.querySelector('#q-${componentId}').closest('li').querySelector('button').click()`,
    );
    await sleep(250);
  };
  for (const [id, n] of [
    ['chassis_2u', 1],
    ['gpu_vx8_used', 2],
    ['cpu_k8', 1],
    ['ram_16', 1],
    ['ssd_2', 1],
    ['psu_750', 1],
  ])
    await buy(id, n);
  await p.waitFor(has('Unterwegs'));
  console.log('Unterwegs:', (await p.text('.box')).split('\n').slice(0, 8).join(' | '));
  await p.shot(`${OUT}/m2-2-shop.png`);

  step('Zeit vorspulen (4×) bis zur Lieferung');
  await p.eval(
    `[...document.querySelectorAll('.speed')].find((b) => b.textContent === '4×').click()`,
  );
  await p.waitFor(`!document.body.innerText.includes('Unterwegs')`, 30000);
  await p.eval(
    `[...document.querySelectorAll('.speed')].find((b) => b.textContent === 'Pause').click()`,
  );
  await sleep(400);
  console.log('Zeit:', await p.text('.time'));

  step('Server bauen');
  await p.clickText('Server');
  await sleep(300);
  await p.clickText('Gehäuse ins Rack einbauen');
  await p.waitFor(`!!document.querySelector('.server select')`);
  for (let i = 0; i < 7; i++) {
    const done = await p.eval(
      `(() => { const s = document.querySelector('.server select'); const opt = [...s.options].find((o) => o.value); if (!opt) return true; s.value = opt.value; s.dispatchEvent(new Event('change')); return false; })()`,
    );
    if (done) break;
    await sleep(100);
    await p.eval(
      `[...document.querySelector('.server').querySelectorAll('button')].find((b) => b.textContent.trim() === 'Einbauen').click()`,
    );
    await sleep(300);
  }
  console.log('Server vorher:', (await p.text('.server')).split('\n').slice(0, 3).join(' | '));
  await p.clickText('Einschalten');
  await p.waitFor(`document.querySelector('.server .badge')?.textContent.includes('läuft')`);
  console.log('Server:', (await p.text('.server')).split('\n').slice(0, 3).join(' | '));

  step('Spielen (4×), Kunden und Umsatz');
  await p.eval(
    `[...document.querySelectorAll('.speed')].find((b) => b.textContent === '4×').click()`,
  );
  await sleep(12000);
  await p.shot(`${OUT}/m2-3-servers.png`);
  await p.clickText('Dienst');
  await sleep(500);
  console.log(
    'Dienst:',
    (await p.text('.side-body'))
      .split('\n')
      .filter((l) => /Kapazität|Bedient|Auslastung|Umsatz|Ruf|Hobby|Startups/.test(l))
      .join(' | '),
  );
  await p.shot(`${OUT}/m2-4-service.png`);
  await p.clickText('Übersicht');
  await sleep(500);
  await p.shot(`${OUT}/m2-5-overview.png`);
  await p.eval(
    `[...document.querySelectorAll('.speed')].find((b) => b.textContent === 'Pause').click()`,
  );
  await sleep(500);
  const timeBefore = await p.text('.time');
  const moneyBefore = await p.text('.money');
  console.log('Stand:', timeBefore, moneyBefore);

  step('Zurück zu den Spielständen und weiterspielen');
  await p.clickText('Spielstände');
  await p.waitFor(has('Weiterspielen'));
  console.log('Slot 1:', (await p.text('.slot')).split('\n').slice(0, 3).join(' | '));
  await p.shot(`${OUT}/m2-6-lobby-after.png`);
  await p.clickText('Weiterspielen');
  await p.waitFor(`!!document.querySelector('.time')`, 10000);
  console.log(
    'Weiter bei:',
    await p.text('.time'),
    await p.text('.money'),
    '(vorher',
    timeBefore,
    moneyBefore + ')',
  );

  step('Admin: Welten');
  const a = await browser.page();
  await a.viewport(1400, 800);
  await a.goto(ADMIN, 1500);
  await a.fill('#u', ADMIN_USER);
  await a.fill('#p', ADMIN_PASS);
  await a.clickText('Anmelden');
  await a.waitFor(has('Account anlegen'));
  await a.clickText('Welten');
  await a.waitFor(has('Rechenkraft AG'));
  await a.clickText('Spielstände');
  await a.waitFor(has('Snapshot anlegen'));
  console.log('Admin Welt:', (await a.text('tbody tr')).replace(/\s+/g, ' '));
  await a.shot(`${OUT}/m2-7-admin-worlds.png`);

  const errs = [...p.logs, ...a.logs].filter(
    (l) => /EXCEPTION|warn|error/i.test(l) && !/401/.test(l),
  );
  console.log('\nKonsolen-Fehler/Warnungen:', errs.length ? errs : 'keine');
} finally {
  await browser.close();
}
