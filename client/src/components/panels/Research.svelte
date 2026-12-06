<script lang="ts">
  import { fpPerHour, researchState, type WorldState } from '@ki-firma/shared/sim';
  import type { Game } from '../../lib/game.svelte.ts';
  import { fmt } from '../../lib/texts.ts';

  let { game }: { game: Game } = $props();
  const view = $derived(game.view!);
  const c = $derived(view.company);
  const cat = $derived(game.joined!.catalog);
  const nodes = $derived(cat.config.research.nodes);

  const BRANCH = {
    models: 'Modelle',
    efficiency: 'Effizienz',
    datacenter: 'RZ-Technik',
    hardware: 'Hardware',
    business: 'Business',
  } as const;
  const STATE_TEXT = {
    done: 'erforscht',
    active: 'läuft',
    queued: 'in der Warteschlange',
    available: 'verfügbar',
    locked: 'gesperrt',
    phase: 'später',
  } as const;

  const branches = $derived([...new Set(nodes.map((n) => n.branch))]);
  const maxTier = $derived(Math.max(...nodes.map((n) => n.tier)));
  const rate = $derived(fpPerHour({ settings: view.settings } as WorldState, c, cat));
  const job = $derived(c.research.active);
  const jobNode = $derived(job ? nodes.find((n) => n.id === job.nodeId) : undefined);

  // Grid rows: one block per branch; nodes of the same tier in a branch stack below each other.
  const slots = $derived.by(() => {
    const row = new Map<string, number>();
    const branchRow = new Map<string, number>();
    let r = 0;
    for (const b of branches) {
      branchRow.set(b, r);
      const perTier = new Map<number, number>();
      for (const n of nodes.filter((x) => x.branch === b)) {
        const k = perTier.get(n.tier) ?? 0;
        row.set(n.id, r + k);
        perTier.set(n.tier, k + 1);
      }
      r += Math.max(1, ...perTier.values());
    }
    return { row, branchRow, rows: r };
  });

  // Positions for the connector lines (grid cells: 200 x 120 units).
  const CELL_W = 200;
  const CELL_H = 120;
  const pos = (id: string) => {
    const n = nodes.find((x) => x.id === id)!;
    return { x: (n.tier - 1) * CELL_W, y: (slots.row.get(n.id) ?? 0) * CELL_H };
  };
  const links = $derived(
    nodes.flatMap((n) => n.requires.map((r) => ({ from: pos(r), to: pos(n.id) }))),
  );

  let reserve = $state<number | null>(null);
  const shownReserve = $derived(reserve ?? c.trainingReserve);
  async function setReserve(v: number) {
    reserve = v;
    await game.act({ type: 'setTrainingReserve', ratio: v });
    reserve = null;
  }

  const pct = (v: number, max: number) => `${Math.min(100, (v / max) * 100).toFixed(0)}%`;
</script>

<section class="panel-body">
  <div class="box">
    <h3>Forschung</h3>
    <p class="muted">
      {#if c.staff.researcher}Du und {c.staff.researcher} Forscher schafft{:else}Du forschst als
        Gründer selbst:{/if}
      {fmt(rate, 2)} Forschungspunkte pro Stunde. Ein Knoten nach dem anderen; weitere kommen in die Warteschlange.
    </p>
    {#if job && jobNode}
      {@const hoursDone = view.tick - job.startedAt}
      <div class="job">
        <strong>{jobNode.id} {jobNode.name}</strong>
        <div class="bar-row">
          <span>Forschungspunkte</span>
          <span class="bar"><span style:width={pct(job.fp, jobNode.cost_fp)}></span></span>
          <span>{fmt(job.fp)} / {fmt(jobNode.cost_fp)}</span>
        </div>
        <div class="bar-row">
          <span>Mindestdauer</span>
          <span class="bar">
            <span style:width={pct(hoursDone, jobNode.duration_days * 24)}></span>
          </span>
          <span>{fmt(hoursDone / 24, 1)} / {fmt(jobNode.duration_days)} Tage</span>
        </div>
        {#if jobNode.kind === 'training'}
          <div class="bar-row">
            <span>Trainingsrechenzeit</span>
            <span class="bar">
              <span style:width={pct(job.ceHours, jobNode.training_ce_hours)}></span>
            </span>
            <span>{fmt(job.ceHours)} / {fmt(jobNode.training_ce_hours)} CE-h</span>
          </div>
          <div class="field reserve">
            <label for="reserve">Rechenleistung fürs Training: {fmt(shownReserve * 100)} %</label>
            <input
              id="reserve"
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={shownReserve}
              onchange={(e) => setReserve(Number(e.currentTarget.value))}
            />
            <span class="hint">
              Diese Leistung fehlt deinen Kunden. Bei 0 % ruht das Training. Gerade: {fmt(
                c.lastHour.trainingCe,
                1,
              )} CE-h pro Stunde.
            </span>
          </div>
        {/if}
        <button
          class="btn small"
          onclick={() => game.act({ type: 'cancelResearch', nodeId: jobNode.id })}
        >
          Abbrechen
        </button>
      </div>
    {/if}
    <p class="muted small">
      Trainingsdaten: {fmt(c.dataPoints)} (entstehen aus bedienten Anfragen)
    </p>
  </div>

  <div class="tree-scroll">
    <div class="tree" style:--cols={maxTier} style:--rows={slots.rows}>
      <svg
        class="links"
        viewBox="0 0 {maxTier * CELL_W} {slots.rows * CELL_H}"
        preserveAspectRatio="none"
        aria-hidden="true"
      >
        {#each links as l, i (i)}
          <line
            x1={l.from.x + CELL_W * 0.9}
            y1={l.from.y + CELL_H / 2}
            x2={l.to.x + CELL_W * 0.1}
            y2={l.to.y + CELL_H / 2}
          />
        {/each}
      </svg>
      {#each branches as b, row (b)}
        <span class="branch" style:grid-row={(slots.branchRow.get(b) ?? row) + 1}>{BRANCH[b]}</span>
      {/each}
      {#each nodes as n (n.id)}
        {@const st = researchState(c, n)}
        {@const plannedAfter =
          st === 'locked' ? n.requires.filter((r) => !c.research.completed.includes(r)) : []}
        {@const canPlan =
          st === 'available' ||
          (st === 'locked' &&
            plannedAfter.every(
              (r) => c.research.queue.includes(r) || c.research.active?.nodeId === r,
            ))}
        <article
          class="node {st}"
          style:grid-row={(slots.row.get(n.id) ?? 0) + 1}
          style:grid-column={n.tier}
        >
          <header><strong>{n.id}</strong> {n.name}</header>
          <p class="desc">{n.description}</p>
          <p class="cost">
            {fmt(n.cost_fp)} FP, mind. {fmt(n.duration_days)} Tage{#if n.kind === 'training'}, {fmt(
                n.training_ce_hours,
              )} CE-h, {fmt(n.data_points)} Daten{/if}
          </p>
          {#each n.effects.filter((e) => e.type === 'own_model') as e, i (i)}
            {@const own = e.type === 'own_model' ? c.ownModels?.[e.model] : undefined}
            {#if own}<p class="result">Ergebnis: {own.name}, Qualität {own.quality}</p>{/if}
          {/each}
          {#if n.requires.length && st === 'locked'}<p class="cost">
              braucht {n.requires.join(', ')}
            </p>{/if}
          <footer>
            <span class="state">
              {st === 'locked' && canPlan
                ? `nach ${plannedAfter.join(', ')}`
                : st === 'phase'
                  ? `ab Phase ${n.from_phase}`
                  : STATE_TEXT[st]}
            </span>
            {#if canPlan}
              <button
                class="btn small primary"
                onclick={() => game.act({ type: 'startResearch', nodeId: n.id })}
              >
                {job ? 'Einreihen' : 'Erforschen'}
              </button>
            {:else if st === 'queued'}
              <button
                class="btn small"
                onclick={() => game.act({ type: 'cancelResearch', nodeId: n.id })}
              >
                Entfernen
              </button>
            {/if}
          </footer>
        </article>
      {/each}
    </div>
  </div>
</section>

<style>
  .job {
    display: grid;
    gap: var(--s2);
    margin-top: var(--s3);
    justify-items: start;
  }
  .bar-row {
    display: grid;
    grid-template-columns: 130px 1fr auto;
    gap: var(--s2);
    align-items: center;
    width: 100%;
    font-size: var(--fs-small);
  }
  .bar {
    height: 8px;
    background: var(--panel);
    border: 1px solid var(--panel-edge);
    border-radius: 4px;
    overflow: hidden;
  }
  .bar > span {
    display: block;
    height: 100%;
    background: var(--led);
  }
  .reserve {
    width: 100%;
  }
  .reserve input {
    width: 100%;
  }
  .small {
    font-size: var(--fs-small);
    margin-top: var(--s2);
  }
  .tree-scroll {
    overflow-x: auto;
    margin: 0 calc(-1 * var(--s2));
    padding: 0 var(--s2) var(--s2);
  }
  .tree {
    position: relative;
    display: grid;
    grid-template-columns: repeat(var(--cols), minmax(150px, 1fr));
    grid-template-rows: repeat(var(--rows), auto);
    gap: var(--s4) var(--s3);
    padding-top: var(--s4);
  }
  .links {
    position: absolute;
    inset: var(--s4) 0 0 0;
    width: 100%;
    height: calc(100% - var(--s4));
    pointer-events: none;
  }
  .links line {
    stroke: var(--ink-soft);
    stroke-width: 2;
    vector-effect: non-scaling-stroke;
  }
  .branch {
    position: absolute;
    left: 0;
    margin-top: -18px;
    font-size: var(--fs-small);
    color: var(--ink-soft);
    font-weight: 600;
  }
  .node {
    position: relative;
    display: grid;
    gap: var(--s1);
    padding: var(--s3);
    background: #fff;
    border: 1px solid var(--panel-edge);
    border-radius: var(--radius-panel);
    font-size: var(--fs-small);
    margin-top: var(--s4);
  }
  .node header {
    font-size: var(--fs-body);
  }
  .node.done {
    border-color: var(--ok);
    background: #eef8f2;
  }
  .node.active {
    border-color: var(--led);
    box-shadow: inset 0 0 0 1px var(--led);
  }
  /* Fade the content, not the card: the connector lines stay hidden behind it. */
  .node.locked > * {
    opacity: 0.7;
  }
  .node.phase > * {
    opacity: 0.5;
  }
  .result {
    font-weight: 600;
  }
  .desc,
  .cost {
    color: var(--ink-soft);
  }
  footer {
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: var(--s2);
    margin-top: var(--s1);
  }
  .state {
    font-weight: 600;
  }
  .done .state {
    color: var(--ok);
  }
</style>
