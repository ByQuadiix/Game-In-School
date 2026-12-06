<script lang="ts">
  import { modAdd, modMul } from '@ki-firma/shared/sim';
  import type { Game } from '../../lib/game.svelte.ts';
  import { eur, fmt } from '../../lib/texts.ts';

  let { game }: { game: Game } = $props();
  const view = $derived(game.view!);
  const cat = $derived(game.joined!.catalog);
  const c = $derived(view.company);
  const model = $derived(cat.config.models.open_weight[0]!);
  const qualityBonus = $derived(modAdd(c, 'quality'));
  const priceMul = $derived(modMul(c, 'effective_price'));

  let price = $state<number | null>(null);
  const shownPrice = $derived(price ?? c.service.price);
  const changed = $derived(price !== null && price !== c.service.price);

  async function apply(e: SubmitEvent) {
    e.preventDefault();
    if (price === null || !(price > 0)) return;
    if ((await game.act({ type: 'setPrice', price })).ok) price = null;
  }
  const pct = (v: number) => `${fmt(v * 100, 1)} %`;
</script>

<section class="panel-body">
  <div class="box">
    <h3>Chatbot-API mit {model.name}</h3>
    <p class="muted">
      Qualität {model.quality + qualityBonus} von 100{#if qualityBonus}
        (Grundmodell {model.quality}, {qualityBonus > 0 ? '+' : ''}{qualityBonus} durch Forschung){/if}.
      Open-Weight-Modell: Konkurrenten können es auch nutzen.
      {#if priceMul !== 1}<br /><strong>Aktion läuft:</strong> Kunden zahlen gerade {fmt(
          priceMul * 100,
        )} % des Preises.{/if}
    </p>
    <form class="price" onsubmit={apply}>
      <div class="field">
        <label for="price">Preis pro 1 Mio. Token</label>
        <div class="row">
          <input
            id="price"
            type="number"
            min="0.01"
            max="100"
            step="0.05"
            value={shownPrice}
            oninput={(e) => (price = Number(e.currentTarget.value))}
          />
          <span>€</span>
          <button class="btn small primary" type="submit" disabled={!changed}>Preis setzen</button>
        </div>
        <span class="hint">
          Marktüblich: {cat.segments
            .map((s) => `${s.name} ${eur(s.reference.price, 2)}`)
            .join(', ')}. Billiger bringt mehr Kunden, aber volle Server machen Kunden unzufrieden.
        </span>
      </div>
    </form>
  </div>

  <div class="box">
    <h3>Letzte Stunde</h3>
    <dl class="facts">
      <dt>Kapazität</dt>
      <dd>{fmt(c.lastHour.capacityMtok, 2)} Mio. Token</dd>
      <dt>Anfragen gewonnen</dt>
      <dd>{fmt(c.lastHour.wonMtok, 2)} Mio. Token</dd>
      <dt>Bedient</dt>
      <dd>{fmt(c.lastHour.servedMtok, 2)} Mio. Token</dd>
      <dt>Auslastung</dt>
      <dd class:warn={c.lastHour.utilization > 0.95}>{pct(c.lastHour.utilization)}</dd>
      <dt>Umsatz</dt>
      <dd>{eur(c.lastHour.revenue, 2)}</dd>
      <dt>Zuverlässigkeit</dt>
      <dd class:warn={c.reliability < 0.9}>{pct(c.reliability)}</dd>
      <dt>Ruf</dt>
      <dd>{fmt(c.reputation, 0)} von 100</dd>
    </dl>
  </div>

  <div class="box">
    <h3>Kundengruppen</h3>
    <table class="tbl">
      <thead><tr><th>Gruppe</th><th>Nachfrage</th><th>Dein Anteil</th></tr></thead>
      <tbody>
        {#each cat.segments as s (s.id)}
          <tr>
            <td>{s.name}<br /><span class="muted">ab Qualität {s.min_quality}</span></td>
            <td>{fmt(view.market.demand[s.id] ?? 0, 1)} Mio./h</td>
            <td>{pct(c.shares[s.id] ?? 0)}</td>
          </tr>
        {/each}
      </tbody>
    </table>
    <p class="muted">Kunden wechseln langsam: höchstens 5 Prozentpunkte pro Tag.</p>
  </div>
  {#if view.competitors.length}
    {@const level = cat.config.difficulty.levels[view.settings.difficulty]}
    <div class="box">
      <h3>Konkurrenz</h3>
      <table class="tbl">
        <thead>
          <tr>
            <th>Firma</th><th>Preis</th><th>Ruf</th>{#each cat.segments as s (s.id)}<th>
                {s.name.split(' ')[0]}
              </th>{/each}
          </tr>
        </thead>
        <tbody>
          <tr class="me">
            <td>{c.name} (du)</td>
            <td>{eur(c.service.price, 2)}</td>
            <td>{fmt(c.reputation)}</td>
            {#each cat.segments as s (s.id)}<td>{pct(c.shares[s.id] ?? 0)}</td>{/each}
          </tr>
          {#each view.competitors as o (o.id)}
            <tr>
              <td>{o.name}</td>
              <td>{eur(o.price, 2)}</td>
              <td>{o.reputation}</td>
              {#each cat.segments as s (s.id)}<td>{pct(o.shares[s.id] ?? 0)}</td>{/each}
            </tr>
          {/each}
        </tbody>
      </table>
      <p class="muted">Den Rest teilen sich Anbieter außerhalb des Spiels.</p>
      {#each view.competitors.filter((o) => o.bot) as o (o.id)}
        {@const pers = cat.config.bots.personalities.find((x) => x.id === o.bot)}
        {#if pers}<p class="muted"><strong>{pers.name}:</strong> {pers.description}</p>{/if}
      {/each}
      {#if level}
        <details>
          <summary>Wie die Bots auf „{level.name}“ spielen</summary>
          <ul class="boni">
            <li class:bonus={level.bot_start_money_mul > 1}>
              Startgeld: {fmt(level.bot_start_money_mul * 100)} % von deinem{level.bot_start_money_mul >
              1
                ? ' (Bonus)'
                : ''}
            </li>
            <li class:bonus={level.bot_research_mul > 1}>
              Forschungstempo: {fmt(level.bot_research_mul * 100)} %{level.bot_research_mul > 1
                ? ' (Bonus)'
                : ''}
            </li>
            <li>Entscheidet alle {fmt(level.bot_decision_interval_hours)} Spielstunden</li>
            <li class:bonus={level.bot_info_advantage}>
              {level.bot_info_advantage
                ? 'Sieht deine Preise sofort (Bonus)'
                : `Bemerkt deine Preisänderungen nach ${fmt(level.bot_reaction_delay_hours / 24, 1)} Tagen`}
            </li>
            <li>Fehlentscheidungen: ±{fmt(level.bot_decision_noise * 100)} %</li>
            <li>
              Geht im Preiskampf bis {fmt(level.bot_price_floor_mul * 100)} % der eigenen Kosten
            </li>
          </ul>
        </details>
      {/if}
    </div>
  {/if}
</section>

<style>
  .row {
    display: flex;
    align-items: center;
    gap: var(--s2);
  }
  .row input {
    width: 100px;
    min-height: 36px;
    padding: 0 var(--s2);
    border: 1px solid var(--panel-edge);
    border-radius: var(--radius-control);
  }
  .me td {
    font-weight: 600;
  }
  .boni {
    margin: var(--s2) 0 0;
    padding-left: var(--s5);
    font-size: var(--fs-small);
  }
  .bonus {
    color: #9a6110;
    font-weight: 600;
  }
  summary {
    cursor: pointer;
    font-size: var(--fs-small);
    font-weight: 600;
    margin-top: var(--s2);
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
  }
  .warn {
    color: #9a6110;
    font-weight: 600;
  }
</style>
