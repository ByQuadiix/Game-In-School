<script lang="ts">
  import {
    defaultModel,
    modelChoices,
    modelName,
    modMul,
    serverCapacity,
    serverService,
    serverStats,
    siteMaxPowerW,
    siteSpec,
    wallPowerW,
    type Server,
  } from '@ki-firma/shared/sim';
  import type { Game } from '../../lib/game.svelte.ts';
  import { eur, fmt, gameTime, LIMIT_TEXT, SERVER_PROBLEM, STATUS_TEXT } from '../../lib/texts.ts';

  let { game, siteId }: { game: Game; siteId: string } = $props();

  const view = $derived(game.view!);
  const cat = $derived(game.joined!.catalog);
  const site = $derived(view.company.sites.find((x) => x.id === siteId) ?? view.company.sites[0]!);
  const colo = $derived(cat.site(site.type).colocation ?? null);
  // Every rack of the company, for "move to ...".
  const allRacks = $derived(
    view.company.sites.flatMap((st) =>
      st.racks.map((r, i) => ({ id: r.id, label: `${cat.site(st.type).name}, Rack ${i + 1}` })),
    ),
  );
  let moveTo = $state<Record<string, string>>({});
  let bpName = $state<Record<string, string>>({});
  let bpSaved = $state<Record<string, string>>({});
  const siteDef = $derived(cat.site(site.type));
  const spec = $derived(siteSpec(site, cat));
  const idle = $derived(cat.config.economy.server_rules.idle_power_ratio);
  const company = $derived(view.company);

  const heOf = (srv: Server) =>
    cat.componentOf(srv.chassis.componentId, 'chassis')?.height_units ?? 0;
  const racks = $derived(
    site.racks.map((r, i) => ({
      rack: r,
      no: i + 1,
      used: r.servers.reduce((sum, x) => sum + heOf(x), 0),
    })),
  );
  const servers = $derived(site.racks.flatMap((r) => r.servers));
  // Big halls: the list is split into pages (hundreds of cards would make every update slow).
  const PAGE = 24;
  let page = $state(0);
  const pages = $derived(Math.max(1, Math.ceil(servers.length / PAGE)));
  const shown = $derived(
    servers.slice(Math.min(page, pages - 1) * PAGE, (Math.min(page, pages - 1) + 1) * PAGE),
  );
  const maxKw = $derived(siteMaxPowerW(site, cat) / 1000);
  const chassisInStock = $derived(
    view.company.inventory.filter((i) => cat.componentOf(i.componentId, 'chassis')),
  );
  const partsInStock = $derived(
    view.company.inventory.filter((i) => !cat.componentOf(i.componentId, 'chassis')),
  );

  let pick = $state<Record<string, string>>({});
  let open = $state<string | null>(null);

  const t = $derived(siteDef.thermal);
  const overloaded = $derived(maxKw > spec.powerKw);
  const tempState = $derived(
    site.temperatureC >= t.critical_c ? 'bad' : site.temperatureC >= t.throttle_c ? 'warn' : 'ok',
  );

  function details(s: Server) {
    const st = serverStats(s, cat);
    const vramMul = modMul(company, 'vram_need');
    const modelId =
      s.modelId ?? defaultModel(cat, company, view.tick, st.vramGb, vramMul)?.id ?? null;
    const cap = serverCapacity(
      { ...s, on: true, modelId },
      st,
      cat,
      modMul(company, 'ce'),
      vramMul,
    );
    const svc = serverService({ ...s, modelId }, cat);
    const unit = cat.config.customers.services.find((x) => x.id === svc)?.unit ?? 'Mio. Token';
    const choices = modelChoices(cat, company, view.tick, st.vramGb, vramMul);
    return { st, cap, unit, svc, maxW: wallPowerW(st, 1, idle), choices };
  }

  /** Into the first rack with enough free height units. */
  async function assemble() {
    const item = chassisInStock[0];
    if (!item) return;
    const he = cat.componentOf(item.componentId, 'chassis')?.height_units ?? 0;
    const target = racks.find((r) => r.rack.heightUnits - r.used >= he) ?? racks[0];
    if (target)
      await game.act({ type: 'assembleServer', chassisItemId: item.id, rackId: target.rack.id });
  }

  // ---- upgrades ----
  const upgrades = $derived(
    siteDef.upgrades.map((u) => {
      const pending = site.pendingUpgrades.find((p) => p.id === u.id);
      const built = site.upgrades.includes(u.id);
      const missing =
        u.requires_upgrade && !site.upgrades.includes(u.requires_upgrade)
          ? `braucht „${siteDef.upgrades.find((x) => x.id === u.requires_upgrade)?.name}“`
          : u.requires_research && !company.research.completed.includes(u.requires_research)
            ? `braucht Forschung ${u.requires_research}`
            : null;
      return { u, pending, built, missing };
    }),
  );
</script>

<section class="panel-body">
  <div class="box room">
    <h3>{siteDef.name}</h3>
    {#if (site.readyAt ?? 0) > view.tick}
      <p class="warn-text">
        Im Bau, fertig {gameTime(site.readyAt!)}. Erst dann kannst du Server einbauen und ausbauen.
      </p>
    {/if}
    <dl class="facts">
      <dt>Strom jetzt</dt>
      <dd>{fmt(site.loadKw, 2)} kW von {fmt(spec.powerKw, 1)} kW</dd>
      <dt>Strom bei Volllast</dt>
      <dd class:warn={maxKw > spec.powerKw * 0.85} class:bad={overloaded}>
        {fmt(maxKw, 2)} kW
      </dd>
      <dt>Temperatur</dt>
      <dd class={tempState}>
        {fmt(site.temperatureC, 1)} °C <span class="muted">(drosselt ab {t.throttle_c} °C)</span>
      </dd>
      <dt>Kühlung</dt>
      <dd>{fmt(spec.coolingKw, 1)} kW</dd>
      {#if racks.length > 4 && !colo}
        <!-- Halls: one line instead of dozens of racks. -->
        <dt>Racks</dt>
        <dd>
          {racks.length} Racks, {racks.filter((r) => r.used > 0).length} belegt, {fmt(
            racks.reduce((a, r) => a + r.used, 0),
          )} von {fmt(racks.reduce((a, r) => a + r.rack.heightUnits, 0))} HE
        </dd>
      {/if}
      {#each racks.length > 4 && !colo ? [] : racks as r (r.rack.id)}
        <dt>Rack {r.no}</dt>
        <dd>
          {r.used} von {r.rack.heightUnits} HE belegt
          {#if colo && r.used === 0}
            <button
              class="link"
              onclick={() => game.act({ type: 'returnRack', siteId: site.id, rackId: r.rack.id })}
            >
              zurückgeben
            </button>
          {/if}
        </dd>
      {/each}
    </dl>
    {#if site.fuseBlown}
      <p class="bad">Sicherung durchgebrannt, alle Server sind aus.</p>
      <div class="row">
        <button
          class="btn small primary"
          onclick={() => game.act({ type: 'replaceFuse', siteId: site.id })}
        >
          Sicherung ersetzen ({fmt(siteDef.fuse_replacement_cost)} €)
        </button>
      </div>
    {:else if overloaded && !colo}
      <p class="bad">
        Bei Volllast reicht der Anschluss nicht. Die Sicherung wird gleich rausfliegen!
      </p>
    {/if}
    {#if colo}
      <p class="muted small">
        Kühlung stellt der Anbieter. Strom: {fmt(colo.rack_power_kw)} kW pro gemietetem Rack; darüber
        hinaus lassen sich keine Server einschalten.
      </p>
      <div class="row">
        <button
          class="btn small"
          disabled={site.racks.length >= colo.max_racks}
          onclick={() => game.act({ type: 'rentRack', siteId: site.id })}
        >
          Rack mieten ({eur(colo.rack_rent_per_month)}/Monat)
        </button>
        <span class="muted small">{site.racks.length} von {colo.max_racks}</span>
      </div>
    {/if}
    <div class="row">
      <button
        class="btn small primary"
        onclick={assemble}
        disabled={!chassisInStock.length || racks.length === 0}
      >
        Gehäuse ins Rack einbauen
      </button>
      {#if !chassisInStock.length}<span class="muted">
          Kein Gehäuse im Lager. Kaufe eins im Einkauf.
        </span>{/if}
    </div>
  </div>

  {#if upgrades.length}
    <div class="box" id="upgrades">
      <h3>{siteDef.name} ausbauen</h3>
      <ul class="upgrades">
        {#each upgrades as x (x.u.id)}
          <li>
            <div class="info">
              <strong>{x.u.name}</strong>
              <span class="muted">{x.u.description}</span>
              {#if x.missing && !x.built}<span class="muted">{x.missing}</span>{/if}
            </div>
            {#if x.built}
              <span class="done">gebaut</span>
            {:else if x.pending}
              <span class="muted">fertig {gameTime(x.pending.readyAt)}</span>
            {:else}
              <button
                class="btn small"
                disabled={!!x.missing || company.money < x.u.cost}
                onclick={() => game.act({ type: 'buyUpgrade', siteId: site.id, upgradeId: x.u.id })}
              >
                {eur(x.u.cost)}
              </button>
            {/if}
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  {#if servers.length === 0}
    <p class="muted">
      Noch kein Server. So geht es los: Gehäuse, 1–2 Grafikkarten, Prozessor, Arbeitsspeicher, SSD
      und Netzteil kaufen, Gehäuse ins Rack einbauen, Teile einsetzen, einschalten.
    </p>
  {/if}

  {#if pages > 1}
    <nav class="pager" aria-label="Seiten der Serverliste">
      <button class="btn small" disabled={page <= 0} onclick={() => (page = Math.max(0, page - 1))}>
        Zurück
      </button>
      <span class="muted small">
        Server {Math.min(page, pages - 1) * PAGE + 1}–{Math.min(
          servers.length,
          (Math.min(page, pages - 1) + 1) * PAGE,
        )}
        von {servers.length}
      </span>
      <button
        class="btn small"
        disabled={page >= pages - 1}
        onclick={() => (page = Math.min(pages - 1, page + 1))}
      >
        Weiter
      </button>
    </nav>
  {/if}
  {#each shown as s (s.id)}
    {@const d = details(s)}
    <article class="box server" data-status={s.status}>
      <header class="server-head">
        <button
          class="link"
          onclick={() => (open = open === s.id ? null : s.id)}
          aria-expanded={open === s.id}
        >
          <strong>{s.name}</strong>
        </button>
        <span class="badge {s.status}">{STATUS_TEXT[s.status]}</span>
        <button
          class="btn small {s.on ? '' : 'primary'}"
          onclick={() => game.act({ type: 'setServerPower', serverId: s.id, on: !s.on })}
        >
          {s.on ? 'Ausschalten' : 'Einschalten'}
        </button>
      </header>
      <p class="muted">
        {cat.component(s.chassis.componentId).name}, {fmt(d.st.ce, 1)} CE, {fmt(d.st.vramGb)} GB Grafikspeicher,
        max. {fmt(d.maxW)} W{#if s.modelId}, {modelName(cat, company, s.modelId)}: {fmt(d.cap, 2)}
          {d.unit}/h{/if}
      </p>
      {#if d.st.problems.length}
        <p class="warn-text">Fehlt: {d.st.problems.map((p) => SERVER_PROBLEM[p]).join(', ')}</p>
      {/if}
      {#each d.st.limits as l (l)}<p class="warn-text">{LIMIT_TEXT[l]}</p>{/each}
      {#if !d.st.problems.length && d.choices.length > 1}
        <div class="row">
          <label for="model-{s.id}">Modell und Dienst</label>
          <select
            id="model-{s.id}"
            value={s.modelId ? `${s.modelId}|${d.svc}` : ''}
            onchange={(e) => {
              const [modelId, service] = e.currentTarget.value.split('|');
              if (modelId)
                game.act({
                  type: 'assignModel',
                  serverId: s.id,
                  modelId,
                  service: service as 'chat' | 'code' | 'image',
                });
            }}
          >
            {#if !s.modelId}<option value="">automatisch beim Einschalten</option>{/if}
            {#each d.choices as ch (ch.model.id + ch.service)}
              <option value="{ch.model.id}|{ch.service}" disabled={!ch.fits}>
                {modelName(cat, company, ch.model.id)} für {cat.config.customers.services.find(
                  (x) => x.id === ch.service,
                )?.name}, Qualität {ch.quality}{ch.fits
                  ? ''
                  : ` (braucht ${fmt(ch.model.vram_gb * modMul(company, 'vram_need'))} GB)`}
              </option>
            {/each}
          </select>
        </div>
      {/if}

      {#if open === s.id || !s.on}
        <ul class="parts">
          {#each s.parts as p (p.id)}
            <li>
              {cat.component(p.componentId).name}
              <button
                class="btn small"
                disabled={s.on}
                onclick={() => game.act({ type: 'removePart', serverId: s.id, itemId: p.id })}
              >
                Ausbauen
              </button>
            </li>
          {/each}
        </ul>
        {#if !s.on}
          <div class="row">
            <label class="visually-hidden" for="pick-{s.id}">Teil zum Einbauen</label>
            <select id="pick-{s.id}" bind:value={pick[s.id]} disabled={!partsInStock.length}>
              <option value="">
                {partsInStock.length ? 'Teil aus dem Lager wählen' : 'Lager ist leer'}
              </option>
              {#each partsInStock as i (i.id)}<option value={i.id}>
                  {cat.component(i.componentId).name}
                </option>{/each}
            </select>
            <button
              class="btn small"
              disabled={!pick[s.id]}
              onclick={async () => {
                const itemId = pick[s.id];
                if (itemId && (await game.act({ type: 'installPart', serverId: s.id, itemId })).ok)
                  pick[s.id] = '';
              }}
            >
              Einbauen
            </button>
            {#if allRacks.length > 1}
              <label class="visually-hidden" for="move-{s.id}">Umziehen nach</label>
              <select id="move-{s.id}" bind:value={moveTo[s.id]}>
                <option value="">Umziehen nach …</option>
                {#each allRacks.filter((r) => !site.racks
                      .find((x) => x.id === r.id)
                      ?.servers.includes(s)) as r (r.id)}
                  <option value={r.id}>{r.label}</option>
                {/each}
              </select>
              <button
                class="btn small"
                disabled={!moveTo[s.id]}
                onclick={async () => {
                  const toRackId = moveTo[s.id];
                  if (
                    toRackId &&
                    (await game.act({ type: 'moveServer', serverId: s.id, toRackId })).ok
                  )
                    moveTo[s.id] = '';
                }}
              >
                Umziehen
              </button>
            {/if}
            {#if s.parts.length === 0}
              <button
                class="btn small danger"
                onclick={() => game.act({ type: 'dismantleServer', serverId: s.id })}
              >
                Gehäuse ausbauen
              </button>
            {/if}
          </div>
        {/if}
        {#if company.phase >= 2 && !d.st.problems.length}
          <div class="row">
            <label class="visually-hidden" for="bp-{s.id}">Name des Bauplans</label>
            <input
              id="bp-{s.id}"
              class="bp-name"
              maxlength="30"
              placeholder="z. B. Standard"
              bind:value={bpName[s.id]}
            />
            <button
              class="btn small"
              onclick={async () => {
                const name =
                  (bpName[s.id] ?? '').trim() || `Bauplan ${company.blueprints.length + 1}`;
                if ((await game.act({ type: 'saveBlueprint', serverId: s.id, name })).ok) {
                  bpName[s.id] = '';
                  bpSaved[s.id] = name;
                }
              }}
            >
              Als Bauplan speichern
            </button>
          </div>
          {#if bpSaved[s.id]}
            <p class="muted small">
              Bauplan „{bpSaved[s.id]}“ gespeichert. Bestellen kannst du ihn im Reiter Einkauf.
            </p>
          {/if}
        {/if}
      {/if}
    </article>
  {/each}
</section>

<style>
  .pager {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--s2);
    margin: 0 0 var(--s3);
  }
  .bp-name {
    min-height: 32px;
    width: 160px;
    padding: 0 var(--s2);
    border: 1px solid var(--panel-edge);
    border-radius: var(--radius-control);
  }
  .facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: var(--s1) var(--s4);
    margin: 0 0 var(--s3);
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
  .bad {
    color: var(--bad);
    font-weight: 600;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--s2);
  }
  .server {
    display: grid;
    gap: var(--s2);
  }
  .server-head {
    display: flex;
    align-items: center;
    gap: var(--s2);
  }
  .server-head .link {
    margin-right: auto;
  }
  .link {
    border: 0;
    background: none;
    padding: 0;
    cursor: pointer;
    font: inherit;
    text-align: left;
  }
  .link:focus-visible {
    outline: none;
    box-shadow: var(--focus);
  }
  .badge {
    padding: 0 var(--s2);
    border-radius: 999px;
    font-size: var(--fs-small);
    font-weight: 600;
    border: 1px solid var(--panel-edge);
  }
  .badge.running {
    color: var(--ok);
    border-color: currentColor;
  }
  .badge.throttled {
    color: #9a6110;
    border-color: var(--warn);
  }
  .badge.overheated {
    color: var(--bad);
    border-color: currentColor;
  }
  .parts {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--s1);
  }
  .parts li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--s2);
  }
  select {
    min-height: 32px;
    border: 1px solid var(--panel-edge);
    border-radius: var(--radius-control);
    background: #fff;
    max-width: 220px;
  }
  .small {
    font-size: var(--fs-small);
  }
  dd .link {
    margin-left: var(--s2);
    color: var(--led);
    font-size: var(--fs-small);
  }
  .upgrades {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--s2);
  }
  .upgrades li {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--s3);
    padding-bottom: var(--s2);
    border-bottom: 1px solid var(--panel-edge);
  }
  .upgrades .info {
    display: grid;
    font-size: var(--fs-small);
  }
  .upgrades .info strong {
    font-size: var(--fs-body);
  }
  .done {
    color: var(--ok);
    font-weight: 600;
    white-space: nowrap;
  }
  .warn-text {
    color: #9a6110;
    font-size: var(--fs-small);
  }
</style>
