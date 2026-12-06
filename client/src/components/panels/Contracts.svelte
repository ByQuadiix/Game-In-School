<script lang="ts">
  import { serviceQualities, type Contract, type ContractOffer } from '@ki-firma/shared/sim';
  import type { Game } from '../../lib/game.svelte.ts';
  import { eur, fmt, gameTime } from '../../lib/texts.ts';

  let { game }: { game: Game } = $props();
  const view = $derived(game.view!);
  const cat = $derived(game.joined!.catalog);
  const c = $derived(view.company);
  const cfg = $derived(cat.config.contracts);
  const qualities = $derived(serviceQualities(c, cat, view.tick));
  const svcName = (id?: string) =>
    cat.config.customers.services.find((s) => s.id === id)?.name ?? '';
  const svcUnit = (id?: string) =>
    cat.config.customers.services.find((s) => s.id === id)?.unit ?? '';
  const unlocked = $derived(
    cfg.templates.some(
      (t) => !t.requires_research || c.research.completed.includes(t.requires_research),
    ),
  );
  const free = (svc?: string) => {
    const h = svc ? c.lastHour.byService?.[svc] : undefined;
    if (!h) return 0;
    const reserved = c.contracts.active
      .filter((x) => x.kind === 'service' && x.service === svc)
      .reduce((a, x) => a + (x.volume ?? 0), 0);
    return Math.max(0, h.capacity - reserved);
  };
  let busy = $state<string | null>(null);
  async function run(id: string, a: Parameters<Game['act']>[0]) {
    busy = id;
    await game.act(a);
    busy = null;
  }
  const pct = (v: number) => `${fmt(v * 100, 1)} %`;
  const days = (h: number) => fmt(Math.max(0, h) / 24, 1);
  const today = (x: Contract) => (x.dayNeed > 0 ? x.dayServed / x.dayNeed : 1);
  const warnOffer = (o: ContractOffer) =>
    o.kind === 'service' && (qualities[o.service!] ?? 0) < (o.minQuality ?? 0)
      ? `Deine Qualität für ${svcName(o.service)} reicht nicht (${fmt(qualities[o.service!] ?? 0)} von ${o.minQuality}).`
      : o.kind === 'service' && free(o.service) < (o.volume ?? 0)
        ? `Dir fehlt freie Kapazität: frei ${fmt(free(o.service), 2)} ${svcUnit(o.service)}/h.`
        : '';
</script>

<section class="panel-body">
  <div class="box">
    <h3>Verträge mit Großkunden</h3>
    {#if c.phase < 2}
      <p class="muted">Ab Phase 2.</p>
    {:else if !unlocked}
      <p class="muted">
        Erforsche „B1 SLA-Verträge“ (Dienst-Verträge) oder „M1 Fine-Tuning“ (Training für
        Firmenkunden). Dann kommen Angebote; mit Vertrieb öfter.
      </p>
    {:else}
      <p class="muted">
        Ein Dienst-Vertrag reserviert Kapazität gegen eine feste Gebühr pro Stunde. Wird an einem
        Tag weniger als die zugesagte Verfügbarkeit bedient, fällt eine Vertragsstrafe an und dein
        Ruf sinkt. Training für Firmenkunden nutzt Rechenleistung und wird bei Fertigstellung
        bezahlt.
      </p>
    {/if}
  </div>

  {#if c.contracts.offers.length}
    <div class="box">
      <h3>Angebote</h3>
      <ul class="list">
        {#each c.contracts.offers as o (o.id)}
          {@const warn = warnOffer(o)}
          <li>
            <div>
              <strong>{o.customer}</strong>: {o.name}
              {#if o.kind === 'service'}
                <p class="muted">
                  {svcName(o.service)}: {fmt(o.volume ?? 0, 2)}
                  {svcUnit(o.service)}/h für {o.days} Tage, Verfügbarkeit {pct(o.sla ?? 0)}, ab
                  Qualität {o.minQuality}.<br />
                  Gebühr {eur(o.feePerHour ?? 0, 2)} pro Stunde ({eur(
                    (o.feePerHour ?? 0) * 24 * 30,
                  )}
                  pro Monat). Strafe je verfehltem Tag {eur(o.penalty ?? 0)}.
                </p>
              {:else}
                <p class="muted">
                  {fmt(o.ceHours ?? 0)} CE-Stunden Training in {o.days} Tagen. Bezahlung {eur(
                    o.pay ?? 0,
                  )} bei Fertigstellung, Strafe {eur(o.penalty ?? 0)} bei Verspätung.
                </p>
              {/if}
              {#if warn}<p class="warn-text">{warn}</p>{/if}
              <p class="muted small">Gilt bis {gameTime(o.expiresAt)}</p>
            </div>
            <div class="actions">
              <button
                class="btn small primary"
                disabled={busy === o.id}
                onclick={() => run(o.id, { type: 'acceptContract', offerId: o.id })}
              >
                Annehmen
              </button>
              <button
                class="btn small"
                disabled={busy === o.id}
                onclick={() => run(o.id, { type: 'declineContract', offerId: o.id })}
              >
                Ablehnen
              </button>
            </div>
          </li>
        {/each}
      </ul>
    </div>
  {/if}

  {#if c.contracts.active.length}
    <div class="box">
      <h3>Laufende Verträge</h3>
      <ul class="list">
        {#each c.contracts.active as x (x.id)}
          <li>
            <div>
              <strong>{x.customer}</strong>: {x.name}
              {#if x.kind === 'service'}
                <p class="muted">
                  {svcName(x.service)}: {fmt(x.volume ?? 0, 2)}
                  {svcUnit(x.service)}/h, {eur(x.feePerHour ?? 0, 2)} pro Stunde, noch {days(
                    x.endsAt - view.tick,
                  )} Tage.
                </p>
                <p class:warn-text={today(x) < (x.sla ?? 0)} class="muted">
                  Heute bedient: {pct(today(x))} (zugesagt {pct(x.sla ?? 0)}){#if x.breaches},
                    bisher
                    {x.breaches}× verfehlt{/if}.
                </p>
              {:else}
                {@const done = (x.ceDone / (x.ceHours ?? 1)) * 100}
                <p class="muted">
                  Training: {fmt(x.ceDone)} von {fmt(x.ceHours ?? 0)} CE-h, noch {days(
                    x.endsAt - view.tick,
                  )} Tage. Bezahlung {eur(x.pay ?? 0)}.
                </p>
                <span class="bar"><span style:width="{Math.min(100, done)}%"></span></span>
              {/if}
            </div>
            <div class="actions">
              <button
                class="btn small danger"
                disabled={busy === x.id}
                onclick={() => run(x.id, { type: 'cancelContract', contractId: x.id })}
              >
                Kündigen ({eur(
                  x.kind === 'service'
                    ? (x.feePerHour ?? 0) * 24 * cfg.cancel_fee_days
                    : (x.penalty ?? 0),
                )})
              </button>
            </div>
          </li>
        {/each}
      </ul>
    </div>
  {:else if unlocked && c.phase >= 2 && !c.contracts.offers.length}
    <p class="muted">
      Gerade keine Angebote. Neue kommen im Schnitt alle {cfg.offer_every_days} Tage.
    </p>
  {/if}
</section>

<style>
  .list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--s3);
  }
  .list li {
    display: flex;
    justify-content: space-between;
    gap: var(--s3);
    padding-bottom: var(--s3);
    border-bottom: 1px solid var(--panel-edge);
  }
  .list li:last-child {
    border-bottom: 0;
    padding-bottom: 0;
  }
  .list p {
    margin: var(--s1) 0 0;
    font-size: var(--fs-small);
  }
  .actions {
    display: flex;
    flex-direction: column;
    gap: var(--s2);
    flex-shrink: 0;
  }
  .small {
    font-size: var(--fs-small);
  }
  .bar {
    display: block;
    height: 6px;
    margin-top: var(--s1);
    background: var(--panel-edge);
    border-radius: 3px;
    overflow: hidden;
  }
  .bar span {
    display: block;
    height: 100%;
    background: var(--led);
  }
</style>
