<script lang="ts">
  // Small SVG chart: one y-axis, recessive grid, 2px lines or bars, direct end
  // labels, legend for 2+ series, crosshair tooltip (mouse and arrow keys).
  import type { Series } from '../lib/chart.ts';

  let {
    title,
    series,
    labels,
    format,
    kind = 'line',
    height = 150,
  }: {
    title: string;
    series: Series[];
    labels: string[];
    format: (v: number) => string;
    kind?: 'line' | 'bar';
    height?: number;
  } = $props();

  let width = $state(360);
  let hover = $state<number | null>(null);

  const n = $derived(labels.length);
  const showEndLabels = $derived(kind === 'line' && series.length > 1);
  const M = $derived({ l: 52, r: showEndLabels ? 78 : 10, t: 8, b: 20 });
  const plotW = $derived(Math.max(10, width - M.l - M.r));
  const plotH = $derived(height - M.t - M.b);

  const domain = $derived.by(() => {
    const all = series.flatMap((s) =>
      s.values.filter((v): v is number => v !== null && Number.isFinite(v)),
    );
    // Bars need the zero line; lines span their data (with a little room).
    let lo = kind === 'bar' ? Math.min(0, ...all) : Math.min(...all);
    let hi = kind === 'bar' ? Math.max(0, ...all) : Math.max(...all);
    if (kind === 'line' && lo >= 0 && lo < (hi - lo) * 0.5) lo = 0; // close to zero: show zero
    if (hi === lo) {
      hi = lo + Math.max(1, Math.abs(lo) * 0.1);
      lo = lo - Math.max(1, Math.abs(lo) * 0.1);
    }
    // Nice step for 3-4 grid lines.
    const raw = (hi - lo) / 3;
    const mag = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
    lo = Math.floor(lo / step) * step;
    hi = Math.ceil(hi / step) * step;
    const ticks: number[] = [];
    for (let v = lo; v <= hi + step / 2; v += step) ticks.push(+v.toFixed(10));
    return { lo, hi, ticks };
  });

  const x = (i: number) =>
    M.l + (n <= 1 ? plotW / 2 : kind === 'bar' ? ((i + 0.5) / n) * plotW : (i / (n - 1)) * plotW);
  const y = (v: number) => M.t + plotH - ((v - domain.lo) / (domain.hi - domain.lo)) * plotH;

  function path(values: (number | null)[]): string {
    let d = '';
    let pen = false;
    values.forEach((v, i) => {
      if (v === null || !Number.isFinite(v)) {
        pen = false;
        return;
      }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
      pen = true;
    });
    return d;
  }

  const lastIndex = (values: (number | null)[]) => {
    for (let i = values.length - 1; i >= 0; i--) if (values[i] !== null) return i;
    return -1;
  };

  // End labels: spread apart so they never overlap.
  const endLabels = $derived.by(() => {
    if (!showEndLabels) return [];
    const items = series
      .map((s) => ({ s, i: lastIndex(s.values) }))
      .filter((e) => e.i >= 0)
      .map((e) => ({
        name: e.s.name,
        color: e.s.reference ? '#8a909c' : e.s.color,
        dashed: !!e.s.dashed,
        y: y(e.s.values[e.i]!),
      }))
      .sort((a, b) => a.y - b.y);
    for (let k = 1; k < items.length; k++)
      items[k]!.y = Math.max(items[k]!.y, items[k - 1]!.y + 13);
    return items;
  });

  const barW = $derived(Math.max(1, (plotW / Math.max(1, n)) * 0.7));

  function onmove(e: PointerEvent) {
    const rect = (e.currentTarget as SVGElement).getBoundingClientRect();
    const px = e.clientX - rect.left;
    const i =
      kind === 'bar'
        ? Math.floor(((px - M.l) / plotW) * n)
        : Math.round(((px - M.l) / plotW) * (n - 1));
    hover = n ? Math.max(0, Math.min(n - 1, i)) : null;
  }
  function onkey(e: KeyboardEvent) {
    if (!n) return;
    if (e.key === 'ArrowLeft') hover = Math.max(0, (hover ?? n) - 1);
    else if (e.key === 'ArrowRight') hover = Math.min(n - 1, (hover ?? -1) + 1);
    else if (e.key === 'Escape') hover = null;
    else return;
    e.preventDefault();
  }
  const valueText = $derived.by(() => {
    const i = hover ?? n - 1;
    if (i < 0) return '';
    return `${labels[i]}: ${series.map((s) => `${s.name} ${s.values[i] == null ? '–' : format(s.values[i]!)}`).join(', ')}`;
  });
  const tipLeft = $derived(hover === null ? 0 : Math.min(Math.max(x(hover) - 70, 0), width - 150));
</script>

<figure class="chart">
  <figcaption>{title}</figcaption>
  {#if series.length > 1}
    <ul class="legend">
      {#each series as s (s.name)}
        <li>
          <svg width="18" height="8" aria-hidden="true">
            <line
              x1="1"
              y1="4"
              x2="17"
              y2="4"
              stroke={s.reference ? '#8a909c' : s.color}
              stroke-width="2"
              stroke-dasharray={s.dashed || s.reference ? '4 3' : undefined}
            />
          </svg>
          {s.name}
        </li>
      {/each}
    </ul>
  {/if}
  <div class="plot" bind:clientWidth={width}>
    {#if n === 0}
      <p class="empty">Nach dem ersten vollen Spieltag erscheint hier der Verlauf.</p>
    {:else}
      <svg
        {width}
        {height}
        role="slider"
        tabindex="0"
        aria-label="{title}. Mit den Pfeiltasten durch die Tage gehen."
        aria-valuemin={1}
        aria-valuemax={n}
        aria-valuenow={(hover ?? n - 1) + 1}
        aria-valuetext={valueText}
        onpointermove={onmove}
        onpointerleave={() => (hover = null)}
        onkeydown={onkey}
        onblur={() => (hover = null)}
      >
        {#each domain.ticks as t (t)}
          <line class="grid" class:zero={t === 0} x1={M.l} x2={M.l + plotW} y1={y(t)} y2={y(t)} />
          <text class="axis" x={M.l - 6} y={y(t) + 4} text-anchor="end">{format(t)}</text>
        {/each}
        {#each [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i) as i (i)}
          <text
            class="axis"
            x={x(i)}
            y={height - 4}
            text-anchor={i === 0 && n > 1 ? 'start' : i === n - 1 && n > 1 ? 'end' : 'middle'}
          >
            {labels[i]}
          </text>
        {/each}

        {#if kind === 'bar'}
          {#each series[0]?.values ?? [] as v, i (i)}
            {#if v !== null}
              {@const top = Math.min(y(v), y(0))}
              {@const h = Math.max(1, Math.abs(y(v) - y(0)))}
              <rect
                x={x(i) - barW / 2}
                y={top}
                width={barW}
                height={h}
                rx={Math.min(2, barW / 2)}
                fill={series[0]!.color}
                opacity={hover === null || hover === i ? 1 : 0.55}
              />
            {/if}
          {/each}
        {:else}
          {#each series as s (s.name)}
            <path
              d={path(s.values)}
              fill="none"
              stroke={s.reference ? '#8a909c' : s.color}
              stroke-width="2"
              stroke-linejoin="round"
              stroke-linecap="round"
              stroke-dasharray={s.dashed || s.reference ? '5 4' : undefined}
            />
          {/each}
        {/if}

        {#each endLabels as l (l.name)}
          <text class="end" x={M.l + plotW + 6} y={l.y + 4}>{l.name}</text>
        {/each}

        {#if hover !== null}
          <line class="cross" x1={x(hover)} x2={x(hover)} y1={M.t} y2={M.t + plotH} />
          {#if kind === 'line'}
            {#each series as s (s.name)}
              {@const v = s.values[hover]}
              {#if v !== null && v !== undefined}
                <circle
                  cx={x(hover)}
                  cy={y(v)}
                  r="4"
                  fill={s.reference ? '#8a909c' : s.color}
                  stroke="#fff"
                  stroke-width="2"
                />
              {/if}
            {/each}
          {/if}
        {/if}
      </svg>
      {#if hover !== null}
        <div class="tip" style:left="{tipLeft}px" role="status">
          <strong>{labels[hover]}</strong>
          {#each series as s (s.name)}
            {@const v = s.values[hover]}
            <span>
              <i style:background={s.reference ? '#8a909c' : s.color}></i>{s.name}: {v === null ||
              v === undefined
                ? '–'
                : format(v)}
            </span>
          {/each}
        </div>
      {/if}
    {/if}
  </div>
</figure>

<style>
  .chart {
    margin: 0;
    display: grid;
    gap: var(--s2);
  }
  figcaption {
    font-weight: 600;
  }
  .legend {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s1) var(--s4);
    margin: 0;
    padding: 0;
    list-style: none;
    font-size: var(--fs-small);
    color: var(--ink-soft);
  }
  .legend li {
    display: flex;
    align-items: center;
    gap: var(--s1);
  }
  .plot {
    position: relative;
    min-width: 0;
  }
  .plot svg {
    display: block;
  }
  svg:focus-visible {
    outline: none;
    box-shadow: var(--focus);
    border-radius: 4px;
  }
  .grid {
    stroke: #e3e6eb;
    stroke-width: 1;
  }
  .grid.zero {
    stroke: #b9bec8;
  }
  .axis {
    font-size: 11px;
    fill: var(--ink-soft);
  }
  .end {
    font-size: 11px;
    fill: var(--ink);
  }
  .cross {
    stroke: var(--ink-soft);
    stroke-width: 1;
  }
  .tip {
    position: absolute;
    top: 0;
    display: grid;
    gap: 2px;
    min-width: 140px;
    padding: var(--s2) var(--s3);
    background: #fff;
    border: 1px solid var(--panel-edge);
    border-radius: var(--radius-control);
    box-shadow: 0 4px 12px rgb(34 38 46 / 0.12);
    font-size: var(--fs-small);
    pointer-events: none;
  }
  .tip i {
    display: inline-block;
    width: 8px;
    height: 8px;
    border-radius: 50%;
    margin-right: var(--s1);
  }
  .empty {
    color: var(--ink-soft);
    font-size: var(--fs-small);
  }
</style>
