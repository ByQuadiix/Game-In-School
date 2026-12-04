// Builds standalone/pc-diagnose.html: one self-contained file (HTML + CSS + JS +
// Three.js) that can be opened directly in Chrome without any server.
// Usage: npm run build:standalone
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(dir, '..');

const result = await build({
  entryPoints: [path.join(dir, 'entry.js')],
  bundle: true,
  format: 'iife',
  minify: true,
  target: ['chrome90'],
  external: ['/vendor/*'],
  write: false,
  legalComments: 'none',
});

const js = result.outputFiles[0].text.replace(/<\/script/gi, '<\\/script');
const css = fs.readFileSync(path.join(root, 'public/style.css'), 'utf8');
let html = fs.readFileSync(path.join(root, 'public/index.html'), 'utf8');

html = html
  .replace('<link rel="stylesheet" href="/static/style.css">', () => `<style>\n${css}\n</style>`)
  .replace('<script type="module" src="/static/diag.js"></script>', () => `<script>\n${js}\n</script>`)
  .replace('<title>KI-Firma · PC-Diagnose</title>', '<title>KI-Firma · PC-Diagnose (Offline)</title>');

if (html.includes('/static/')) throw new Error('unreplaced /static/ reference');
const out = path.join(dir, 'pc-diagnose.html');
fs.writeFileSync(out, html);
console.log(`geschrieben: ${out} (${Math.round(html.length / 1024)} KB)`);
