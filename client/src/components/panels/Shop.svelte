<script lang="ts">
  import type { Component } from '@ki-firma/shared/config-schema';
  import type { Game } from '../../lib/game.svelte.ts';
  import { COMPONENT_TYPE, eur, fmt } from '../../lib/texts.ts';

  let { game }: { game: Game } = $props();

  const view = $derived(game.view!);
  const cat = $derived(game.joined!.catalog);
  const groups = $derived(
    (Object.keys(COMPONENT_TYPE) as (keyof typeof COMPONENT_TYPE)[]).map((type) => ({
      type,
      items: cat.config.hardware.components.filter((c) => c.type === type),
    })),
  );
  let qty = $state<Record<string, number>>({});
  let busy = $state<string | null>(null);

  function spec(c: Component): string {
    switch (c.type) {
      case 'gpu':
        return `${fmt(c.ce)} CE, ${fmt(c.vram_gb)} GB, ${fmt(c.power_w)} W`;
      case 'cpu':
        return `${c.cores} Kerne, ${fmt(c.power_w)} W`;
      case 'ram':
        return `${fmt(c.gb)} GB`;
      case 'storage':
        return `${fmt(c.tb)} TB`;
      case 'psu':
        return `max. ${fmt(c.max_w)} W, Wirkungsgrad ${fmt(c.efficiency * 100)} %`;
      case 'chassis':
        return `${c.height_units} HE, ${c.gpu_slots} Grafikkarten, ${c.ram_slots} RAM`;
    }
  }

  async function buy(c: Component) {
    busy = c.id;
    const quantity = Math.max(1, Math.min(20, Math.round(qty[c.id] ?? 1)));
    await game.act({ type: 'buyComponent', componentId: c.id, quantity });
    busy = null;
  }

  const countBy = (ids: string[]) => {
    const m = new Map<string, number>();
    for (const id of ids) m.set(id, (m.get(id) ?? 0) + 1);
    return [...m];
  };
  const deliveries = $derived.by(() => {
    const m = new Map<string, { count: number; at: number }>();
    for (const d of view.company.deliveries) {
      const key = `${d.item.componentId}@${d.arrivesAt}`;
      const e = m.get(key) ?? { count: 0, at: d.arrivesAt };
      e.count++;
      m.set(key, e);
    }
    return [...m].map(([key, v]) => ({ componentId: key.split('@')[0]!, ...v }));
  });
  const stock = $derived(countBy(view.company.inventory.map((i) => i.componentId)));
</script>

<section class="panel-body">
  {#if deliveries.length || stock.length}
    <div class="box">
      {#if deliveries.length}
        <h3>Unterwegs</h3>
        <ul class="plain">
          {#each deliveries as d (d.componentId + d.at)}
            <li>
              {d.count}× {cat.component(d.componentId).name}
              <span class="muted">in {d.at - view.tick} h</span>
            </li>
          {/each}
        </ul>
      {/if}
      {#if stock.length}
        <h3>Lager</h3>
        <ul class="plain">
          {#each stock as [id, n] (id)}<li>{n}× {cat.component(id).name}</li>{/each}
        </ul>
      {/if}
    </div>
  {/if}

  <p class="muted">
    Kontostand: <strong>{eur(view.company.money)}</strong>. Gekaufte Teile kommen nach der
    Lieferzeit ins Lager.
  </p>

  {#each groups as g (g.type)}
    <h3>{COMPONENT_TYPE[g.type]}</h3>
    <ul class="shop">
      {#each g.items as c (c.id)}
        {@const m = view.market.hardware[c.id]}
        <li>
          <div class="info">
            <strong>{c.name}</strong>
            <span class="muted">{spec(c)}</span>
            <span class="muted">
              Lager Händler: {m?.stock ?? 0}, Lieferzeit {c.lead_time_hours} h
            </span>
          </div>
          <div class="buy">
            <span class="price">{eur(m?.price ?? c.price, 2)}</span>
            <label class="visually-hidden" for="q-{c.id}">Anzahl {c.name}</label>
            <input
              id="q-{c.id}"
              class="qty"
              type="number"
              min="1"
              max="20"
              value={qty[c.id] ?? 1}
              oninput={(e) => (qty[c.id] = Number(e.currentTarget.value))}
            />
            <button
              class="btn small primary"
              onclick={() => buy(c)}
              disabled={busy === c.id || !m?.stock}
            >
              Kaufen
            </button>
          </div>
        </li>
      {/each}
    </ul>
  {/each}
</section>

<style>
  .shop {
    list-style: none;
    margin: 0 0 var(--s4);
    padding: 0;
    display: grid;
    gap: var(--s2);
  }
  .shop li {
    display: flex;
    gap: var(--s3);
    justify-content: space-between;
    align-items: center;
    padding: var(--s2) 0;
    border-bottom: 1px solid var(--panel-edge);
  }
  .info {
    display: grid;
    font-size: var(--fs-small);
  }
  .info strong {
    font-size: var(--fs-body);
  }
  .buy {
    display: flex;
    align-items: center;
    gap: var(--s2);
    flex-shrink: 0;
  }
  .price {
    font-weight: 600;
    min-width: 76px;
    text-align: right;
  }
  .qty {
    width: 52px;
    min-height: 32px;
    padding: 0 var(--s1);
    border: 1px solid var(--panel-edge);
    border-radius: var(--radius-control);
  }
</style>
