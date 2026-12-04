// M0 diagnostic client. Runs a fixed sequence of tests and builds a report.
// Every test is isolated: a failure is recorded and the next test still runs.

const REPORT_VERSION = 1;
// Offline mode: the page was opened as a local file (standalone build), so there
// is no server for network tests or for storing results.
const OFFLINE = location.protocol === 'file:' || Boolean(globalThis.__DIAG_THREE__);
const loadThree = () =>
  globalThis.__DIAG_THREE__ ? Promise.resolve(globalThis.__DIAG_THREE__) : import('/vendor/three.module.js');
const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round = (v, d = 1) => (v == null || Number.isNaN(v) ? null : Math.round(v * 10 ** d) / 10 ** d);
const median = (a) => {
  if (!a.length) return null;
  const s = [...a].sort((x, y) => x - y);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

const report = {
  version: REPORT_VERSION,
  id: (crypto.randomUUID ? crypto.randomUUID() : String(Math.random()).slice(2)),
  label: '',
  startedAt: null,
  durationMs: null,
  system: null,
  gpu: null,
  cpu: null,
  render3d: null,
  render2d: null,
  network: null,
  wsLong: null,
  visibilityLost: false,
  verdict: null,
  errors: [],
};

// ---------------------------------------------------------------------------
// Step UI
// ---------------------------------------------------------------------------
const STEPS = [
  ['system', 'System & Browser erfassen'],
  ['gpu', 'Grafik-Schnittstellen prüfen (WebGL, WebGPU)'],
  ['cpu', 'Prozessor-Benchmark'],
  ['render3d', '3D-Benchmark (4 Szenen à 5 s)'],
  ['render2d', '2D-Fallback-Benchmark'],
  ['network', 'Netzwerk & WebSocket'],
].filter(([key]) => !(OFFLINE && key === 'network'));

function setupSteps() {
  const ol = $('steps');
  ol.innerHTML = '';
  for (const [key, label] of STEPS) {
    const li = document.createElement('li');
    li.id = 'step-' + key;
    li.textContent = label;
    const st = document.createElement('span');
    st.className = 'state';
    st.textContent = 'wartet';
    li.appendChild(st);
    ol.appendChild(li);
  }
}

function stepState(key, cls, text) {
  const li = $('step-' + key);
  if (!li) return;
  li.className = cls;
  li.querySelector('.state').textContent = text;
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden && report.startedAt && !report.durationMs) report.visibilityLost = true;
});

// ---------------------------------------------------------------------------
// 1. System
// ---------------------------------------------------------------------------
function guessOs(uaHigh, ua) {
  if (uaHigh && uaHigh.platform === 'Windows' && uaHigh.platformVersion) {
    const major = parseInt(uaHigh.platformVersion.split('.')[0], 10);
    if (major >= 13) return 'Windows 11';
    if (major > 0) return 'Windows 10';
    return 'Windows 7/8/8.1';
  }
  if (uaHigh && uaHigh.platform) return `${uaHigh.platform} ${uaHigh.platformVersion || ''}`.trim();
  if (/CrOS/.test(ua)) return 'ChromeOS';
  if (/Windows NT 10/.test(ua)) return 'Windows 10/11';
  if (/Mac OS X/.test(ua)) return 'macOS';
  if (/Linux/.test(ua)) return 'Linux';
  return 'unbekannt';
}

async function collectSystem() {
  const n = navigator;
  const s = {
    userAgent: n.userAgent,
    platform: n.platform,
    language: n.language,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    hardwareConcurrency: n.hardwareConcurrency ?? null,
    deviceMemoryGB: n.deviceMemory ?? null,
    screen: {
      width: screen.width,
      height: screen.height,
      availWidth: screen.availWidth,
      availHeight: screen.availHeight,
      colorDepth: screen.colorDepth,
    },
    viewport: { width: innerWidth, height: innerHeight },
    devicePixelRatio: devicePixelRatio,
    maxTouchPoints: n.maxTouchPoints ?? 0,
    cookiesEnabled: n.cookieEnabled,
    secureContext: isSecureContext,
    webAssembly: typeof WebAssembly === 'object',
    connection: n.connection
      ? {
          effectiveType: n.connection.effectiveType ?? null,
          downlinkMbps: n.connection.downlink ?? null,
          rttMs: n.connection.rtt ?? null,
          saveData: n.connection.saveData ?? null,
        }
      : null,
  };
  try {
    localStorage.setItem('__diag', '1');
    localStorage.removeItem('__diag');
    s.localStorage = true;
  } catch {
    s.localStorage = false;
  }
  if (n.userAgentData) {
    s.uaBrands = n.userAgentData.brands?.map((b) => `${b.brand} ${b.version}`) ?? null;
    try {
      s.uaHigh = await n.userAgentData.getHighEntropyValues([
        'architecture', 'bitness', 'model', 'platform', 'platformVersion', 'fullVersionList',
      ]);
    } catch {
      s.uaHigh = null;
    }
  }
  const chrome = (s.uaHigh?.fullVersionList || []).find((b) => /Google Chrome|Chromium|Microsoft Edge/.test(b.brand));
  s.browser = chrome ? `${chrome.brand} ${chrome.version}` : (n.userAgent.match(/(Chrome|Firefox|Edg)\/[\d.]+/)?.[0] ?? 'unbekannt');
  s.os = guessOs(s.uaHigh, n.userAgent);
  try {
    if (n.storage?.estimate) {
      const e = await n.storage.estimate();
      s.storageQuotaMB = Math.round((e.quota || 0) / 1e6);
    }
  } catch { /* ignore */ }
  if (performance.memory) s.jsHeapLimitMB = Math.round(performance.memory.jsHeapSizeLimit / 1048576);
  return s;
}

// ---------------------------------------------------------------------------
// 2. GPU / graphics APIs
// ---------------------------------------------------------------------------
const SOFTWARE_RE = /swiftshader|llvmpipe|softpipe|software|basic render|microsoft basic/i;

function loseContext(gl) {
  try { gl?.getExtension('WEBGL_lose_context')?.loseContext(); } catch { /* ignore */ }
}

function probeWebGL(type) {
  const res = { available: false };
  let gl = null;
  try {
    gl = document.createElement('canvas').getContext(type, { failIfMajorPerformanceCaveat: false });
  } catch (e) {
    res.error = String(e);
  }
  if (!gl) return res;
  res.available = true;
  res.vendor = gl.getParameter(gl.VENDOR);
  res.renderer = gl.getParameter(gl.RENDERER);
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  if (dbg) {
    res.unmaskedVendor = gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL);
    res.unmaskedRenderer = gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL);
  }
  res.version = gl.getParameter(gl.VERSION);
  res.maxTextureSize = gl.getParameter(gl.MAX_TEXTURE_SIZE);
  res.maxRenderbufferSize = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
  res.maxViewportDims = Array.from(gl.getParameter(gl.MAX_VIEWPORT_DIMS) || []);
  if (type === 'webgl2') res.maxSamples = gl.getParameter(gl.MAX_SAMPLES);
  res.extensionCount = (gl.getSupportedExtensions() || []).length;
  res.instancedArrays = type === 'webgl2' || Boolean(gl.getExtension('ANGLE_instanced_arrays'));
  loseContext(gl);

  // Would Chrome refuse this context if it had to be fast? => software/blocklisted GPU.
  let fast = null;
  try {
    fast = document.createElement('canvas').getContext(type, { failIfMajorPerformanceCaveat: true });
  } catch { /* ignore */ }
  res.majorPerformanceCaveat = !fast;
  loseContext(fast);
  res.software = SOFTWARE_RE.test(res.unmaskedRenderer || res.renderer || '') || res.majorPerformanceCaveat;
  return res;
}

async function probeWebGPU() {
  if (!navigator.gpu) return { available: false, reason: 'navigator.gpu fehlt' };
  try {
    const adapter = await Promise.race([navigator.gpu.requestAdapter(), sleep(3000).then(() => 'timeout')]);
    if (adapter === 'timeout') return { available: false, reason: 'timeout' };
    if (!adapter) return { available: false, reason: 'kein Adapter' };
    const info = adapter.info || {};
    return {
      available: true,
      vendor: info.vendor || null,
      architecture: info.architecture || null,
      device: info.device || null,
      description: info.description || null,
      fallbackAdapter: adapter.isFallbackAdapter ?? null,
    };
  } catch (e) {
    return { available: false, reason: String(e) };
  }
}

async function collectGpu() {
  return {
    webgl2: probeWebGL('webgl2'),
    webgl1: probeWebGL('webgl'),
    webgpu: await probeWebGPU(),
  };
}

// ---------------------------------------------------------------------------
// 3. CPU benchmark (single thread, like the game's main thread)
// ---------------------------------------------------------------------------
function cpuMath() {
  let acc = 0;
  for (let i = 1; i < 3_000_000; i++) acc += Math.sqrt(i) * Math.sin(i) / (1 + Math.log(i));
  return acc;
}
function cpuObjects() {
  const arr = [];
  for (let i = 0; i < 150_000; i++) arr.push({ id: i, v: (i * 7919) % 10007, tag: 'x' + (i % 97) });
  arr.sort((a, b) => a.v - b.v);
  const m = new Map();
  for (const o of arr) m.set(o.tag, (m.get(o.tag) || 0) + o.v);
  return m.size;
}
function cpuSim() {
  // Shape of the future market model: attractiveness^weights -> shares.
  const companies = 8, segments = 6, ticks = 3000;
  const q = new Float64Array(companies).map((_, i) => 30 + i * 7);
  const p = new Float64Array(companies).map((_, i) => 1 + i * 0.3);
  let total = 0;
  for (let t = 0; t < ticks; t++) {
    for (let s = 0; s < segments; s++) {
      let sum = 0;
      const a = new Float64Array(companies);
      for (let c = 0; c < companies; c++) {
        a[c] = Math.pow(q[c], 1.2 + s * 0.1) * Math.pow(p[c], -(1.5 - s * 0.1));
        sum += a[c];
      }
      for (let c = 0; c < companies; c++) total += a[c] / sum;
    }
    q[t % companies] += 0.001;
  }
  return total;
}

async function collectCpu() {
  const tests = { mathMs: cpuMath, objectsMs: cpuObjects, simMs: cpuSim };
  const out = {};
  for (const [k, fn] of Object.entries(tests)) {
    let best = Infinity;
    for (let i = 0; i < 3; i++) {
      const t0 = performance.now();
      fn();
      best = Math.min(best, performance.now() - t0);
      await sleep(20);
    }
    out[k] = round(best, 1);
  }
  out.totalMs = round(out.mathMs + out.objectsMs + out.simMs, 1);
  // Score: 100 = reference machine (Ryzen 7/9 desktop class, ~150 ms total). Higher is faster.
  out.score = Math.round((150 / out.totalMs) * 100);
  return out;
}

// ---------------------------------------------------------------------------
// 4. 3D benchmark (Three.js, orthographic iso camera, low-poly racks)
// ---------------------------------------------------------------------------
const STAGES_3D = [
  { key: 'typical', label: 'Spieltypisch: 200 Racks, instanziert', racks: 200, instanced: true, pixelRatio: 1 },
  { key: 'large', label: 'Großes RZ: 2000 Racks, instanziert', racks: 2000, instanced: true, pixelRatio: 1 },
  { key: 'drawcalls', label: 'Viele Draw-Calls: 400 Racks einzeln', racks: 400, instanced: false, pixelRatio: 1 },
  { key: 'hidpi', label: 'Hohe Auflösung: 200 Racks, Pixel-Ratio 2', racks: 200, instanced: true, pixelRatio: 2 },
];
const STAGE_SECONDS = 5;

function frameStats(deltas, seconds) {
  const frames = deltas.length;
  const sorted = [...deltas].sort((a, b) => b - a);
  const worst1pct = sorted.slice(0, Math.max(1, Math.floor(frames * 0.01)));
  const p1Delta = worst1pct.reduce((a, b) => a + b, 0) / worst1pct.length;
  return {
    frames,
    avgFps: round(frames / seconds, 1),
    low1pctFps: round(1000 / p1Delta, 1),
    medianFrameMs: round(median(deltas), 2),
    maxFrameMs: round(sorted[0] ?? 0, 1),
  };
}

async function collect3d(onStage) {
  let THREE;
  try {
    THREE = await loadThree();
  } catch (e) {
    return { ok: false, error: 'Three.js konnte nicht geladen werden: ' + e };
  }

  const host = $('stage');
  host.innerHTML = '';
  const cssW = Math.min(host.clientWidth || 960, 1280);
  const cssH = Math.round((cssW * 9) / 16);
  const canvas = document.createElement('canvas');
  canvas.style.width = cssW + 'px';
  canvas.style.height = cssH + 'px';
  host.appendChild(canvas);

  let renderer;
  const t0 = performance.now();
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: false, powerPreference: 'high-performance' });
  } catch (e) {
    host.innerHTML = '';
    return { ok: false, error: 'WebGL-Renderer konnte nicht erstellt werden: ' + e };
  }
  const initMs = performance.now() - t0;
  let contextLost = false;
  canvas.addEventListener('webglcontextlost', () => { contextLost = true; });

  renderer.setClearColor(0xdfe4ea);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.6));
  const sun = new THREE.DirectionalLight(0xffffff, 1.4);
  sun.position.set(5, 10, 3);
  scene.add(sun);

  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 1000);
  const rackGeo = new THREE.BoxGeometry(0.6, 2, 1);
  rackGeo.translate(0, 1, 0);
  const ledGeo = new THREE.BoxGeometry(0.5, 0.05, 0.02);
  const rackMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const ledMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const LEDS_PER_RACK = 4;

  const results = [];
  for (const stage of STAGES_3D) {
    onStage?.(stage.label);
    // Build the stage scene.
    const group = new THREE.Group();
    scene.add(group);
    const cols = Math.ceil(Math.sqrt(stage.racks * 2));
    const positions = [];
    for (let i = 0; i < stage.racks; i++) {
      const row = Math.floor(i / cols);
      const col = i % cols;
      // Rows of racks with an aisle every second row, like a data centre.
      positions.push([col * 0.7 - (cols * 0.7) / 2, row * 1.8 - (stage.racks / cols) * 0.9]);
    }
    const span = Math.max(cols * 0.7, (stage.racks / cols) * 1.8) + 4;

    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(span, span),
      new THREE.MeshLambertMaterial({ color: 0xb9c2cc }),
    );
    floor.rotation.x = -Math.PI / 2;
    group.add(floor);

    const m = new THREE.Matrix4();
    const col = new THREE.Color();
    let leds = null;
    if (stage.instanced) {
      const racks = new THREE.InstancedMesh(rackGeo, rackMat, stage.racks);
      leds = new THREE.InstancedMesh(ledGeo, ledMat, stage.racks * LEDS_PER_RACK);
      positions.forEach(([x, z], i) => {
        m.makeTranslation(x, 0, z);
        racks.setMatrixAt(i, m);
        racks.setColorAt(i, col.setHSL(0.6, 0.1, 0.25 + (i % 3) * 0.05));
        for (let l = 0; l < LEDS_PER_RACK; l++) {
          m.makeTranslation(x, 0.4 + l * 0.4, z + 0.51);
          leds.setMatrixAt(i * LEDS_PER_RACK + l, m);
          leds.setColorAt(i * LEDS_PER_RACK + l, col.set(0x33dd66));
        }
      });
      group.add(racks, leds);
    } else {
      // Worst case: no instancing, every rack and LED strip is its own draw call.
      positions.forEach(([x, z], i) => {
        const r = new THREE.Mesh(rackGeo, new THREE.MeshLambertMaterial({ color: col.setHSL(0.6, 0.1, 0.25 + (i % 3) * 0.05) }));
        r.position.set(x, 0, z);
        const l = new THREE.Mesh(ledGeo, new THREE.MeshBasicMaterial({ color: 0x33dd66 }));
        l.position.set(x, 1.2, z + 0.51);
        group.add(r, l);
      });
    }

    renderer.setPixelRatio(stage.pixelRatio);
    renderer.setSize(cssW, cssH, false);
    const aspect = cssW / cssH;
    const viewH = span * 0.45;
    camera.left = -viewH * aspect;
    camera.right = viewH * aspect;
    camera.top = viewH;
    camera.bottom = -viewH;
    camera.updateProjectionMatrix();

    // First frame includes shader compilation.
    const c0 = performance.now();
    camera.position.set(30, 30, 30);
    camera.lookAt(0, 0, 0);
    renderer.render(scene, camera);
    const firstFrameMs = performance.now() - c0;

    const deltas = [];
    await new Promise((resolve) => {
      const start = performance.now();
      let last = start;
      let frame = 0;
      const loop = (now) => {
        const dt = now - last;
        last = now;
        if (frame > 0) deltas.push(dt);
        frame++;
        // Rotate the iso camera slowly so every frame really renders.
        const t = (now - start) / 1000;
        const a = Math.PI / 4 + t * 0.3;
        camera.position.set(Math.cos(a) * 42, 30, Math.sin(a) * 42);
        camera.lookAt(0, 0, 0);
        // Blink some LEDs (simulates status updates from the server).
        if (leds && frame % 6 === 0) {
          for (let k = 0; k < 64; k++) {
            const idx = (frame * 31 + k * 97) % leds.count;
            leds.setColorAt(idx, col.set(Math.random() < 0.1 ? 0xff4433 : 0x33dd66));
          }
          leds.instanceColor.needsUpdate = true;
        }
        renderer.render(scene, camera);
        if (now - start < STAGE_SECONDS * 1000 && !contextLost) requestAnimationFrame(loop);
        else resolve();
      };
      requestAnimationFrame(loop);
    });

    results.push({
      key: stage.key,
      label: stage.label,
      racks: stage.racks,
      instanced: stage.instanced,
      pixelRatio: stage.pixelRatio,
      canvasPx: [canvas.width, canvas.height],
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      firstFrameMs: round(firstFrameMs, 1),
      ...frameStats(deltas, STAGE_SECONDS),
    });

    // Tear down stage.
    scene.remove(group);
    group.traverse((o) => {
      if (o.isInstancedMesh) o.dispose();
      if (o.material && o.material !== rackMat && o.material !== ledMat) o.material.dispose();
    });
    floor.geometry.dispose();
    if (contextLost) break;
    await sleep(300);
  }

  rackGeo.dispose();
  ledGeo.dispose();
  rackMat.dispose();
  ledMat.dispose();
  renderer.dispose();
  renderer.forceContextLoss?.();
  host.innerHTML = '';
  return { ok: !contextLost, contextLost, threeRevision: THREE.REVISION, initMs: round(initMs, 1), stages: results };
}

// ---------------------------------------------------------------------------
// 5. Canvas 2D fallback benchmark
// ---------------------------------------------------------------------------
async function collect2d() {
  const host = $('stage');
  host.innerHTML = '';
  const cssW = Math.min(host.clientWidth || 960, 1280);
  const cssH = Math.round((cssW * 9) / 16);
  const canvas = document.createElement('canvas');
  canvas.width = cssW;
  canvas.height = cssH;
  canvas.style.width = cssW + 'px';
  host.appendChild(canvas);
  const ctx = canvas.getContext('2d');
  if (!ctx) return { ok: false, error: 'kein 2D-Kontext' };

  const N = 1000;
  const seconds = 4;
  const deltas = [];
  await new Promise((resolve) => {
    const start = performance.now();
    let last = start;
    let frame = 0;
    const loop = (now) => {
      if (frame > 0) deltas.push(now - last);
      last = now;
      frame++;
      ctx.fillStyle = '#dfe4ea';
      ctx.fillRect(0, 0, cssW, cssH);
      const off = ((now - start) / 40) % 20;
      for (let i = 0; i < N; i++) {
        const gx = i % 40, gy = Math.floor(i / 40);
        const x = (gx - gy) * 14 + cssW / 2 + off;
        const y = (gx + gy) * 7 + 20;
        // Isometric box: top, left, right faces.
        ctx.fillStyle = '#5a6675';
        ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 12, y + 6); ctx.lineTo(x, y + 12); ctx.lineTo(x - 12, y + 6); ctx.fill();
        ctx.fillStyle = '#3c4550';
        ctx.beginPath(); ctx.moveTo(x - 12, y + 6); ctx.lineTo(x, y + 12); ctx.lineTo(x, y + 36); ctx.lineTo(x - 12, y + 30); ctx.fill();
        ctx.fillStyle = '#2b323b';
        ctx.beginPath(); ctx.moveTo(x + 12, y + 6); ctx.lineTo(x, y + 12); ctx.lineTo(x, y + 36); ctx.lineTo(x + 12, y + 30); ctx.fill();
      }
      if (now - start < seconds * 1000) requestAnimationFrame(loop);
      else resolve();
    };
    requestAnimationFrame(loop);
  });
  host.innerHTML = '';
  return { ok: true, boxes: N, ...frameStats(deltas, seconds) };
}

// ---------------------------------------------------------------------------
// 6. Network
// ---------------------------------------------------------------------------
function wsUrl() {
  return (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
}

async function httpPing(n = 10) {
  const times = [];
  for (let i = 0; i < n; i++) {
    const t0 = performance.now();
    const r = await fetch('/api/ping', { cache: 'no-store' });
    await r.json();
    times.push(performance.now() - t0);
  }
  return { samples: n, medianMs: round(median(times), 1), minMs: round(Math.min(...times), 1), maxMs: round(Math.max(...times), 1) };
}

async function download(bytes) {
  const t0 = performance.now();
  const r = await fetch('/api/blob?size=' + bytes + '&r=' + Math.random(), { cache: 'no-store' });
  const buf = await r.arrayBuffer();
  const s = (performance.now() - t0) / 1000;
  return { bytes: buf.byteLength, seconds: round(s, 2), mbit: round((buf.byteLength * 8) / s / 1e6, 1) };
}

function wsEchoTest(count = 20) {
  return new Promise((resolve) => {
    const out = { ok: false, url: wsUrl() };
    const t0 = performance.now();
    let ws;
    const done = (extra) => {
      clearTimeout(timer);
      try { ws?.close(1000); } catch { /* ignore */ }
      resolve({ ...out, ...extra });
    };
    const timer = setTimeout(() => done({ error: 'Timeout (10 s)' }), 10_000);
    try {
      ws = new WebSocket(wsUrl());
    } catch (e) {
      return done({ error: String(e) });
    }
    const rtts = [];
    let sentAt = 0;
    let seq = 0;
    const sendNext = () => {
      sentAt = performance.now();
      ws.send(JSON.stringify({ type: 'echo', seq, pad: 'x'.repeat(200) }));
    };
    ws.onopen = () => { out.connectMs = round(performance.now() - t0, 1); };
    ws.onerror = () => { out.error = 'WebSocket-Fehler'; };
    ws.onclose = (e) => { if (!out.ok) done({ error: out.error || 'geschlossen', closeCode: e.code }); };
    ws.onmessage = (ev) => {
      let msg;
      try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.type === 'hello') return sendNext();
      if (msg.type === 'echo' && msg.seq === seq) {
        rtts.push(performance.now() - sentAt);
        seq++;
        if (seq < count) return sendNext();
        out.ok = true;
        done({ samples: count, medianRttMs: round(median(rtts), 1), maxRttMs: round(Math.max(...rtts), 1) });
      }
    };
  });
}

async function collectNetwork() {
  const out = {};
  try { out.httpPing = await httpPing(); } catch (e) { out.httpPing = { error: String(e) }; }
  try {
    await download(256_000); // warm-up
    out.download = await download(4_000_000);
  } catch (e) {
    out.download = { error: String(e) };
  }
  try { out.proxy = await (await fetch('/api/whoami', { cache: 'no-store' })).json(); } catch { out.proxy = null; }
  out.websocket = await wsEchoTest();
  return out;
}

// Long-running WebSocket test: does the school network/proxy kill idle connections?
async function wsLongTest(minutes, onUpdate) {
  const end = Date.now() + minutes * 60_000;
  const res = { minutes, startedAt: new Date().toISOString(), disconnects: 0, reconnects: 0, echoes: 0, failedEchoes: 0, maxRttMs: 0, closeCodes: [] };
  while (Date.now() < end) {
    await new Promise((resolve) => {
      let ws;
      try { ws = new WebSocket(wsUrl()); } catch { res.disconnects++; return setTimeout(resolve, 2000); }
      let interval;
      let pending = null;
      ws.onopen = () => {
        interval = setInterval(() => {
          if (Date.now() >= end) { clearInterval(interval); ws.close(1000); return; }
          if (pending) res.failedEchoes++;
          pending = performance.now();
          ws.send(JSON.stringify({ type: 'echo', t: pending }));
        }, 10_000);
      };
      ws.onmessage = (ev) => {
        try {
          const m = JSON.parse(ev.data);
          if (m.type === 'echo' && pending) {
            const rtt = performance.now() - pending;
            res.maxRttMs = Math.max(res.maxRttMs, round(rtt, 1));
            res.echoes++;
            pending = null;
            onUpdate?.(res, end);
          }
        } catch { /* ignore */ }
      };
      ws.onclose = (e) => {
        clearInterval(interval);
        if (Date.now() < end) {
          res.disconnects++;
          res.reconnects++;
          res.closeCodes.push(e.code);
          onUpdate?.(res, end);
          setTimeout(resolve, 1000);
        } else resolve();
      };
    });
  }
  res.finishedAt = new Date().toISOString();
  res.ok = res.disconnects === 0 && res.failedEchoes === 0;
  return res;
}

// ---------------------------------------------------------------------------
// Verdict & report
// ---------------------------------------------------------------------------
function makeVerdict(r) {
  const notes = [];
  const gl2 = r.gpu?.webgl2;
  const st = Object.fromEntries((r.render3d?.stages || []).map((s) => [s.key, s]));
  const typical = st.typical?.avgFps ?? 0;
  const large = st.large?.avgFps ?? 0;
  const fps2d = r.render2d?.avgFps ?? 0;
  let level, cls, title;

  if (!gl2?.available || !r.render3d?.ok) {
    if (fps2d >= 30) { level = '2d'; cls = 'warn'; title = 'Kein 3D möglich: 2D-Ansicht nötig'; }
    else { level = 'ui'; cls = 'bad'; title = 'Nur die Bedienoberfläche ohne Spielansicht ist sinnvoll'; }
  } else if (typical >= 50 && large >= 30) {
    level = 'high'; cls = 'ok'; title = '3D läuft gut: Qualität „Hoch“';
  } else if (typical >= 30) {
    level = 'medium'; cls = 'ok'; title = '3D läuft: Qualität „Mittel“';
  } else if (typical >= 20) {
    level = 'low'; cls = 'warn'; title = '3D knapp spielbar: Qualität „Niedrig“';
  } else {
    level = fps2d >= 30 ? '2d' : 'ui'; cls = 'bad'; title = '3D zu langsam: 2D-Ansicht empfohlen';
  }

  if (gl2?.software && level !== 'ui') {
    cls = 'warn';
    title += ' (aber nur Software-Rendering)';
  }
  if (gl2?.software) notes.push('Grafik läuft per Software (keine echte GPU-Beschleunigung). Chrome hat die GPU evtl. gesperrt.');
  if (st.drawcalls && st.drawcalls.avgFps < typical * 0.6) notes.push('Viele einzelne Objekte bremsen stark: Instancing im Spiel ist Pflicht.');
  if (st.hidpi && st.hidpi.avgFps < typical * 0.7) notes.push('Hohe Auflösung kostet viel: Pixel-Ratio im Spiel begrenzen.');
  if ((r.cpu?.score ?? 100) < 35) notes.push('Langsamer Prozessor: Bedienoberfläche schlank halten.');
  if (!OFFLINE && !r.network?.websocket?.ok) notes.push('WebSocket-Verbindung fehlgeschlagen: Fallback über HTTP nötig.');
  if ((r.network?.httpPing?.medianMs ?? 0) > 150) notes.push('Hohe Latenz zum Server.');
  if (r.visibilityLost) notes.push('Das Fenster war während des Tests im Hintergrund. Messwerte sind unzuverlässig, bitte wiederholen.');
  if (r.system && r.system.screen.width < 1366) notes.push('Bildschirm schmaler als 1366 px.');
  return { level, cls, title, notes };
}

function fmt(v, unit = '') {
  return v == null ? '–' : `${v}${unit}`;
}

function summaryRows(r) {
  const s = r.system || {};
  const g = r.gpu || {};
  const st = Object.fromEntries((r.render3d?.stages || []).map((x) => [x.key, x]));
  const n = r.network || {};
  const gpuName = g.webgl2?.unmaskedRenderer || g.webgl1?.unmaskedRenderer || g.webgl2?.renderer || '–';
  const stageTxt = (x) => (x ? `${x.avgFps} FPS (1 % low ${x.low1pctFps}, ${x.drawCalls} Draw-Calls)` : '–');
  const NET_KEYS = ['HTTP-Ping (Median)', 'Download', 'WebSocket', 'Proxy-Header (X-Forwarded-Proto)', 'WebSocket-Dauertest'];
  return [
    ['Ort / Label', r.label || '–'],
    ['Betriebssystem', s.os],
    ['Browser', s.browser],
    ['CPU-Threads / RAM (Browser-Angabe)', `${fmt(s.hardwareConcurrency)} / ${s.deviceMemoryGB ? '≥ ' + s.deviceMemoryGB + ' GB' : '–'}`],
    ['Architektur', s.uaHigh ? `${s.uaHigh.architecture || '?'} ${s.uaHigh.bitness || ''}-bit` : '–'],
    ['Bildschirm / Fenster / DPR', `${s.screen?.width}×${s.screen?.height} / ${s.viewport?.width}×${s.viewport?.height} / ${s.devicePixelRatio}`],
    ['GPU', gpuName],
    ['GPU-Hersteller', g.webgl2?.unmaskedVendor || g.webgl1?.unmaskedVendor || '–'],
    ['WebGL2 / WebGL1 / WebGPU', `${g.webgl2?.available ? 'ja' : 'nein'} / ${g.webgl1?.available ? 'ja' : 'nein'} / ${g.webgpu?.available ? 'ja' : 'nein'}`],
    ['Software-Rendering?', g.webgl2?.software ? 'JA' : 'nein'],
    ['Max. Texturgröße', fmt(g.webgl2?.maxTextureSize ?? g.webgl1?.maxTextureSize)],
    ['CPU-Score (100 = schneller Desktop)', r.cpu ? `${r.cpu.score} (${r.cpu.totalMs} ms)` : '–'],
    ['3D spieltypisch', stageTxt(st.typical)],
    ['3D großes RZ', stageTxt(st.large)],
    ['3D viele Draw-Calls', stageTxt(st.drawcalls)],
    ['3D Pixel-Ratio 2', stageTxt(st.hidpi)],
    ['2D-Fallback', r.render2d?.ok ? `${r.render2d.avgFps} FPS` : '–'],
    ['Modus', OFFLINE ? 'Offline-Datei (ohne Netzwerktest)' : 'Online (mit Server)'],
    ['HTTP-Ping (Median)', fmt(n.httpPing?.medianMs, ' ms')],
    ['Download', n.download?.mbit != null ? `${n.download.mbit} Mbit/s` : '–'],
    ['WebSocket', n.websocket?.ok ? `ok, RTT ${n.websocket.medianRttMs} ms, Aufbau ${n.websocket.connectMs} ms` : `FEHLER: ${n.websocket?.error || '?'}`],
    ['Proxy-Header (X-Forwarded-Proto)', n.proxy?.forwardedProto || '–'],
    ['WebSocket-Dauertest', r.wsLong ? `${r.wsLong.minutes} min, ${r.wsLong.disconnects} Abbrüche, ${r.wsLong.failedEchoes} verlorene Pings` : 'nicht ausgeführt'],
  ].filter(([k]) => !(OFFLINE && NET_KEYS.includes(k)));
}

function renderResult() {
  const v = report.verdict;
  const vEl = $('verdict');
  vEl.className = v.cls;
  vEl.innerHTML = '';
  const strong = document.createElement('strong');
  strong.textContent = v.title;
  vEl.appendChild(strong);
  if (v.notes.length) {
    const ul = document.createElement('ul');
    for (const n of v.notes) {
      const li = document.createElement('li');
      li.textContent = n;
      ul.appendChild(li);
    }
    vEl.appendChild(ul);
  }

  const table = document.createElement('table');
  for (const [k, val] of summaryRows(report)) {
    const tr = document.createElement('tr');
    const th = document.createElement('th');
    th.textContent = k;
    const td = document.createElement('td');
    td.textContent = val ?? '–';
    tr.append(th, td);
    table.appendChild(tr);
  }
  $('summary').innerHTML = '';
  $('summary').appendChild(table);
  $('report-text').value = reportText();
}

function reportText() {
  const lines = ['KI-Firma PC-Diagnose', `Datum: ${report.startedAt}`, `Ergebnis: ${report.verdict.title}`];
  for (const n of report.verdict.notes) lines.push(`  - ${n}`);
  lines.push('');
  for (const [k, v] of summaryRows(report)) lines.push(`${k}: ${v ?? '–'}`);
  if (report.errors.length) lines.push('', 'Fehler:', ...report.errors.map((e) => '  - ' + e));
  lines.push('', '--- JSON ---', JSON.stringify(report));
  return lines.join('\n');
}

async function submit() {
  if (OFFLINE) {
    $('submit-status').textContent = 'Offline-Version: Bitte „Bericht kopieren“ oder „JSON herunterladen“ nutzen und das Ergebnis weitergeben.';
    return;
  }
  if (!$('send').checked) {
    $('submit-status').textContent = 'Nicht an den Server gesendet.';
    return;
  }
  try {
    const r = await fetch('/api/results', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(report),
    });
    const j = await r.json();
    $('submit-status').textContent = r.ok ? `Ergebnis gespeichert (ID ${j.id}).` : `Speichern fehlgeschlagen: ${j.error || r.status}`;
  } catch (e) {
    $('submit-status').textContent = 'Speichern fehlgeschlagen: ' + e;
  }
}

async function copyReport() {
  const text = reportText();
  try {
    await navigator.clipboard.writeText(text);
    $('copy').textContent = 'Kopiert';
  } catch {
    const ta = $('report-text');
    ta.closest('details').open = true;
    ta.select();
    document.execCommand('copy');
    $('copy').textContent = 'Kopiert (markiert)';
  }
  setTimeout(() => { $('copy').textContent = 'Bericht kopieren'; }, 2000);
}

function downloadJson() {
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  const safe = (report.label || 'pc').replace(/[^\w-]+/g, '_').slice(0, 40);
  a.download = `diagnose-${safe}-${report.startedAt.slice(0, 10)}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

// ---------------------------------------------------------------------------
// Main flow
// ---------------------------------------------------------------------------
async function runStep(key, fn) {
  stepState(key, 'running', 'läuft …');
  try {
    report[key] = await fn((detail) => stepState(key, 'running', detail));
    stepState(key, 'done', 'fertig');
  } catch (e) {
    report.errors.push(`${key}: ${e && e.message ? e.message : e}`);
    stepState(key, 'failed', 'Fehler');
  }
  await sleep(150);
}

async function runAll() {
  $('start').disabled = true;
  $('label').disabled = true;
  report.label = $('label').value.trim().slice(0, 80);
  report.startedAt = new Date().toISOString();
  report.mode = OFFLINE ? 'offline' : 'online';
  const t0 = performance.now();
  setupSteps();
  $('progress-card').classList.remove('hidden');
  $('result-card').classList.add('hidden');

  await runStep('system', collectSystem);
  await runStep('gpu', collectGpu);
  await runStep('cpu', collectCpu);
  await runStep('render3d', (cb) => collect3d((label) => cb(label)));
  await runStep('render2d', collect2d);
  if (!OFFLINE) await runStep('network', collectNetwork);

  report.durationMs = Math.round(performance.now() - t0);
  report.verdict = makeVerdict(report);
  renderResult();
  $('result-card').classList.remove('hidden');
  $('result-card').scrollIntoView({ behavior: 'smooth' });
  await submit();
}

if (OFFLINE) {
  for (const id of ['send', 'longws']) {
    const el = $(id);
    (el.closest('label') || el).classList.add('hidden');
  }
  $('lead').textContent =
    'Prüft, wie gut dieser Computer das geplante 3D-Spiel darstellen kann. Dauer: ca. 1 Minute. ' +
    'Diese Offline-Version sendet nichts ins Internet: Das Ergebnis kopierst du am Ende selbst oder lädst es als Datei herunter.';
}

$('start').addEventListener('click', runAll);
$('copy').addEventListener('click', copyReport);
$('download').addEventListener('click', downloadJson);
$('longws').addEventListener('click', async () => {
  const btn = $('longws');
  btn.disabled = true;
  const status = $('longws-status');
  status.textContent = 'Dauertest läuft. Fenster offen lassen (darf im Hintergrund sein) …';
  report.wsLong = await wsLongTest(5, (r, end) => {
    const left = Math.max(0, Math.round((end - Date.now()) / 1000));
    status.textContent = `Dauertest läuft: noch ${left} s · ${r.echoes} Pings ok · ${r.disconnects} Abbrüche`;
  });
  status.textContent = report.wsLong.ok
    ? 'Dauertest bestanden: Verbindung blieb 5 min stabil.'
    : `Dauertest: ${report.wsLong.disconnects} Abbrüche, ${report.wsLong.failedEchoes} verlorene Pings.`;
  report.verdict = makeVerdict(report);
  renderResult();
  await submit();
  btn.disabled = false;
});
