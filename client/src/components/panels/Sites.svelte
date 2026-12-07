<script lang="ts">
  import { siteRentPerMonth, siteSpec } from '@ki-firma/shared/sim';
  import type { Game } from '../../lib/game.svelte.ts';
  import { eur, fmt, gameTime } from '../../lib/texts.ts';

  let {
    game,
    current,
    onselect,
  }: { game: Game; current: string; onselect: (siteId: string) => void } = $props();
  const view = $derived(game.view!);
  const c = $derived(view.company);
  const cat = $derived(game.joined!.catalog);
  const providers = $derived(
    cat.config.sites.sites.filter(
      (d) =>
        d.colocation &&
        !c.sites.some((x) => x.type === d.id) &&
        c.phase >= cat.region(d.region ?? cat.config.economy.start.region).from_phase,
    ),
  );
  const serverCount = (siteId: string) =>
    c.sites.find((x) => x.id === siteId)!.racks.reduce((a, r) => a + r.servers.length, 0);
  const rackName = (rackId: string) => {
    for (const site of c.sites) {
      const i = site.racks.findIndex((r) => r.id === rackId);
      if (i >= 0) return `${cat.site(site.type).name}, Rack ${i + 1}`;
    }
    return '?';
  };
</script>

<section class="panel-body">
  <div class="box">
    <h3>Deine Standorte</h3>
    <ul class="sites">
      {#each c.sites as site (site.id)}
        {@const def = cat.site(site.type)}
        {@const spec = siteSpec(site, cat)}
        <li class:current={site.id === current}>
          <div class="info">
            <strong>{def.name}</strong>
            <span class="muted">
              {cat.region(site.regionId).name}, {def.kind === 'colocation'
                ? 'Colocation'
                : def.build
                  ? 'Eigenes Rechenzentrum'
                  : 'Eigener Raum'}, {site.racks.length}
              {site.racks.length === 1 ? 'Rack' : 'Racks'}, {serverCount(site.id)} Server, Strom {fmt(
                spec.powerKw,
                1,
              )} kW, Miete {eur(siteRentPerMonth(site, cat))}/Monat
            </span>
          </div>
          {#if (site.readyAt ?? 0) > view.tick}
            <p class="warn-text small">Im Bau, fertig {gameTime(site.readyAt!)}</p>
          {/if}
          <div class="actions">
            {#if site.id !== current}
              <button class="btn small primary" onclick={() => onselect(site.id)}>Ansehen</button>
            {:else}
              <span class="muted small">angezeigt</span>
            {/if}
            {#if c.sites.length > 1 && serverCount(site.id) === 0}
              <button
                class="btn small danger"
                onclick={() => game.act({ type: 'closeSite', siteId: site.id })}
              >
                {def.build
                  ? `Verkaufen (${eur(Math.round((site.invested ?? 0) * 0.5))})`
                  : 'Kündigen'}
              </button>
            {/if}
          </div>
        </li>
      {/each}
    </ul>
  </div>

  {#if c.transit.length}
    <div class="box">
      <h3>Unterwegs</h3>
      <ul class="plain">
        {#each c.transit as t (t.server.id)}
          <li>{t.server.name} → {rackName(t.toRackId)}, Ankunft {gameTime(t.arrivesAt)}</li>
        {/each}
      </ul>
    </div>
  {/if}

  <div class="box">
    <h3>Racks mieten (Colocation)</h3>
    <p class="muted">
      Statt selbst zu bauen, mietest du Racks in fremden Rechenzentren. Kühlung und Gebäude stellt
      der Anbieter; du zahlst eine einmalige Einrichtung, dann Miete pro Rack. Server ziehst du im
      Reiter „Server“ um. Anbieter in anderen Regionen findest du auf der Karte.
    </p>
    {#if providers.length === 0}
      <p class="muted">Du hast mit allen Anbietern einen Vertrag.</p>
    {/if}
    <ul class="providers">
      {#each providers as d (d.id)}
        {@const co = d.colocation!}
        {@const needResearch =
          co.requires_research && !c.research.completed.includes(co.requires_research)}
        {@const needPhase = co.from_phase > c.phase}
        <li>
          <strong>{d.name}</strong>
          <span class="muted">{d.description}</span>
          <dl class="facts">
            <dt>Einrichtung</dt>
            <dd>{eur(co.setup_fee)} einmalig</dd>
            <dt>Rack ({co.rack_height_units} HE)</dt>
            <dd>{eur(co.rack_rent_per_month)} pro Monat</dd>
            <dt>Strom pro Rack</dt>
            <dd>{fmt(co.rack_power_kw)} kW, PUE {fmt(d.pue, 2)}</dd>
            <dt>Höchstens</dt>
            <dd>{co.max_racks} Racks</dd>
          </dl>
          {#if needPhase}<p class="warn-text">Erst ab Phase {co.from_phase}.</p>{/if}
          {#if needResearch}<p class="warn-text">
              Braucht die Forschung {co.requires_research} „Colocation-Know-how“.
            </p>{/if}
          <button
            class="btn small primary"
            disabled={needPhase || !!needResearch || c.money < co.setup_fee}
            onclick={() => game.act({ type: 'openSite', siteType: d.id })}
          >
            Vertrag abschließen ({eur(co.setup_fee)})
          </button>
        </li>
      {/each}
    </ul>
  </div>
</section>

<style>
  .sites,
  .providers {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--s3);
  }
  .sites li {
    display: flex;
    justify-content: space-between;
    gap: var(--s3);
    padding: var(--s2);
    border-radius: var(--radius-control);
  }
  .sites li.current {
    background: var(--panel);
  }
  .info,
  .providers li {
    display: grid;
    gap: var(--s1);
  }
  .info .muted,
  .providers .muted {
    font-size: var(--fs-small);
  }
  .actions {
    display: flex;
    flex-direction: column;
    gap: var(--s1);
    align-items: flex-end;
  }
  .providers li {
    padding-top: var(--s3);
    border-top: 1px solid var(--panel-edge);
    justify-items: start;
  }
  .facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: var(--s1) var(--s3);
    margin: 0;
    font-size: var(--fs-small);
  }
  dt {
    color: var(--ink-soft);
  }
  dd {
    margin: 0;
  }
  .small {
    font-size: var(--fs-small);
  }
  .warn-text {
    color: #9a6110;
    font-size: var(--fs-small);
  }
</style>
