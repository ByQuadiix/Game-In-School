// End-to-end check of M1 in real Chrome: admin creates an account, the player
// logs in, changes the password, sees the 3D scene, gets locked out by the admin.
import { launch, sleep } from './cdp.mjs';

const GAME = process.env.GAME ?? 'http://localhost:8080';
const ADMIN = process.env.ADMIN ?? 'http://localhost:8081';
const OUT = process.argv[2] ?? '.';
const ADMIN_USER = process.env.ADMIN_USER ?? 'root';
const ADMIN_PASS = process.env.ADMIN_PASS;
if (!ADMIN_PASS) {
  console.error('Set ADMIN_PASS (and optionally ADMIN_USER) to an existing admin login.');
  process.exit(2);
}
const user = `anna${Date.now() % 10000}`;
const temp = 'vorlaeufig-1234';
const final = 'Anna-Passwort-1!';
const step = (s) => console.log(`\n== ${s}`);

const browser = await launch({ headless: process.env.HEADLESS === '1' });
try {
  const admin = await browser.page();
  await admin.viewport(1280, 800);

  step('Admin-Login');
  await admin.goto(ADMIN);
  await admin.waitFor(`!!document.querySelector('#u')`);
  await admin.fill('#u', ADMIN_USER);
  await admin.fill('#p', ADMIN_PASS);
  await admin.clickText('Anmelden');
  await admin.waitFor(`document.body.innerText.includes('Account anlegen')`);

  step('Account anlegen (zuerst mit schwachem Passwort)');
  await admin.clickText('Account anlegen');
  await admin.fill('#c-user', user);
  await admin.fill('#c-name', 'Anna Test');
  await admin.fill('#c-pass', 'abc');
  await sleep(200);
  console.log(
    'Validierung:',
    (await admin.text('form.create'))
      .split('\n')
      .filter((l) => l.startsWith('Mindestens'))
      .join(' | '),
  );
  await admin.fill('#c-pass', temp);
  await admin.eval(`document.querySelector('form.create button[type=submit]').click()`);
  await admin.waitFor(`document.body.innerText.includes('Zugangsdaten für')`);
  await admin.shot(`${OUT}/1-admin-accounts.png`);

  step('Spieler-Login mit vorläufigem Passwort');
  const game = await browser.page();
  await game.viewport(1366, 768);
  await game.goto(GAME, 2500);
  await game.waitFor(`!!document.querySelector('#username')`);
  await game.shot(`${OUT}/2-game-login.png`);
  await game.fill('#username', user);
  await game.fill('#password', 'falsch-1!');
  await game.clickText('Anmelden');
  await game.waitFor(`!!document.querySelector('.error-box')`);
  console.log('Falsches Passwort ->', await game.text('.error-box'));
  await game.fill('#password', temp);
  await game.clickText('Anmelden');
  await game.waitFor(`document.body.innerText.includes('Eigenes Passwort festlegen')`);

  step('Passwort ändern');
  await game.fill('#current', temp);
  await game.fill('#next', 'kurz');
  await sleep(200);
  console.log(
    'Regeln:',
    (await game.text('form'))
      .split('\n')
      .filter((l) => l.startsWith('Mindestens'))
      .join(' | '),
  );
  await game.shot(`${OUT}/3-game-password.png`);
  await game.fill('#next', final);
  await game.fill('#repeat', final);
  await game.clickText('Passwort ändern');
  // Since M2 the player lands in the save slot list first.
  await game.waitFor(
    `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Neues Spiel')`,
  );
  await game.clickText('Neues Spiel');
  await game.fill('#name-1', 'Testfirma');
  await game.clickText('Firma gründen');
  await game.waitFor(`document.body.innerText.includes('Verbunden')`, 10000);
  await sleep(800);
  console.log('Statusleiste:', (await game.text('.bar')).replace(/\n/g, ' | '));
  await game.shot(`${OUT}/4-game-scene.png`);

  step('Kamera drehen und zoomen, Debug-Werte');
  await game.goto(`${GAME}/?debug`, 2500);
  await game.waitFor(
    `[...document.querySelectorAll('button')].some((b) => b.textContent.trim() === 'Weiterspielen')`,
  );
  await game.clickText('Weiterspielen');
  await game.waitFor(`document.body.innerText.includes('Draw-Calls')`, 10000);
  console.log('Debug:', (await game.text('.debug')).replace(/\n/g, ' | '));
  await game.key('e', 'KeyE');
  await sleep(400);
  await game.key('+', 'Equal');
  await sleep(300);
  await game.shot(`${OUT}/5-game-rotated.png`);
  console.log('Debug nach Drehung:', (await game.text('.debug')).replace(/\n/g, ' | '));

  step('Admin sieht Spieler online und sperrt ihn');
  await admin.send('Page.reload');
  await sleep(1500);
  await admin.waitFor(`document.body.innerText.includes('online')`);
  const row = `[...document.querySelectorAll('tbody tr')].find((tr) => tr.innerText.includes('${user}'))`;
  console.log('Admin-Zeile:', (await admin.eval(`${row}.innerText`)).replace(/\s+/g, ' '));
  await admin.eval(
    `[...${row}.querySelectorAll('button')].find((b) => b.textContent.trim() === 'Sperren').click()`,
  );
  await game.waitFor(`document.body.innerText.includes('gesperrt')`, 5000);
  console.log('Spieler sieht:', await game.text('.notice'));
  await game.shot(`${OUT}/6-game-locked.png`);

  step('Protokoll');
  await admin.clickText('Protokoll');
  await sleep(800);
  await admin.waitFor(`document.querySelectorAll('tbody tr').length > 3`);
  console.log((await admin.text('tbody')).split('\n').slice(0, 9).join('\n'));
  await admin.shot(`${OUT}/7-admin-audit.png`);

  const errs = [...admin.logs, ...game.logs].filter(
    (l) => /error|EXCEPTION|warn/i.test(l) && !/401/.test(l),
  );
  console.log('\nKonsolen-Fehler/Warnungen:', errs.length ? errs : 'keine');
} finally {
  await browser.close();
}
