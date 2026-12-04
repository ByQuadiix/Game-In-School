// Results overview for the M0 diagnostic page.
const $ = (id) => document.getElementById(id);
const token = new URLSearchParams(location.search).get('token') || '';
let data = [];

function stage(r, key) {
  return (r.render3d?.stages || []).find((s) => s.key === key);
}

const COLUMNS = [
  ['Eingang', (x) => x.receivedAt.replace('T', ' ').slice(0, 16)],
  ['Ort / Label', (x) => x.report.label || '–'],
  ['Ergebnis', (x) => x.report.verdict?.title || '–'],
  ['GPU', (x) => x.report.gpu?.webgl2?.unmaskedRenderer || x.report.gpu?.webgl1?.unmaskedRenderer || '–', 'wrap'],
  ['WebGL2', (x) => (x.report.gpu?.webgl2?.available ? 'ja' : 'nein')],
  ['Software', (x) => (x.report.gpu?.webgl2?.software ? 'JA' : 'nein')],
  ['FPS typisch', (x) => stage(x.report, 'typical')?.avgFps ?? '–'],
  ['FPS groß', (x) => stage(x.report, 'large')?.avgFps ?? '–'],
  ['FPS Draw-Calls', (x) => stage(x.report, 'drawcalls')?.avgFps ?? '–'],
  ['FPS DPR 2', (x) => stage(x.report, 'hidpi')?.avgFps ?? '–'],
  ['FPS 2D', (x) => x.report.render2d?.avgFps ?? '–'],
  ['CPU-Score', (x) => x.report.cpu?.score ?? '–'],
  ['Threads', (x) => x.report.system?.hardwareConcurrency ?? '–'],
  ['Bildschirm', (x) => (x.report.system ? `${x.report.system.screen.width}×${x.report.system.screen.height} @${x.report.system.devicePixelRatio}` : '–')],
  ['OS', (x) => x.report.system?.os || '–'],
  ['Browser', (x) => x.report.system?.browser || '–'],
  ['WS', (x) => (x.report.network?.websocket?.ok ? `ok ${x.report.network.websocket.medianRttMs} ms` : 'FEHLER')],
  ['WS-Dauertest', (x) => (x.report.wsLong ? `${x.report.wsLong.disconnects} Abbrüche` : '–')],
];

function render() {
  const table = $('table');
  table.innerHTML = '';
  const head = document.createElement('tr');
  for (const [h] of COLUMNS) {
    const th = document.createElement('th');
    th.textContent = h;
    head.appendChild(th);
  }
  table.appendChild(head);
  for (const x of data) {
    const tr = document.createElement('tr');
    tr.style.cursor = 'pointer';
    for (const [, fn, cls] of COLUMNS) {
      const td = document.createElement('td');
      if (cls) td.className = cls;
      let v;
      try { v = fn(x); } catch { v = '?'; }
      td.textContent = String(v);
      tr.appendChild(td);
    }
    tr.addEventListener('click', () => {
      $('detail').textContent = JSON.stringify(x, null, 2);
      $('detail-hint').textContent = `Bericht ${x.id}`;
    });
    table.appendChild(tr);
  }
  $('count').textContent = `${data.length} Testläufe`;
}

async function load() {
  const r = await fetch('/api/results' + (token ? '?token=' + encodeURIComponent(token) : ''), { cache: 'no-store' });
  if (!r.ok) {
    $('count').textContent = 'Laden fehlgeschlagen: ' + r.status;
    return;
  }
  const all = await r.json();
  // Keep only the newest submission per report id (the long WS test resubmits).
  const seen = new Set();
  data = [];
  for (const x of all) {
    const id = x.report?.id || x.id;
    if (seen.has(id)) continue;
    seen.add(id);
    data.push(x);
  }
  render();
}

$('reload').addEventListener('click', load);
$('download-all').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `diagnose-ergebnisse-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
});
load();
