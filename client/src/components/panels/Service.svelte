<script lang="ts">
  import {
    latencyFactor,
    marketKey,
    modAdd,
    modelName,
    modMul,
    serverService,
    serviceAvailable,
    serviceQualities,
    servicePrice,
  } from '@ki-firma/shared/sim';
  import type { Game } from '../../lib/game.svelte.ts';
  import { eur, fmt } from '../../lib/texts.ts';

  let { game }: { game: Game } = $props();
  const view = $derived(game.view!);
  const cat = $derived(game.joined!.catalog);
  const c = $derived(view.company);
  const services = $derived(cat.config.customers.services);
  const qualityBonus = $derived(modAdd(c, 'quality'));
  const priceMul = $derived(modMul(c, 'effective_price'));
  const qualities = $derived(serviceQualities(c, cat, view.tick));
  const servers = $derived(c.sites.flatMap((s) => s.racks.flatMap((r) => r.servers)));

  let edit = $state<Record<string, number | null>>({});

  async function apply(e: SubmitEvent, service: 'chat' | 'code' | 'image') {
    e.preventDefault();
    const price = edit[service];
    if (price == null || !(price > 0)) return;
    if ((await game.act({ type: 'setPrice', price, service })).ok) edit[service] = null;
  }
  const pct = (v: number) => `${fmt(v * 100, 1)} %`;
  const refPrices = (svc: string) =>
    cat.segments
      .filter((s) => svc in s.reference.price)
      .map((s) => `${s.name} ${eur(s.reference.price[svc as 'chat']!, 2)}`)
      .join(', ');
  const modelsOn = (svc: string) => {
    const names = new Map<string, number>();
    for (const s of servers)
      if (s.on && s.modelId && serverService(s, cat) === svc) {
        const n = modelName(cat, c, s.modelId);
        names.set(n, (names.get(n) ?? 0) + 1);
      }
    return [...names].map(([n, k]) => `${k}× ${n}`).join(', ');
  };
  /** Share of a service over all segments, weighted by demand. */
  function shareOf(shares: Record<string, number>, svc: string): number {
    let won = 0;
    let all = 0;
    for (const seg of cat.segments) {
      if (!(svc in seg.demand)) continue;
      const k = marketKey(seg.id, svc);
      const d = view.market.demand[k] ?? 0;
      won += (shares[k] ?? 0) * d;
      all += d;
    }
    return all > 0 ? won / all : 0;
  }
  const markets = $derived(
    cat.segments.flatMap((seg) =>
      Object.keys(seg.demand).map((svc) => ({
        key: marketKey(seg.id, svc),
        seg,
        svc: services.find((x) => x.id === svc)!,
        open:
          c.phase >= seg.available_from_phase &&
          serviceAvailable(cat, c, svc) &&
          (!seg.requires_research || c.research.completed.includes(seg.requires_research)),
      })),
    ),
  );
</script>

<section class="panel-body">
  {#if priceMul !== 1}
    <p class="note">
      <strong>Aktion läuft:</strong> Kunden zahlen gerade {fmt(priceMul * 100)} % des Preises.
    </p>
  {/if}
  {#each services as svc (svc.id)}
    {@const open = serviceAvailable(cat, c, svc.id)}
    {@const h = c.lastHour.byService?.[svc.id]}
    {@const current = servicePrice(c, cat, svc.id)}
    <div class="box" class:locked={!open}>
      <h3>{svc.name}</h3>
      {#if !open}
        <p class="muted">Ab Phase {svc.from_phase}.</p>
      {:else}
        <p class="muted">
          {#if qualities[svc.id]}
            Qualität {fmt(qualities[svc.id]!)} von 100 mit {modelsOn(svc.id)}{#if qualityBonus}
              (davon {qualityBonus > 0 ? '+' : ''}{qualityBonus} durch Forschung){/if}.
          {:else}
            Noch kein laufender Server für diesen Dienst. Wähle im Reiter „Server“ ein passendes
            Modell.
          {/if}
        </p>
        <form class="price" onsubmit={(e) => apply(e, svc.id)}>
          <label for="price-{svc.id}">Preis pro {svc.unit}</label>
          <div class="row">
            <input
              id="price-{svc.id}"
              type="number"
              min="0.01"
              max="1000"
              step="0.01"
              value={edit[svc.id] ?? current}
              oninput={(e) => (edit[svc.id] = Number(e.currentTarget.value))}
            />
            <span>€</span>
            <button
              class="btn small primary"
              type="submit"
              disabled={edit[svc.id] == null || edit[svc.id] === current}
            >
              Preis setzen
            </button>
          </div>
          <span class="hint">Marktüblich: {refPrices(svc.id)}.</span>
        </form>
        {#if h && h.capacity > 0}
          <dl class="facts">
            <dt>Kapazität</dt>
            <dd>{fmt(h.capacity, 2)} {svc.unit}/h</dd>
            <dt>Bedient</dt>
            <dd>{fmt(h.served, 2)} von {fmt(h.won, 2)} gewonnen</dd>
            <dt>Auslastung</dt>
            <dd class:warn={h.utilization > 0.95}>{pct(h.utilization)}</dd>
            <dt>Umsatz</dt>
            <dd>{eur(h.revenue, 2)} pro Stunde</dd>
            {#if c.phase >= 3}
              {@const lat = latencyFactor(c, cat, svc.id, view.tick)}
              <dt>Nähe zu Kunden</dt>
              <dd class:warn={lat < 0.97}>
                {fmt(lat * 100)} %{lat > 1.005
                  ? ' (Standorte nah an vielen Kunden)'
                  : lat < 0.995
                    ? ' (Standorte weit weg, weniger attraktiv)'
                    : ''}
              </dd>
            {/if}
          </dl>
        {/if}
      {/if}
    </div>
  {/each}

  <div class="box">
    <h3>Gesamt, letzte Stunde</h3>
    <dl class="facts">
      <dt>Umsatz</dt>
      <dd>{eur(c.lastHour.revenue, 2)}</dd>
      <dt>Zuverlässigkeit</dt>
      <dd class:warn={c.reliability < 0.9}>{pct(c.reliability)}</dd>
      <dt>Ruf</dt>
      <dd>{fmt(c.reputation, 0)} von 100</dd>
    </dl>
    <p class="muted small">
      Billiger bringt mehr Kunden, aber volle Server machen Kunden unzufrieden.
    </p>
  </div>

  <div class="box">
    <h3>Kundengruppen</h3>
    <table class="tbl">
      <thead><tr><th>Gruppe</th><th>Dienst</th><th>Nachfrage</th><th>Dein Anteil</th></tr></thead>
      <tbody>
        {#each markets as m (m.key)}
          <tr class:locked={!m.open}>
            <td>
              {m.seg.name}<br /><span class="muted">
                {m.open
                  ? `ab Qualität ${m.seg.min_quality}`
                  : c.phase < Math.max(m.seg.available_from_phase, m.svc.from_phase)
                    ? `ab Phase ${Math.max(m.seg.available_from_phase, m.svc.from_phase)}`
                    : `braucht Forschung ${m.seg.requires_research}`}
              </span>
            </td>
            <td>{m.svc.name}</td>
            <td>{fmt(view.market.demand[m.key] ?? 0, 1)} {m.svc.unit}/h</td>
            <td>{pct(c.shares[m.key] ?? 0)}</td>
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
            <th>Firma</th><th>Ruf</th>{#each services as svc (svc.id)}<th>{svc.name}</th>{/each}
          </tr>
        </thead>
        <tbody>
          <tr class="me">
            <td>{c.name} (du)</td>
            <td>{fmt(c.reputation)}</td>
            {#each services as svc (svc.id)}<td>
                {eur(servicePrice(c, cat, svc.id), 2)}<br /><span class="muted">
                  {pct(shareOf(c.shares, svc.id))}
                </span>
              </td>{/each}
          </tr>
          {#each view.competitors as o (o.id)}
            <tr>
              <td>{o.name}</td>
              <td>{o.reputation}</td>
              {#each services as svc (svc.id)}<td>
                  {eur(o.prices?.[svc.id] ?? (svc.id === 'chat' ? o.price : 0), 2)}<br /><span
                    class="muted"
                  >
                    {pct(shareOf(o.shares, svc.id))}
                  </span>
                </td>{/each}
            </tr>
          {/each}
        </tbody>
      </table>
      <p class="muted small">Preis und Marktanteil je Dienst (über alle Kundengruppen).</p>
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
  .locked {
    opacity: 0.6;
  }
  .note {
    margin: 0 0 var(--s3);
  }
  .price {
    display: grid;
    gap: var(--s1);
    margin: 0 0 var(--s3);
  }
  .hint,
  .small {
    font-size: var(--fs-small);
    color: var(--ink-soft);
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
