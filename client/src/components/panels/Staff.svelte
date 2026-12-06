<script lang="ts">
  import type { StaffRole } from '@ki-firma/shared/config-schema';
  import { monthlySalaries, staffCount } from '@ki-firma/shared/sim';
  import type { Game } from '../../lib/game.svelte.ts';
  import { eur, fmt } from '../../lib/texts.ts';

  let { game }: { game: Game } = $props();
  const c = $derived(game.view!.company);
  const cat = $derived(game.joined!.catalog);
  const roles = $derived(cat.config.staff.roles);
  const total = $derived(monthlySalaries(c, cat));
  let busy = $state(false);

  async function set(role: StaffRole, count: number) {
    busy = true;
    await game.act({ type: 'setStaff', role, count: Math.max(0, count) });
    busy = false;
  }

  function effect(r: (typeof roles)[number], n: number): string {
    switch (r.id) {
      case 'researcher':
        return `+${fmt((r.fp_per_hour ?? 0) * n, 1)} Forschungspunkte pro Stunde`;
      case 'technician':
        return n
          ? `Reparaturen dauern ${fmt(Math.max(r.min_repair_share ?? 0.25, 1 / (1 + (r.repair_speed ?? 0) * n)) * 100)} % der Zeit`
          : 'Reparaturen dauern normal lang';
      case 'sales':
        return `Kunden wechseln ${fmt((r.share_shift_bonus ?? 0) * n * 100)} % schneller zu dir`;
      case 'support':
        return `Ruf +${fmt(Math.min(r.max_reputation_bonus ?? Infinity, (r.reputation_bonus ?? 0) * n))}`;
      case 'security':
        return 'Schutz vor Angriffen und Datenlecks';
    }
  }
</script>

<section class="panel-body">
  <div class="box">
    <h3>Personal</h3>
    <p class="muted">
      Du als Gründer forschst und schraubst selbst. Ab Phase 2 kannst du Leute einstellen. Gehälter
      werden laufend abgebucht.
    </p>
    <p>Gehälter pro Monat: <strong>{eur(total)}</strong></p>
  </div>

  {#each roles as r (r.id)}
    {@const n = staffCount(c, r.id)}
    {@const locked = r.from_phase > c.phase}
    <article class="box role">
      <header>
        <div>
          <strong>{r.name}</strong>
          <span class="muted small">{eur(r.salary_per_month)} pro Monat</span>
        </div>
        <div class="stepper" role="group" aria-label="{r.name}: Anzahl">
          <button
            class="icon-btn"
            aria-label="{r.name} entlassen"
            disabled={busy || n === 0}
            onclick={() => set(r.id, n - 1)}
          >
            −
          </button>
          <output aria-live="polite">{n}</output>
          <button
            class="icon-btn"
            aria-label="{r.name} einstellen"
            disabled={busy || locked}
            onclick={() => set(r.id, n + 1)}
          >
            +
          </button>
        </div>
      </header>
      <p class="muted small">{r.description}</p>
      <p class="small">{locked ? `Ab Phase ${r.from_phase}` : effect(r, n)}</p>
    </article>
  {/each}
</section>

<style>
  .role header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--s3);
  }
  .role header > div:first-child {
    display: grid;
  }
  .small {
    font-size: var(--fs-small);
  }
  .stepper {
    display: flex;
    align-items: center;
    gap: var(--s2);
  }
  .stepper .icon-btn {
    width: 32px;
    height: 32px;
    font-size: 18px;
    font-weight: 700;
  }
  .stepper .icon-btn:disabled {
    opacity: 0.4;
    cursor: default;
  }
  output {
    min-width: 24px;
    text-align: center;
    font-weight: 700;
  }
</style>
