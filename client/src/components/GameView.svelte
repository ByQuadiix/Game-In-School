<script lang="ts">
  import type { MeResponse } from '@ki-firma/shared';
  import { serverStats, siteSpec, wallPowerW, type Speed } from '@ki-firma/shared/sim';
  import type { Game } from '../lib/game.svelte.ts';
  import { eur, gameTime, logNames, logText, PHASE_NAME, VICTORY_NAME } from '../lib/texts.ts';
  import EventDialog from './EventDialog.svelte';
  import Onboarding from './Onboarding.svelte';
  import Research from './panels/Research.svelte';
  import Staff from './panels/Staff.svelte';
  import Contracts from './panels/Contracts.svelte';
  import WorldMap from './panels/WorldMap.svelte';
  import Sites from './panels/Sites.svelte';
  import type { GameConnection } from '../net/connection.svelte.ts';
  import type { IsoScene, Pick, SceneStats } from '../render/iso-scene.ts';
  import { settings } from '../lib/settings.svelte.ts';
  import Overview from './panels/Overview.svelte';
  import Log from './panels/Log.svelte';
  import Servers from './panels/Servers.svelte';
  import Service from './panels/Service.svelte';
  import Shop from './panels/Shop.svelte';
  import SceneView from './SceneView.svelte';

  let {
    me,
    game,
    conn,
    onlogout,
  }: { me: MeResponse; game: Game; conn: GameConnection; onlogout: () => void } = $props();

  const debug = new URLSearchParams(location.search).has('debug');
  let scene = $state<IsoScene | null>(null);
  let noWebGL = $state(false);
  let stats = $state<SceneStats | null>(null);
  let canZoomIn = $state(false);
  let canZoomOut = $state(false);

  type Tab =
    | 'sites'
    | 'map'
    | 'servers'
    | 'shop'
    | 'service'
    | 'contracts'
    | 'staff'
    | 'research'
    | 'overview'
    | 'log';
  // Two levels (decision M4): Betrieb (operations) and Firma (company).
  const GROUPS: { id: string; label: string; tabs: { id: Tab; label: string }[] }[] = [
    {
      id: 'ops',
      label: 'Betrieb',
      tabs: [
        { id: 'sites', label: 'Standort' },
        { id: 'map', label: 'Karte' },
        { id: 'servers', label: 'Server' },
        { id: 'shop', label: 'Einkauf' },
      ],
    },
    {
      id: 'company',
      label: 'Firma',
      tabs: [
        { id: 'service', label: 'Dienst' },
        { id: 'contracts', label: 'Verträge' },
        { id: 'staff', label: 'Personal' },
        { id: 'research', label: 'Forschung' },
        { id: 'overview', label: 'Übersicht' },
        { id: 'log', label: 'Ereignisse' },
      ],
    },
  ];
  let tab = $state<Tab>('servers');
  const group = $derived(GROUPS.find((g) => g.tabs.some((t) => t.id === tab)) ?? GROUPS[0]!);

  const view = $derived(game.view!);
  const company = $derived(view.company);
  // The site shown in 3D and in the servers tab (several sites since M4).
  let siteId = $state<string | null>(null);
  const site = $derived(company.sites.find((x) => x.id === siteId) ?? company.sites[0]!);
  const siteVariant = $derived(
    game.joined!.catalog.site(site.type).kind === 'colocation'
      ? 'colocation'
      : game.joined!.catalog.site(site.type).build
        ? 'hall'
        : 'garage',
  );
  // Power nearly used up in an own site and a bigger connection can be built: point the player
  // to the upgrade (playtest 2026-12-07: players did not find the garage upgrades).
  let powerHintClosed = $state(false);
  const powerHint = $derived.by(() => {
    if (powerHintClosed) return null;
    const cat = game.joined!.catalog;
    for (const st of company.sites) {
      const def = cat.site(st.type);
      if (def.kind !== 'own' || (st.readyAt ?? 0) > view.tick) continue;
      const spec = siteSpec(st, cat);
      // All installed servers at full load (also those switched off, e.g. after a blown fuse),
      // plus one more of the same size: does it still fit into the connection?
      const idle = cat.config.economy.server_rules.idle_power_ratio;
      const loads = st.racks
        .flatMap((r) => r.servers)
        .map((x) => serverStats(x, cat))
        .filter((x) => !x.problems.length)
        .map((x) => (wallPowerW(x, 1, idle) * spec.pue) / 1000);
      if (!loads.length) continue;
      const installed = loads.reduce((a, b) => a + b, 0);
      if (installed + Math.max(...loads) <= spec.powerKw) continue;
      const up = def.upgrades.find(
        (u) =>
          (u.set?.power_capacity_kw ?? 0) > spec.powerKw &&
          !st.upgrades.includes(u.id) &&
          !st.pendingUpgrades.some((p) => p.id === u.id) &&
          (!u.requires_upgrade || st.upgrades.includes(u.requires_upgrade)),
      );
      if (up) return { site: st, def, up, kw: spec.powerKw };
    }
    return null;
  });
  // A blown fuse anywhere (only own sites have fuses).
  const fuseSite = $derived(company.sites.find((x) => x.fuseBlown) ?? null);
  const fuseCost = $derived(
    fuseSite ? game.joined!.catalog.site(fuseSite.type).fuse_replacement_cost : 0,
  );
  let replacing = $state(false);
  async function replaceFuse() {
    if (!fuseSite) return;
    replacing = true;
    await game.act({ type: 'replaceFuse', siteId: fuseSite.id });
    replacing = false;
  }
  let fuseWasBlown = false;
  $effect(() => {
    const blown = site.fuseBlown;
    scene?.setFuseBlown(blown);
    if (blown && !fuseWasBlown) scene?.focusFuseBox();
    fuseWasBlown = blown;
  });
  const SPEEDS: { speed: Speed; label: string; key: string }[] = [
    { speed: 0, label: 'Pause', key: 'Leertaste' },
    { speed: 1, label: '1×', key: '1' },
    { speed: 2, label: '2×', key: '2' },
    { speed: 4, label: '4×', key: '3' },
  ];
  let lastRunning: Speed = 1;
  $effect(() => {
    if (game.speed > 0) lastRunning = game.speed;
  });

  // The 3D garage follows the game state.
  const siteDef = $derived(game.joined!.catalog.site(site.type));
  $effect(() => {
    scene?.updateGarage({
      racks: site.racks.map((r) => ({
        id: r.id,
        tile: r.tile,
        heightUnits: r.heightUnits,
        servers: r.servers.map((x) => ({
          he: game.joined!.catalog.componentOf(x.chassis.componentId, 'chassis')?.height_units ?? 2,
          status: x.status,
        })),
      })),
      upgrades: site.upgrades,
      load: company.lastHour.utilization,
    });
    scene?.setTemperature(
      site.temperatureC,
      siteDef.thermal.throttle_c,
      siteDef.thermal.critical_c,
    );
  });
  $effect(() => {
    scene?.setQuality(settings.quality);
  });
  $effect(() => {
    scene?.setAnimations(settings.animations);
  });
  let showSettings = $state(false);
  function onpick(_pick: Pick) {
    tab = 'servers';
  }

  // Short info when research or construction work finishes.
  let info = $state<string | null>(null);
  let lastLogKey = '';
  $effect(() => {
    const last = company.log.at(-1);
    const key = last ? `${last.tick}:${last.code}:${company.log.length}` : '';
    if (
      lastLogKey &&
      key !== lastLogKey &&
      last &&
      [
        'research_done',
        'upgrade_done',
        'milestone_garage_full',
        'phase_reached',
        'bailout',
        'loan_taken',
        'model_released',
        'own_model_ready',
        'contract_offer',
        'victory',
        'site_built',
        'contract_breach',
        'contract_done',
        'contract_failed',
        'build_done',
      ].includes(last.code)
    ) {
      info = logText(last.code, last.params, logNames(game.joined!.catalog));
    }
    lastLogKey = key;
  });
  $effect(() => {
    if (!info) return;
    const t = setTimeout(() => (info = null), 4500);
    return () => clearTimeout(t);
  });

  // Toast for action errors.
  $effect(() => {
    if (!game.error) return;
    const t = setTimeout(() => (game.error = null), 4500);
    return () => clearTimeout(t);
  });

  function syncZoom() {
    canZoomIn = scene?.canZoom(1) ?? false;
    canZoomOut = scene?.canZoom(-1) ?? false;
  }
  // Debug overlay: at most 4 updates per second (a reactive write per frame costs too much
  // in big halls and falsifies the frame-time measurement).
  let lastStats = 0;
  function debugStats(s: SceneStats) {
    const now = performance.now();
    if (now - lastStats < 250) return;
    lastStats = now;
    stats = s;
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
    if (el.closest('input, textarea, select, button') || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === ' ') {
      e.preventDefault();
      game.setSpeed(game.speed === 0 ? lastRunning : 0);
    } else if (k === '1') game.setSpeed(1);
    else if (k === '2') game.setSpeed(2);
    else if (k === '3') game.setSpeed(4);
    else if (k === 'q') scene?.rotate(-1);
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
      <strong>{company.name}</strong>
      <span class="phase" title="Spielphase">
        Phase {company.phase}: {PHASE_NAME[company.phase] ?? ''}
      </span>
      <span class="muted">{me.displayName}</span>
    </div>
    <div class="clock" aria-live="off">
      <span class="time">{gameTime(view.tick)}</span>
      <span class="money" class:neg={company.money < 0}>{eur(company.money)}</span>
    </div>
    <div class="speeds" role="group" aria-label="Spieltempo">
      {#each SPEEDS as s (s.speed)}
        <button
          class="speed"
          aria-pressed={game.speed === s.speed}
          title="{s.label} (Taste {s.key})"
          onclick={() => game.setSpeed(s.speed)}
        >
          {s.label}
        </button>
      {/each}
    </div>
    <div class="status" data-state={conn.status} role="status" aria-live="polite">
      <span class="dot" aria-hidden="true"></span>{statusText}
    </div>
    <div class="settings">
      <button
        class="icon-btn"
        title="Grafik-Einstellungen"
        aria-label="Grafik-Einstellungen"
        aria-expanded={showSettings}
        onclick={() => (showSettings = !showSettings)}
      >
        <svg
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
        >
          <circle cx="12" cy="12" r="3" /><path
            d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"
          />
        </svg>
      </button>
      {#if showSettings}
        <div class="panel settings-pop" role="dialog" aria-label="Grafik-Einstellungen">
          <fieldset>
            <legend>Grafikqualität</legend>
            {#each [{ id: 'low', label: 'Niedrig' }, { id: 'medium', label: 'Mittel' }, { id: 'high', label: 'Hoch' }] as q (q.id)}
              <label class="choice">
                <input
                  type="radio"
                  name="quality"
                  value={q.id}
                  checked={settings.quality === q.id}
                  onchange={() => {
                    settings.quality = q.id as typeof settings.quality;
                    settings.save();
                  }}
                />
                {q.label}
              </label>
            {/each}
          </fieldset>
          <label class="choice">
            <input
              type="checkbox"
              checked={settings.animations}
              onchange={(e) => {
                settings.animations = e.currentTarget.checked;
                settings.save();
              }}
            />
            Animationen (Lüfter, Rauch)
          </label>
          <p class="muted small">Bei Ruckeln „Niedrig“ wählen und Animationen ausschalten.</p>
        </div>
      {/if}
    </div>
    <button class="btn small" onclick={() => game.leave()}>Spielstände</button>
    <button class="btn small" onclick={onlogout}>Abmelden</button>
  </header>

  <div class="main">
    <section class="stage" aria-label={siteDef.name}>
      {#key site.id}
        <SceneView
          width={siteDef.size[0]}
          depth={siteDef.size[1]}
          variant={siteVariant}
          quality={settings.quality}
          {onpick}
          interactive
          onready={ready}
          onviewchange={syncZoom}
          onstats={debug ? debugStats : undefined}
        />
      {/key}

      {#if game.speed === 0}<div class="paused" aria-hidden="true">Pause</div>{/if}

      {#if noWebGL}
        <div class="panel message">
          <h2>3D-Ansicht nicht verfügbar</h2>
          <p>Dieser Browser bietet kein WebGL2. Spielen geht trotzdem über die Leiste rechts.</p>
        </div>
      {/if}

      {#if company.victory && !company.victory.seen}
        <div class="gameover" role="alertdialog" aria-labelledby="win-title">
          <div class="panel go-box win">
            <h2 id="win-title">Gewonnen!</h2>
            <p>
              {company.name} hat das Ziel <strong>{VICTORY_NAME[company.victory.kind]}</strong> an
              Tag {Math.floor(company.victory.tick / 24) + 1} erreicht. Firmenwert: {eur(
                company.firmValue,
              )}.
            </p>
            <p class="muted">
              Du kannst im Endlos-Modus weiterspielen und deine Firma weiter ausbauen.
            </p>
            <button class="btn primary" onclick={() => game.act({ type: 'acknowledgeVictory' })}>
              Weiterspielen
            </button>
          </div>
        </div>
      {:else if company.status === 'bankrupt'}
        <div class="gameover" role="alertdialog" aria-labelledby="go-title">
          <div class="panel go-box">
            <h2 id="go-title">Insolvenz</h2>
            <p>
              {company.name} war {view.company.negativeDays} Tage im Minus und ist pleite. Alle Server
              sind aus. Starte in den Spielständen ein neues Spiel.
            </p>
            <button class="btn primary" onclick={() => game.leave()}>Zu den Spielständen</button>
          </div>
        </div>
      {:else if powerHint && !fuseSite}
        <div class="panel minus power-hint" role="status">
          <span>
            <strong>Der Strom wird knapp:</strong>
            {powerHint.def.name} schafft {powerHint.kw} kW. Mehr Server brauchen einen Ausbau: {powerHint
              .up.name} ({eur(powerHint.up.cost)}).
          </span>
          <button
            class="link"
            onclick={() => {
              siteId = powerHint.site.id;
              tab = 'servers';
              setTimeout(() =>
                document.getElementById('upgrades')?.scrollIntoView({ behavior: 'smooth' }),
              );
            }}
          >
            Zum Ausbau
          </button>
          <button
            class="link"
            aria-label="Hinweis schließen"
            onclick={() => (powerHintClosed = true)}
          >
            ×
          </button>
        </div>
      {:else if company.money < 0}
        {@const daysLeft =
          game.joined!.config.economy.bankruptcy.days_negative - company.negativeDays}
        <div class="panel minus" role="alert">
          <strong>Konto im Minus.</strong> Noch {daysLeft}
          {daysLeft === 1 ? 'Tag' : 'Tage'} bis zur Insolvenz.
          <button class="link" onclick={() => (tab = 'overview')}>Kredit aufnehmen</button>
        </div>
      {/if}

      <EventDialog {game} />
      <Onboarding {game} ongo={(t) => (tab = t)} />

      {#if fuseSite}
        <div class="panel alert" role="alert">
          <p>
            <strong>Die Sicherung ist durchgebrannt!</strong> Der Sicherungskasten qualmt, alle Server
            sind aus.
          </p>
          <p class="muted">
            Die Server brauchen bei Volllast mehr Strom, als der Anschluss liefert. Schalte danach
            nicht wieder alle ein, oder baue einen stärkeren Anschluss (Reiter Server, „ausbauen“).
          </p>
          <button class="btn primary" onclick={replaceFuse} disabled={replacing}>
            Sicherung ersetzen ({eur(fuseCost)})
          </button>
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
    </section>

    <aside class="side">
      <nav class="groups" aria-label="Bereiche">
        {#each GROUPS as g (g.id)}
          <button
            class="group"
            aria-pressed={group.id === g.id}
            onclick={() => (tab = g.tabs[0]!.id)}
          >
            {g.label}
          </button>
        {/each}
      </nav>
      <nav class="tabs" aria-label="{group.label}: Unterbereiche">
        {#each group.tabs as t (t.id)}
          <button
            class="tab"
            aria-current={tab === t.id ? 'page' : undefined}
            onclick={() => (tab = t.id)}
          >
            {t.label}
          </button>
        {/each}
      </nav>
      <div class="side-body">
        {#if tab === 'servers'}<Servers {game} siteId={site.id} />
        {:else if tab === 'sites'}<Sites
            {game}
            current={site.id}
            onselect={(id) => {
              siteId = id;
              tab = 'servers';
            }}
          />
        {:else if tab === 'map'}
          <WorldMap
            {game}
            onselect={(id) => {
              siteId = id;
              tab = 'servers';
            }}
          />
        {:else if tab === 'shop'}<Shop {game} />
        {:else if tab === 'service'}<Service {game} />
        {:else if tab === 'contracts'}<Contracts {game} />
        {:else if tab === 'research'}<Research {game} />
        {:else if tab === 'staff'}<Staff {game} />
        {:else if tab === 'overview'}<Overview {game} />
        {:else}<Log {game} />{/if}
      </div>
    </aside>
  </div>

  {#if game.error}<div class="toast" role="alert">{game.error}</div>
  {:else if info}<div class="toast info" role="status">{info}</div>{/if}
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
    flex-wrap: wrap;
  }
  .who {
    display: flex;
    align-items: baseline;
    gap: var(--s3);
  }
  .clock {
    display: flex;
    align-items: baseline;
    gap: var(--s4);
    margin-left: auto;
    font-weight: 600;
  }
  .money.neg {
    color: var(--bad);
  }
  .speeds {
    display: inline-flex;
    border: 1px solid var(--panel-edge);
    border-radius: var(--radius-control);
    overflow: hidden;
  }
  .speed {
    min-height: 36px;
    min-width: 48px;
    padding: 0 var(--s2);
    border: 0;
    border-right: 1px solid var(--panel-edge);
    background: #fff;
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  .speed:last-child {
    border-right: 0;
  }
  .speed[aria-pressed='true'] {
    background: var(--led);
    color: var(--led-ink);
  }
  .speed:focus-visible,
  .tab:focus-visible {
    outline: none;
    box-shadow: var(--focus);
  }
  .settings {
    position: relative;
  }
  .settings-pop {
    position: absolute;
    top: calc(100% + var(--s2));
    right: 0;
    z-index: 20;
    display: grid;
    gap: var(--s3);
    width: 240px;
    padding: var(--s4);
  }
  .settings-pop fieldset {
    border: 0;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--s1);
  }
  .settings-pop legend {
    font-weight: 600;
    font-size: var(--fs-small);
    margin-bottom: var(--s1);
  }
  .choice {
    display: flex;
    gap: var(--s2);
    align-items: center;
    cursor: pointer;
  }
  .small {
    font-size: var(--fs-small);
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
  .main {
    display: grid;
    grid-template-columns: 1fr minmax(340px, 420px);
    min-height: 0;
  }
  .stage {
    position: relative;
    overflow: hidden;
  }
  .paused {
    position: absolute;
    top: var(--s4);
    left: var(--s4);
    padding: var(--s1) var(--s3);
    background: rgb(34 38 46 / 0.75);
    color: #fff;
    border-radius: var(--radius-control);
    font-weight: 600;
  }
  .side {
    display: grid;
    grid-template-rows: auto auto 1fr;
    min-height: 0;
    background: var(--panel);
    border-left: 1px solid var(--panel-edge);
  }
  .groups {
    display: flex;
    gap: var(--s1);
    padding: var(--s2) var(--s3) 0;
  }
  .group {
    min-height: 32px;
    padding: 0 var(--s3);
    border: 1px solid var(--panel-edge);
    border-radius: var(--radius-control);
    background: #fff;
    font: inherit;
    font-size: var(--fs-small);
    font-weight: 600;
    cursor: pointer;
  }
  .group[aria-pressed='true'] {
    background: var(--ink);
    border-color: var(--ink);
    color: #fff;
  }
  .group:focus-visible {
    outline: none;
    box-shadow: var(--focus);
  }
  .phase {
    font-size: var(--fs-small);
    padding: 0 var(--s2);
    border: 1px solid var(--panel-edge);
    border-radius: 999px;
    color: var(--ink-soft);
  }
  .power-hint {
    border-left-color: var(--warn);
    max-width: 560px;
  }
  .minus {
    position: absolute;
    top: var(--s4);
    right: var(--s4);
    display: flex;
    gap: var(--s2);
    align-items: center;
    padding: var(--s2) var(--s3);
    border-left: 3px solid var(--bad);
    z-index: 4;
  }
  .minus .link {
    border: 0;
    background: none;
    color: var(--led);
    font: inherit;
    font-weight: 600;
    cursor: pointer;
  }
  .gameover {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    background: rgb(34 38 46 / 0.45);
    z-index: 30;
  }
  .go-box.win {
    border-top-color: var(--ok);
  }
  .go-box {
    display: grid;
    gap: var(--s3);
    width: min(420px, calc(100% - 32px));
    padding: var(--s5);
    border-top: 4px solid var(--bad);
  }
  .tabs {
    display: flex;
    flex-wrap: wrap;
    column-gap: var(--s1);
    padding: 0 var(--s3);
    border-bottom: 1px solid var(--panel-edge);
  }
  .tab {
    min-height: 44px;
    padding: 0 var(--s2);
    border: 0;
    border-bottom: 3px solid transparent;
    background: none;
    font: inherit;
    font-weight: 600;
    color: var(--ink-soft);
    cursor: pointer;
    white-space: nowrap;
  }
  .tab[aria-current='page'] {
    color: var(--ink);
    border-bottom-color: var(--led);
  }
  .side-body {
    overflow-y: auto;
    overflow-x: hidden;
    padding: var(--s4);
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
  .alert {
    position: absolute;
    top: 60px; /* below the "Pause" label */
    left: var(--s4);
    display: grid;
    gap: var(--s2);
    justify-items: start;
    max-width: min(420px, calc(100% - 32px));
    padding: var(--s4);
    border-left: 3px solid var(--bad);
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
  .toast.info {
    background: var(--ok);
  }
  .toast {
    position: fixed;
    bottom: var(--s4);
    left: 50%;
    transform: translateX(-50%);
    max-width: min(560px, calc(100% - 32px));
    padding: var(--s3) var(--s4);
    background: var(--ink);
    color: #fff;
    border-radius: var(--radius-control);
    z-index: 10;
  }
</style>
