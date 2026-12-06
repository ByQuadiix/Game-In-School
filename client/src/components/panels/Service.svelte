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
