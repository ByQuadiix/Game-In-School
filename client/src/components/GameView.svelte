<script lang="ts">
  import type { MeResponse } from '@ki-firma/shared';
  import { onDestroy, onMount } from 'svelte';
  import { GameConnection } from '../net/connection.svelte.ts';
  import type { IsoScene, SceneStats } from '../render/iso-scene.ts';
  import SceneView from './SceneView.svelte';

  let {
    me,
    onlogout,
    onkicked,
  }: { me: MeResponse; onlogout: () => void; onkicked: (code: number) => void } = $props();

  const debug = new URLSearchParams(location.search).has('debug');
  let scene = $state<IsoScene | null>(null);
  let noWebGL = $state(false);
  let stats = $state<SceneStats | null>(null);
  let canZoomIn = $state(false);
  let canZoomOut = $state(false);

  const conn = new GameConnection({ onFinalClose: (code) => onkicked(code) });
  onMount(() => conn.start());
  onDestroy(() => conn.stop());

  function syncZoom() {
    canZoomIn = scene?.canZoom(1) ?? false;
    canZoomOut = scene?.canZoom(-1) ?? false;
  }
  function ready(s: IsoScene | null) {
    scene = s;
    noWebGL = s === null;
    syncZoom();
  }
  function zoom(dir: 1 | -1) {
    scene?.zoom(dir);
    syncZoom();
  }
  function resetView() {
    scene?.resetView();
    syncZoom();
  }

  function onkey(e: KeyboardEvent) {
    const el = e.target as HTMLElement;
    if (el.closest('input, textarea, select') || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === 'q') scene?.rotate(-1);
    else if (k === 'e') scene?.rotate(1);
    else if (k === '+' || k === '=') zoom(1);
    else if (k === '-') zoom(-1);
    else if (k === '0') resetView();
  }

  const statusText = $derived(
    conn.status === 'online'
      ? `Verbunden${conn.latencyMs !== null ? ` (${conn.latencyMs} ms)` : ''}`
      : conn.status === 'reconnecting'
        ? 'Verbindung wird wiederhergestellt'
        : conn.status === 'connecting'
          ? 'Verbinde'
          : 'Getrennt',
  );
</script>

<svelte:window onkeydown={onkey} />

<div class="game">
  <header class="bar">
    <div class="who">
      <strong>{me.displayName}</strong>
      <span class="garage">Garage</span>
    </div>
    <div class="status" data-state={conn.status} role="status" aria-live="polite">
      <span class="dot" aria-hidden="true"></span>{statusText}
    </div>
    <button class="btn small" onclick={onlogout}>Abmelden</button>
  </header>

  <main class="stage">
    <SceneView
      interactive
      onready={ready}
      onviewchange={syncZoom}
      onstats={debug ? (s) => (stats = s) : undefined}
    />

    {#if noWebGL}
      <div class="panel message">
        <h2>3D-Ansicht nicht verfügbar</h2>
        <p>
          Dieser Browser bietet kein WebGL2. Das Spiel wird später auch ohne 3D-Ansicht spielbar
          sein. Prüfe bis dahin, ob in Chrome die Hardwarebeschleunigung eingeschaltet ist.
        </p>
      </div>
    {/if}

    {#if conn.status === 'reconnecting'}
      <div class="panel banner" role="alert">
        Verbindung zum Server unterbrochen. Neuer Versuch läuft, dein Spielstand liegt sicher auf
        dem Server.
      </div>
    {/if}

    {#if scene}
      <div class="controls panel" role="toolbar" aria-label="Kamera">
        <button
          class="icon-btn"
          title="Nach links drehen (Q)"
          aria-label="Nach links drehen"
          onclick={() => scene?.rotate(-1)}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M3 12a9 9 0 1 0 3-6.7" /><path d="M3 4v5h5" />
          </svg>
        </button>
        <button
          class="icon-btn"
          title="Nach rechts drehen (E)"
          aria-label="Nach rechts drehen"
          onclick={() => scene?.rotate(1)}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M21 12a9 9 0 1 1-3-6.7" /><path d="M21 4v5h-5" />
          </svg>
        </button>
        <span class="sep" aria-hidden="true"></span>
        <button
          class="icon-btn"
          title="Hineinzoomen (+)"
          aria-label="Hineinzoomen"
          disabled={!canZoomIn}
          onclick={() => zoom(1)}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
          >
            <path d="M12 5v14M5 12h14" />
          </svg>
        </button>
        <button
          class="icon-btn"
          title="Herauszoomen (-)"
          aria-label="Herauszoomen"
          disabled={!canZoomOut}
          onclick={() => zoom(-1)}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
          >
            <path d="M5 12h14" />
          </svg>
        </button>
        <button
          class="icon-btn"
          title="Ansicht zurücksetzen (0)"
          aria-label="Ansicht zurücksetzen"
          onclick={resetView}
        >
          <svg
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            stroke-width="2"
            stroke-linecap="round"
            stroke-linejoin="round"
          >
            <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
          </svg>
        </button>
      </div>
    {/if}

    {#if debug && stats}
      <pre class="debug">Draw-Calls {stats.drawCalls}
Dreiecke  {stats.triangles}
Frame     {stats.frameMs.toFixed(2)} ms
Pixelratio {scene?.renderer.getPixelRatio().toFixed(2)}</pre>
    {/if}
  </main>
</div>

<style>
  .game {
    display: grid;
    grid-template-rows: auto 1fr;
    height: 100%;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: var(--s4);
    padding: var(--s2) var(--s4);
    background: var(--panel);
    border-bottom: 1px solid var(--panel-edge);
  }
  .who {
    display: flex;
    align-items: baseline;
    gap: var(--s3);
    margin-right: auto;
  }
  .garage {
    color: var(--ink-soft);
  }
  .status {
    display: flex;
    align-items: center;
    gap: var(--s2);
    font-size: var(--fs-small);
    color: var(--ink-soft);
  }
  .dot {
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--warn);
  }
  .status[data-state='online'] .dot {
    background: var(--ok);
  }
  .status[data-state='closed'] .dot {
    background: var(--bad);
  }
  .stage {
    position: relative;
    overflow: hidden;
  }
  .controls {
    position: absolute;
    right: var(--s4);
    bottom: var(--s4);
    display: flex;
    align-items: center;
    gap: var(--s2);
    padding: var(--s2);
  }
  .controls .icon-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  .sep {
    width: 1px;
    height: 24px;
    background: var(--panel-edge);
  }
  .banner {
    position: absolute;
    top: var(--s4);
    left: 50%;
    transform: translateX(-50%);
    max-width: min(560px, calc(100% - 32px));
    padding: var(--s3) var(--s4);
    border-left: 3px solid var(--warn);
  }
  .message {
    position: absolute;
    inset: 0;
    margin: auto;
    width: min(440px, calc(100% - 32px));
    height: fit-content;
    padding: var(--s5);
    display: grid;
    gap: var(--s3);
  }
  .debug {
    position: absolute;
    left: var(--s4);
    bottom: var(--s4);
    margin: 0;
    padding: var(--s2) var(--s3);
    background: rgb(34 38 46 / 0.8);
    color: #fff;
    border-radius: var(--radius-control);
    font-size: 12px;
  }
</style>
