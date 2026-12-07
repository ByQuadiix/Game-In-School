<script lang="ts">
  import { buildCost, distanceTo } from '@ki-firma/shared/sim';
  import type { Game } from '../../lib/game.svelte.ts';
  import { eur, fmt } from '../../lib/texts.ts';

  let { game, onselect }: { game: Game; onselect: (siteId: string) => void } = $props();
  const view = $derived(game.view!);
  const c = $derived(view.company);
  const cat = $derived(game.joined!.catalog);
  const regions = $derived(cat.config.regions.regions);
  const startRegion = $derived(cat.config.economy.start.region);

  let picked = $state<string | null>(null);
  const selected = $derived(picked ?? startRegion);
  const region = $derived(regions.find((r) => r.id === selected) ?? regions[0]!);
  const open = (r: (typeof regions)[number]) => c.phase >= r.from_phase;
  const sitesIn = (id: string) => c.sites.filter((s) => s.regionId === id);
  /** Distance from the region to the nearest own site (latency, M5). */
  function distanceText(id: string): string {
    const d = distanceTo(
      cat,
      id,
      c.sites.map((s) => s.regionId),
    );
    if (!isFinite(d) || d < 1) return 'du hast hier einen Standort';
    const words = d < 25 ? 'nah' : d < 50 ? 'mittel' : 'weit';
    return `${words} von deinem nächsten Standort (Kunden hier etwas ${d < 25 ? 'gut' : 'schlechter'} erreichbar)`;
  }
  const halls = $derived(cat.config.sites.sites.filter((d) => d.build));
  const providersIn = (id: string) =>
    cat.config.sites.sites.filter((d) => d.colocation && (d.region ?? startRegion) === id);

  // Stylised positions: the map is 100 x 90 units, regions are rounded "islands".
  const W = 100;
  const H = 90;
  const grid = (risk: number) =>
    risk <= 0.5 ? 'sehr stabil' : risk <= 0.9 ? 'stabil' : risk <= 1.2 ? 'normal' : 'unsicher';
  const climate = (pueAdd: number) =>
    pueAdd < 0
      ? `kühl (PUE ${fmt(pueAdd, 2)})`
      : pueAdd > 0
        ? `warm (PUE +${fmt(pueAdd, 2)})`
        : 'gemäßigt';
  function keyed(e: KeyboardEvent, id: string) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      picked = id;
    }
  }
</script>

<section class="panel-body">
  <div class="box">
    <h3>Weltkarte</h3>
    {#if c.phase < 3}
      <p class="muted">
        Bisher arbeitest du nur im Heimatland. In Phase 3 (Forschung „R5 RZ-Planung“ und 2 Mio. €
        Firmenwert) kannst du in alle Regionen expandieren.
      </p>
    {/if}
    <svg class="map" viewBox="0 0 {W} {H}" role="group" aria-label="Weltkarte mit Regionen">
      <rect x="0" y="0" width={W} height={H} rx="3" class="sea" />
      {#each regions as r (r.id)}
        {@const [x, y] = r.map}
        {@const mine = sitesIn(r.id).length}
        <g
          class="region"
          class:locked={!open(r)}
          class:active={r.id === selected}
          class:home={r.id === startRegion}
          role="button"
          tabindex="0"
          aria-label="{r.name}{open(r) ? '' : ', ab Phase ' + r.from_phase}{mine
            ? `, ${mine} Standort(e)`
            : ''}"
          aria-pressed={r.id === selected}
          onclick={() => (picked = r.id)}
          onkeydown={(e) => keyed(e, r.id)}
        >
          <ellipse cx={x} cy={y} rx="14" ry="7" />
          <text {x} y={y + 1} text-anchor="middle">{r.name}</text>
          {#if mine}
            <circle class="pin" cx={x + 12} cy={y - 5} r="2.6" />
            <text class="pin-label" x={x + 12} y={y - 4.1} text-anchor="middle">{mine}</text>
          {/if}
        </g>
      {/each}
    </svg>
    <p class="muted small">Blaue Punkte: deine Standorte. Klicke eine Region für Details.</p>
  </div>

  <div class="box">
    <h3>{region.name}</h3>
    <p class="muted">{region.description}</p>
    <dl class="facts">
      <dt>Strompreis</dt>
      <dd>{eur(region.power_price_per_kwh, 2)} pro kWh</dd>
      <dt>Klima</dt>
      <dd>{fmt(region.ambient_c)} °C, {climate(region.pue_add)}</dd>
      <dt>Stromnetz</dt>
      <dd>{grid(region.grid_risk)}</dd>
      <dt>Kunden hier</dt>
      <dd>{fmt(region.customer_share * 100)} % aller Kunden</dd>
      <dt>Entfernung</dt>
      <dd>{distanceText(region.id)}</dd>
      {#if region.reputation_bonus}
        <dt>Grüner Strom</dt>
        <dd>Ruf +{fmt(region.reputation_bonus)}, solange hier Server laufen</dd>
      {/if}
    </dl>
    {#if !open(region)}
      <p class="warn-text">Erst ab Phase {region.from_phase}.</p>
    {/if}

    {#if sitesIn(region.id).length}
      <h4>Deine Standorte</h4>
      <ul class="plain">
        {#each sitesIn(region.id) as s (s.id)}
          <li>
            {cat.site(s.type).name}
            <button class="link" onclick={() => onselect(s.id)}>Ansehen</button>
          </li>
        {/each}
      </ul>
    {/if}

    {#if halls.length}
      <h4>Eigenes Rechenzentrum bauen</h4>
      <ul class="providers">
        {#each halls as d (d.id)}
          {@const b = d.build!}
          {@const cost = buildCost(cat, d.id, region.id)}
          {@const needResearch =
            b.requires_research && !c.research.completed.includes(b.requires_research)}
          {@const blocked = b.from_phase > c.phase || !open(region)}
          <li>
            <div>
              <strong>{d.name}</strong>
              <span class="muted small">
                {d.description} Start mit {d.hall?.initial_racks ?? 0} Racks, bis {fmt(
                  d.power_capacity_kw,
                )} kW, Betrieb {eur(d.rent_per_month)} pro Monat. Bauzeit {b.construction_days}
                Tage. Kosten {eur(cost)} (Gebäude {eur(b.cost)}, Grundstück {eur(cost - b.cost)}).
              </span>
            </div>
            <button
              class="btn small primary"
              disabled={blocked || !!needResearch || c.money < cost}
              title={blocked
                ? `Erst ab Phase ${Math.max(b.from_phase, region.from_phase)}`
                : needResearch
                  ? `Braucht die Forschung ${b.requires_research}`
                  : c.money < cost
                    ? 'Nicht genug Geld (Kredit im Reiter Übersicht)'
                    : ''}
              onclick={() => game.act({ type: 'buildSite', siteType: d.id, regionId: region.id })}
            >
              Bauen ({eur(cost)})
            </button>
          </li>
        {/each}
      </ul>
    {/if}

    {#if providersIn(region.id).length}
      <h4>Colocation-Anbieter</h4>
      <ul class="providers">
        {#each providersIn(region.id) as d (d.id)}
          {@const co = d.colocation!}
          {@const have = c.sites.some((s) => s.type === d.id)}
          {@const needResearch =
            co.requires_research && !c.research.completed.includes(co.requires_research)}
          <li>
            <div>
              <strong>{d.name}</strong>
              <span class="muted small">
                {eur(co.setup_fee)} einmalig, {eur(co.rack_rent_per_month)} pro Rack und Monat,
                {fmt(co.rack_power_kw)} kW pro Rack, PUE {fmt(d.pue, 2)}
              </span>
            </div>
            {#if have}
              <span class="muted small">Vertrag läuft</span>
            {:else}
              <button
                class="btn small primary"
                disabled={co.from_phase > c.phase || !!needResearch || c.money < co.setup_fee}
                title={co.from_phase > c.phase
                  ? `Erst ab Phase ${co.from_phase}`
                  : needResearch
                    ? `Braucht die Forschung ${co.requires_research}`
                    : ''}
                onclick={() => game.act({ type: 'openSite', siteType: d.id })}
              >
                Vertrag ({eur(co.setup_fee)})
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    {/if}
  </div>
</section>

<style>
  .map {
    display: block;
    width: 100%;
    height: auto;
    margin: var(--s2) 0;
  }
  .sea {
    fill: #dfe5ee;
  }
  .region {
    cursor: pointer;
    outline: none;
  }
  .region ellipse {
    fill: #e9e4d8;
    stroke: #b9b3a6;
    stroke-width: 0.4;
    transition: fill var(--dur);
  }
  .region.home ellipse {
    fill: #efe9db;
  }
  .region:hover ellipse {
    fill: #f6f1e4;
  }
  .region.locked ellipse {
    fill: #e3e6eb;
    stroke-dasharray: 1.2 1;
  }
  .region.active ellipse,
  .region:focus-visible ellipse {
    stroke: var(--led);
    stroke-width: 0.9;
  }
  .region text {
    font-size: 3.2px;
    fill: var(--ink);
    font-weight: 600;
    pointer-events: none;
  }
  .region.locked text {
    fill: var(--ink-soft);
  }
  .pin {
    fill: var(--led);
    stroke: #fff;
    stroke-width: 0.5;
  }
  .region .pin-label {
    font-size: 2.6px;
    fill: #fff;
  }
  .facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: var(--s1) var(--s4);
    margin: var(--s2) 0;
  }
  dt {
    color: var(--ink-soft);
  }
  dd {
    margin: 0;
  }
  h4 {
    margin: var(--s4) 0 var(--s2);
    font-size: var(--fs-body);
  }
  .providers {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--s2);
  }
  .providers li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--s3);
    padding-bottom: var(--s2);
    border-bottom: 1px solid var(--panel-edge);
  }
  .providers li > div {
    display: grid;
  }
  .small {
    font-size: var(--fs-small);
  }
  .link {
    background: none;
    border: 0;
    color: var(--led);
    cursor: pointer;
    padding: 0 var(--s1);
    font: inherit;
  }
</style>
