<script lang="ts">
  import {
    debt,
    loanHeadroom,
    loanRate,
    victoryProgress,
    type DayStats,
    type WorldState,
  } from '@ki-firma/shared/sim';
  import { CHART, type Series } from '../../lib/chart.ts';
  import type { Game } from '../../lib/game.svelte.ts';
  import { eur, fmt, VICTORY_NAME } from '../../lib/texts.ts';
  import Chart from '../Chart.svelte';

  let { game }: { game: Game } = $props();
  const view = $derived(game.view!);
  const c = $derived(view.company);

  const RANGES = [
    { days: 30, label: '30 Tage' },
    { days: 90, label: '90 Tage' },
    { days: 0, label: 'Alles' },
  ];
  let range = $state(30);
  const days = $derived(range ? c.history.slice(-range) : c.history);
  const labels = $derived(days.map((d) => `Tag ${d.day + 1}`));
  const result = (d: DayStats) => d.revenue - d.powerCost - d.rent - (d.salaries ?? 0);
  const cost = (v: number) => (v > 0.004 ? `−${eur(v, 2)}` : eur(0, 2));

  // Thousands only for big numbers, so small ranges keep distinct axis labels.
  const eurShort = (v: number) => (Math.abs(v) >= 100_000 ? `${fmt(v / 1000)}k €` : `${fmt(v)} €`);
  const pct = (v: number) => `${fmt(v, 1)} %`;
  const mtok = (v: number) => fmt(v, 1);

  const money: Series[] = $derived([
    { name: 'Kontostand', color: CHART.you, values: days.map((d) => d.money) },
  ]);
  const daily: Series[] = $derived([
    { name: 'Betriebsergebnis', color: CHART.you, values: days.map(result) },
  ]);
  const load: Series[] = $derived([
    { name: 'Gewonnen', color: CHART.you, values: days.map((d) => d.wonMtok / 24) },
    {
      name: 'Kapazität',
      color: '#8a909c',
      reference: true,
      values: days.map((d) => d.capacityMtokPerHour),
    },
  ]);
  const shares: Series[] = $derived([
    {
      name: 'Du',
      color: CHART.you,
      values: days.map((d) =>
        (d.marketShares?.[c.id] ?? null) === null ? null : d.marketShares![c.id]! * 100,
      ),
    },
    ...view.competitors.map((o) => ({
      name: o.name,
      color: CHART.rival,
      dashed: true,
      values: days.map((d) =>
        d.marketShares?.[o.id] === undefined ? null : d.marketShares[o.id]! * 100,
      ),
    })),
  ]);
  const table = $derived([...c.history.slice(-14)].reverse());

  const cat = $derived(game.joined!.catalog);
  const goals = $derived(
    victoryProgress(
      {
        tick: view.tick,
        settings: view.settings,
        companies: {
          [c.id]: c,
          // Competitors: public facts are enough for the bots-out count (bankrupt = no capacity).
          ...Object.fromEntries(
            view.competitors.map((o) => [
              o.id,
              {
                id: o.id,
                controller: { kind: o.bot ? 'bot' : 'human' },
                status: o.status ?? 'active',
                sites: [],
                modifiers: [],
              },
            ]),
          ),
        },
      } as unknown as WorldState,
      c,
      cat,
    ),
  );
  const owed = $derived(debt(c));
  const headroom = $derived(loanHeadroom(c, cat));
  const rate = $derived(loanRate(c, cat));
  let amount = $state(5000);
  let busy = $state(false);
  async function loan(kind: 'takeLoan' | 'repayLoan') {
    busy = true;
    await game.act({ type: kind, amount: Math.max(1, Math.round(amount)) });
    busy = false;
  }
</script>

<section class="panel-body">
  {#if goals.length}
    <div class="box">
      <h3>Ziele</h3>
      {#if c.victory}
        <p class="ok-text">
          Gewonnen: {VICTORY_NAME[c.victory.kind]} (Tag {fmt(Math.floor(c.victory.tick / 24) + 1)}).
          Du spielst im Endlos-Modus weiter.
        </p>
      {/if}
      <ul class="goals">
        {#each goals as g (g.kind)}
          <li>
            <div class="goal-head">
              <strong>{VICTORY_NAME[g.kind]}</strong>
              <span class="muted small">{fmt(g.progress * 100)} %</span>
            </div>
            <span class="bar"><span style:width="{Math.min(100, g.progress * 100)}%"></span></span>
            <span class="muted small">
              {#if g.kind === 'market_leader'}
                Marktanteil {fmt((g.detail.share ?? 0) * 100, 1)} % (nötig {fmt(
                  (g.detail.need ?? 0) * 100,
                )} %), {fmt(g.detail.days ?? 0)} von {fmt(g.detail.needDays ?? 0)} Tagen am Stück
              {:else if g.kind === 'monopoly'}
                {fmt(g.detail.gone ?? 0)} von {fmt(g.detail.bots ?? 0)} Bots aus dem Markt
              {:else}
                Beste Qualität in {fmt(g.detail.best ?? 0)} von {fmt(g.detail.services ?? 0)} Diensten,
                {fmt((g.detail.researched ?? 0) * 100)} % erforscht (nötig {fmt(
                  (g.detail.needResearch ?? 0) * 100,
                )} %)
              {/if}
            </span>
          </li>
        {/each}
      </ul>
    </div>
  {/if}
  <div class="box">
    <h3>Heute</h3>
    <dl class="facts">
      <dt>Umsatz</dt>
      <dd>{eur(c.today.revenue, 2)}</dd>
      <dt>Strom und Miete</dt>
      <dd>{cost(c.today.powerCost + c.today.rent)}</dd>
      <dt>Betriebsergebnis</dt>
      <dd class:neg={result(c.today) < 0}>{eur(result(c.today), 2)}</dd>
      <dt>Hardware</dt>
      <dd>{cost(c.today.purchases)}</dd>
      <dt>Ausbau und Sonstiges</dt>
      <dd>{cost(c.today.otherCosts)}</dd>
      <dt>Gehälter</dt>
      <dd>{cost(c.today.salaries ?? 0)}</dd>
      <dt>Zinsen</dt>
      <dd>{cost(c.today.interest ?? 0)}</dd>
      <dt>Kontostand</dt>
      <dd><strong>{eur(c.money)}</strong></dd>
    </dl>
  </div>

  <div class="box">
    <h3>Firmenwert und Kredit</h3>
    <dl class="facts">
      <dt>Firmenwert</dt>
      <dd><strong>{eur(c.firmValue)}</strong></dd>
      <dt>Schulden</dt>
      <dd>{eur(owed)}</dd>
      <dt>Kreditrahmen frei</dt>
      <dd>{eur(headroom)}</dd>
      <dt>Zins für neue Kredite</dt>
      <dd>{fmt(rate * 100, 1)} % pro Jahr</dd>
    </dl>
    <p class="muted small">
      Firmenwert = Geld − Schulden + Wert der Hardware + 3 × Jahresgewinn. Die Bank leiht bis zur
      Hälfte davon; je besser dein Ruf, desto günstiger. Zinsen werden stündlich abgebucht.
    </p>
    <div class="loan">
      <label class="visually-hidden" for="loan-amount">Betrag in Euro</label>
      <input id="loan-amount" type="number" min="100" step="100" bind:value={amount} />
      <span>€</span>
      <button class="btn small" disabled={busy || headroom < 100} onclick={() => loan('takeLoan')}>
        Kredit aufnehmen
      </button>
      <button class="btn small" disabled={busy || owed <= 0} onclick={() => loan('repayLoan')}>
        Tilgen
      </button>
    </div>
  </div>

  <div class="range" role="group" aria-label="Zeitraum">
    {#each RANGES as r (r.days)}
      <button class="seg" aria-pressed={range === r.days} onclick={() => (range = r.days)}>
        {r.label}
      </button>
    {/each}
  </div>

  <div class="box"><Chart title="Kontostand" series={money} {labels} format={eurShort} /></div>
  <div class="box">
    <Chart
      title="Betriebsergebnis pro Tag (Umsatz minus Strom, Miete und Gehälter)"
      series={daily}
      {labels}
      format={eurShort}
      kind="bar"
    />
  </div>
  <div class="box">
    <Chart
      title="Gewonnene Anfragen und Kapazität (Mio. Token pro Stunde)"
      series={load}
      {labels}
      format={mtok}
    />
  </div>
  {#if view.competitors.length}
    <div class="box">
      <Chart title="Marktanteil (alle Kundengruppen)" series={shares} {labels} format={pct} />
    </div>
  {/if}

  <div class="box">
    <h3>Tagesabschlüsse</h3>
    {#if table.length === 0}
      <p class="muted">Nach dem ersten vollen Spieltag stehen hier die Tagesabschlüsse.</p>
    {:else}
      <table class="tbl num">
        <thead>
          <tr><th>Tag</th><th>Umsatz</th><th>Kosten</th><th>Ergebnis</th><th>Kontostand</th></tr>
        </thead>
        <tbody>
          {#each table as d (d.day)}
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
  .goals {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--s3);
  }
  .goals li {
    display: grid;
    gap: var(--s1);
  }
  .goal-head {
    display: flex;
    justify-content: space-between;
  }
  .goals .bar {
    display: block;
    height: 6px;
    background: var(--panel-edge);
    border-radius: 3px;
    overflow: hidden;
  }
  .goals .bar span {
    display: block;
    height: 100%;
    background: var(--led);
  }
  .ok-text {
    color: var(--ok);
    font-weight: 600;
  }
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
  .small {
    font-size: var(--fs-small);
    margin-top: var(--s2);
  }
  .loan {
    display: flex;
    align-items: center;
    gap: var(--s2);
    flex-wrap: wrap;
    margin-top: var(--s3);
  }
  .loan input {
    width: 110px;
    min-height: 32px;
    padding: 0 var(--s2);
    border: 1px solid var(--panel-edge);
    border-radius: var(--radius-control);
  }
  .range {
    display: inline-flex;
    justify-self: start;
    border: 1px solid var(--panel-edge);
    border-radius: var(--radius-control);
    overflow: hidden;
  }
  .seg {
    min-height: 32px;
    padding: 0 var(--s3);
    border: 0;
    border-right: 1px solid var(--panel-edge);
    background: #fff;
    font: inherit;
    font-size: var(--fs-small);
    font-weight: 600;
    cursor: pointer;
  }
  .seg:last-child {
    border-right: 0;
  }
  .seg[aria-pressed='true'] {
    background: var(--led);
    color: var(--led-ink);
  }
  .seg:focus-visible {
    outline: none;
    box-shadow: var(--focus);
  }
</style>
