<script lang="ts">
  import type { DayStats } from '@ki-firma/shared/sim';
  import type { Game } from '../../lib/game.svelte.ts';
  import { eur } from '../../lib/texts.ts';

  let { game }: { game: Game } = $props();
  const c = $derived(game.view!.company);
  const days = $derived(c.history.slice(-14).reverse());
  const result = (d: DayStats) => d.revenue - d.powerCost - d.rent;

  // Money over the last 60 days as a sparkline.
  const spark = $derived.by(() => {
    const pts = [...c.history.slice(-59).map((d) => d.money), c.money];
    if (pts.length < 2) return null;
    const min = Math.min(...pts);
    const max = Math.max(...pts);
    const span = max - min || 1;
    const w = 300;
    const h = 60;
    const d = pts
      .map(
        (v, i) =>
          `${i ? 'L' : 'M'}${((i / (pts.length - 1)) * w).toFixed(1)},${(h - ((v - min) / span) * (h - 4) - 2).toFixed(1)}`,
      )
      .join(' ');
    return { d, w, h, min, max };
  });
</script>

<section class="panel-body">
  <div class="box">
    <h3>Heute</h3>
    <dl class="facts">
      <dt>Umsatz</dt>
      <dd>{eur(c.today.revenue, 2)}</dd>
      <dt>Strom</dt>
      <dd>−{eur(c.today.powerCost, 2)}</dd>
      <dt>Miete</dt>
      <dd>−{eur(c.today.rent, 2)}</dd>
      <dt>Ergebnis</dt>
      <dd class:neg={result(c.today) < 0}>{eur(result(c.today), 2)}</dd>
      <dt>Einkäufe</dt>
      <dd>−{eur(c.today.purchases, 2)}</dd>
      <dt>Kontostand</dt>
      <dd><strong>{eur(c.money)}</strong></dd>
    </dl>
  </div>

  {#if spark}
    <div class="box">
      <h3>Kontostand, letzte {Math.min(60, c.history.length + 1)} Tage</h3>
      <svg
        viewBox="0 0 {spark.w} {spark.h}"
        class="spark"
        role="img"
        aria-label="Verlauf des Kontostands"
      >
        <path d={spark.d} fill="none" stroke="var(--led)" stroke-width="2" />
      </svg>
      <p class="muted range"><span>{eur(spark.min)}</span><span>{eur(spark.max)}</span></p>
    </div>
  {/if}

  <div class="box">
    <h3>Letzte Tage</h3>
    {#if days.length === 0}
      <p class="muted">Nach dem ersten vollen Spieltag stehen hier die Tagesabschlüsse.</p>
    {:else}
      <table class="tbl num">
        <thead>
          <tr><th>Tag</th><th>Umsatz</th><th>Kosten</th><th>Ergebnis</th><th>Kontostand</th></tr>
        </thead>
        <tbody>
          {#each days as d (d.day)}
            <tr>
              <td>{d.day + 1}</td>
              <td>{eur(d.revenue)}</td>
              <td>{eur(d.powerCost + d.rent)}</td>
              <td class:neg={result(d) < 0}>{eur(result(d))}</td>
              <td>{eur(d.money)}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    {/if}
  </div>
</section>

<style>
  .facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: var(--s1) var(--s4);
    margin: 0;
  }
  dt {
    color: var(--ink-soft);
  }
  dd {
    margin: 0;
    text-align: right;
  }
  .neg {
    color: var(--bad);
  }
  .spark {
    width: 100%;
    height: 60px;
  }
  .range {
    display: flex;
    justify-content: space-between;
    font-size: var(--fs-small);
  }
</style>
