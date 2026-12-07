<script lang="ts">
  import type { Component } from '@ki-firma/shared/config-schema';
  import type { Game } from '../../lib/game.svelte.ts';
  import { leadTime as deliveryHours, modMul } from '@ki-firma/shared/sim';
  import { COMPONENT_TYPE, eur, fmt, gameTime } from '../../lib/texts.ts';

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

  // Blueprints (M4): order a saved build n times; technicians assemble it.
  const company = $derived(view.company);
  const technicians = $derived(company.staff.technician ?? 0);
  const assemblyHours = $derived(
    cat.config.staff.roles.find((r) => r.id === 'technician')?.assembly_hours ?? 0,
  );
  let bpCount = $state<Record<string, number>>({});
  let bpSite = $state<Record<string, string>>({});
  let bpStart = $state<Record<string, boolean>>({});
  const kit = (b: { chassis: string; parts: string[] }) => [b.chassis, ...b.parts];
  const kitPrice = (b: { chassis: string; parts: string[] }) =>
    kit(b).reduce((a, id) => a + (view.market.hardware[id]?.price ?? cat.component(id).price), 0);
  const leadTime = (b: { chassis: string; parts: string[] }) =>
    Math.max(
      ...kit(b).map((id) =>
        deliveryHours(
          { market: view.market, tick: view.tick } as never,
          company,
          cat.component(id).lead_time_hours,
        ),
      ),
    );
  const siteName = (id: string) => {
    const st = company.sites.find((x) => x.id === id);
    return st ? cat.site(st.type).name : '–';
  };
  function orderState(o: (typeof company.buildOrders)[number]): string {
    const built = o.total - o.remaining;
    const kits = Math.floor(o.items.length / kit(o).length);
    if (o.blocked) return `${built} von ${o.total} gebaut – kein Platz im Rack`;
    if (company.events.active?.orderId === o.id)
      return `${built} von ${o.total} gebaut – Problem, bitte entscheiden`;
    if ((o.pausedUntil ?? 0) > view.tick)
      return `${built} von ${o.total} gebaut – pausiert bis ${gameTime(o.pausedUntil!)}`;
    if (!kits) return `${built} von ${o.total} gebaut – wartet auf Teile`;
    if (!technicians) return `${built} von ${o.total} gebaut – kein Techniker`;
    return `${built} von ${o.total} gebaut – im Bau (${Math.round(o.progress * 100)} %)`;
  }
  async function order(id: string) {
    busy = id;
    await game.act({
      type: 'orderBlueprint',
      blueprintId: id,
      siteId: bpSite[id] || company.sites[0]!.id,
      count: Math.max(1, Math.min(20, Math.round(bpCount[id] ?? 1))),
      autoStart: bpStart[id] ?? true,
    });
    busy = null;
  }
</script>

<section class="panel-body">
  {#if company.blueprints.length || company.buildOrders.length}
    <div class="box">
      <h3>Baupläne</h3>
      <p class="muted small">
        Bestellt alle Teile auf einmal. Techniker bauen die Server nach der Lieferung selbst
        zusammen{#if assemblyHours}
          (ein Techniker braucht {fmt(assemblyHours)} h pro Server){/if}.
        {#if !technicians}<strong>Du hast noch keinen Techniker.</strong>{/if}
      </p>
      <ul class="shop">
        {#each company.blueprints as b (b.id)}
          <li class="bp">
            <div class="info">
              <strong>{b.name}</strong>
              <span class="muted">
                {cat.component(b.chassis).name}: {countBy(b.parts)
                  .map(([id, n]) => `${n > 1 ? `${n}× ` : ''}${cat.component(id).name}`)
                  .join(', ')}{#if b.modelId}, {cat.model(b.modelId)?.name}{/if}
              </span>
              <span class="muted">
                {eur(kitPrice(b))} pro Server, Lieferzeit {leadTime(b)} h
              </span>
            </div>
            <div class="buy wrap">
              <label class="visually-hidden" for="bpc-{b.id}">Anzahl Server {b.name}</label>
              <input
                id="bpc-{b.id}"
                class="qty"
                type="number"
                min="1"
                max="20"
                value={bpCount[b.id] ?? 1}
                oninput={(e) => (bpCount[b.id] = Number(e.currentTarget.value))}
              />
              {#if company.sites.length > 1}
                <label class="visually-hidden" for="bps-{b.id}">Standort für {b.name}</label>
                <select id="bps-{b.id}" bind:value={bpSite[b.id]}>
                  {#each company.sites as st (st.id)}
                    <option value={st.id}>{cat.site(st.type).name}</option>
                  {/each}
                </select>
              {/if}
              <label class="check">
                <input
                  type="checkbox"
                  checked={bpStart[b.id] ?? true}
                  onchange={(e) => (bpStart[b.id] = e.currentTarget.checked)}
                />
                einschalten
              </label>
              <button
                class="btn small primary"
                disabled={busy === b.id || !technicians}
                onclick={() => order(b.id)}
              >
                Bestellen ({eur(
                  kitPrice(b) * Math.max(1, Math.min(20, Math.round(bpCount[b.id] ?? 1))),
                )})
              </button>
              <button
                class="btn small"
                onclick={() => game.act({ type: 'deleteBlueprint', blueprintId: b.id })}
              >
                Löschen
              </button>
            </div>
          </li>
        {/each}
      </ul>
      {#if company.buildOrders.length}
        <h3>Bauaufträge</h3>
        <ul class="plain orders">
          {#each company.buildOrders as o (o.id)}
            <li>
              <span>
                <strong>{o.name}</strong> nach {siteName(o.siteId)}:
                <span class="muted">{orderState(o)}</span>
              </span>
              <button
                class="btn small"
                onclick={() => game.act({ type: 'cancelBuildOrder', orderId: o.id })}
              >
                Abbrechen
              </button>
            </li>
          {/each}
        </ul>
        <p class="muted small">Beim Abbrechen kommen gelieferte Teile ins Lager.</p>
      {/if}
    </div>
  {:else if company.phase >= 2}
    <p class="muted small">
      Tipp: Speichere einen fertigen Server im Reiter „Server“ als Bauplan. Dann kannst du ihn hier
      mehrfach bestellen, und Techniker bauen ihn zusammen.
    </p>
  {/if}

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

  {#if view.market.shock && view.market.shock.until > view.tick}
    <p class="note warn-text">
      Lieferengpass bis {gameTime(view.market.shock.until)}: längere Lieferzeiten, kaum Nachschub,
      höhere Preise.
    </p>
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
              Lager Händler: {m?.stock ?? 0}, Lieferzeit {deliveryHours(
                { market: view.market, tick: view.tick } as never,
                company,
                c.lead_time_hours,
              )} h{#if (m?.price ?? c.price) > c.price * 1.1}, <strong>knapp</strong> (Grundpreis
                {eur(c.price)}){/if}{#if c.available_from_phase > company.phase}, ab Phase {c.available_from_phase}{/if}
            </span>
          </div>
          <div class="buy">
            <span class="price">
              {eur((m?.price ?? c.price) * modMul(company, 'hardware_price'), 2)}
            </span>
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
              disabled={busy === c.id || !m?.stock || c.available_from_phase > company.phase}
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
  .wrap {
    flex-wrap: wrap;
    flex-shrink: 1;
  }
  .bp {
    flex-wrap: wrap;
    min-width: 0;
  }
  .bp .info {
    flex: 1 1 100%;
  }
  .check {
    display: flex;
    align-items: center;
    gap: var(--s1);
    font-size: var(--fs-small);
  }
  .orders li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--s2);
    padding: var(--s1) 0;
  }
  .small {
    font-size: var(--fs-small);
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
