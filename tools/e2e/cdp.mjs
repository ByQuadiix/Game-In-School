// Minimal Chrome DevTools Protocol helper (no dependencies).
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function launch({ port = 9334, headless = false } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'kif-chrome-'));
  const args = [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--window-size=1400,900',
    // Keep rendering when the window is hidden behind others (frame timing in perf.mjs).
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    'about:blank',
  ];
  if (headless) args.unshift('--headless=new');
  const proc = spawn(CHROME, args, { stdio: 'ignore' });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(`${base}/json/version`);
      break;
    } catch {
      await sleep(200);
    }
  }
  return {
    async page() {
      const list = await (await fetch(`${base}/json`)).json();
      let t = list.find((x) => x.type === 'page' && x.url === 'about:blank');
      if (!t) t = await (await fetch(`${base}/json/new?about:blank`, { method: 'PUT' })).json();
      return openPage(t.webSocketDebuggerUrl);
    },
    async close() {
      proc.kill();
      await sleep(800);
      try {
        rmSync(profile, { recursive: true, force: true });
      } catch {}
    },
  };
}

async function openPage(wsUrl) {
  const ws = new WebSocket(wsUrl);
  await new Promise((r) => ws.addEventListener('open', r, { once: true }));
  let id = 0;
  const pending = new Map();
  const logs = [];
  ws.addEventListener('message', (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending.has(m.id)) {
      pending.get(m.id)(m);
      pending.delete(m.id);
    }
    if (m.method === 'Runtime.consoleAPICalled')
      logs.push(
        `${m.params.type}: ${m.params.args.map((a) => a.value ?? a.description).join(' ')}`,
      );
    if (m.method === 'Runtime.exceptionThrown')
      logs.push(
        `EXCEPTION: ${m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text}`,
      );
    if (m.method === 'Log.entryAdded') logs.push(`${m.params.entry.level}: ${m.params.entry.text}`);
  });
  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const i = ++id;
      pending.set(i, (m) =>
        m.error ? rej(new Error(`${method}: ${m.error.message}`)) : res(m.result),
      );
      ws.send(JSON.stringify({ id: i, method, params }));
    });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Log.enable');
  const page = {
    logs,
    send,
    async viewport(width, height, dpr = 1) {
      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: dpr,
        mobile: false,
      });
    },
    async goto(url, wait = 1500) {
      await send('Page.navigate', { url });
      await sleep(wait);
    },
    async eval(expr) {
      const r = await send('Runtime.evaluate', {
        expression: expr,
        awaitPromise: true,
        returnByValue: true,
      });
      if (r.exceptionDetails)
        throw new Error(
          `eval failed: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`,
        );
      return r.result.value;
    },
    async waitFor(expr, ms = 8000) {
      const t0 = Date.now();
      while (Date.now() - t0 < ms) {
        if (await page.eval(expr)) return true;
        await sleep(100);
      }
      throw new Error(`timeout waiting for: ${expr}`);
    },
    async fill(sel, value) {
      await page.eval(
        `(() => { const el = document.querySelector(${JSON.stringify(sel)}); el.focus(); el.value = ${JSON.stringify(value)}; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('blur')); return true; })()`,
      );
    },
    async click(sel) {
      await page.eval(
        `(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) throw new Error('not found: ' + ${JSON.stringify(sel)}); el.click(); return true; })()`,
      );
    },
    async clickText(text, tag = 'button') {
      await page.eval(
        `(() => { const el = [...document.querySelectorAll(${JSON.stringify(tag)})].find((b) => b.textContent.trim() === ${JSON.stringify(text)}); if (!el) throw new Error('no ${tag} with text: ' + ${JSON.stringify(text)}); el.click(); return true; })()`,
      );
    },
    /** Opens a side tab; switches the group (Betrieb/Firma) first if the tab is not visible. */
    async tab(name) {
      const sel = `[...document.querySelectorAll('.tab')].find((b) => b.textContent.trim() === ${JSON.stringify(name)})`;
      if (!(await page.eval(`!!${sel}`))) {
        const groups = await page.eval(
          `[...document.querySelectorAll('.group')].map((g) => g.textContent.trim())`,
        );
        for (const g of groups) {
          await page.clickText(g);
          await sleep(150);
          if (await page.eval(`!!${sel}`)) break;
        }
      }
      await page.eval(`${sel}.click()`);
      await sleep(150);
    },
    async key(key, code) {
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, text: key });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, code });
    },
    async text(sel = 'body') {
      return page.eval(`document.querySelector(${JSON.stringify(sel)})?.innerText ?? ''`);
    },
    async shot(file) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(file, Buffer.from(data, 'base64'));
      return file;
    },
  };
  return page;
}
