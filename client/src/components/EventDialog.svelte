<script lang="ts">
  import { eventOptions, type WorldState } from '@ki-firma/shared/sim';
  import { tick as nextTick } from 'svelte';
  import type { Game } from '../lib/game.svelte.ts';
  import { eur } from '../lib/texts.ts';

  let { game }: { game: Game } = $props();

  const view = $derived(game.view!);
  const cat = $derived(game.joined!.catalog);
  const active = $derived(view.company.events.active);
  const def = $derived(
    active ? cat.config.events.events.find((e) => e.id === active.eventId) : undefined,
  );
  // eventOptions only needs tick and settings from the world state.
  const options = $derived(
    active
      ? eventOptions(
          { tick: view.tick, settings: view.settings } as WorldState,
          view.company,
          cat,
          active,
        )
      : [],
  );
  const hoursLeft = $derived(active ? Math.max(0, active.deadline - view.tick) : 0);
  const defaultLabel = $derived.by(() => {
    if (!def) return '';
    const pick =
      def.default_option
        .map((id) => options.find((o) => o.option.id === id))
        .find((o) => o && o.allowed && o.affordable) ??
      options.find((o) => o.option.id === def.default_option.at(-1));
    return pick?.option.label ?? '';
  });
  const fill = (t: string) =>
    t
      .replaceAll('{site}', active?.params.site ?? 'Garage')
      .replaceAll('{server}', active?.params.server ?? 'einem Server')
      .replaceAll('{order}', active?.params.order ?? 'Bauauftrag')
      .replaceAll('{part}', active?.params.part ?? 'ein Teil')
      .replaceAll('{rival}', active?.params.rival ?? 'Ein Konkurrent');
  const text = $derived(fill(def?.text ?? ''));

  let busy = $state(false);
  let box = $state<HTMLElement | null>(null);

  async function choose(optionId: string) {
    if (!active) return;
    busy = true;
    await game.act({ type: 'chooseEventOption', instanceId: active.instanceId, optionId });
    busy = false;
  }

  // Move keyboard focus to the dialog when a new event appears.
  let shownFor = '';
  $effect(() => {
    const id = active?.instanceId ?? '';
    if (id && id !== shownFor) {
      shownFor = id;
      void nextTick().then(() =>
        box?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus(),
      );
    }
  });
</script>

{#if active && def}
  <div
    class="event panel"
    role="alertdialog"
    aria-labelledby="event-title"
    aria-describedby="event-text"
    bind:this={box}
  >
    <h2 id="event-title">{def.title}</h2>
    <p id="event-text">{text}</p>
    <ul class="options">
      {#each options as o (o.option.id)}
        {@const disabled = busy || !o.allowed || !o.affordable}
        <li>
          <button class="option" {disabled} onclick={() => choose(o.option.id)}>
            <span class="label">
              {o.option.label}
              {#if o.cost > 0}<span class="cost">{eur(o.cost)}</span>{/if}
            </span>
            {#if o.option.description}<span class="desc">{fill(o.option.description)}</span>{/if}
            {#if !o.allowed && o.option.requires_text}<span class="why">
                {o.option.requires_text}
              </span>
            {:else if !o.affordable}<span class="why">Dafür fehlt das Geld.</span>{/if}
          </button>
        </li>
      {/each}
    </ul>
    <p class="timer">
      Noch {hoursLeft}
      {hoursLeft === 1 ? 'Spielstunde' : 'Spielstunden'}, dann gilt: <strong>{defaultLabel}</strong>
    </p>
  </div>
{/if}

<style>
  .event {
    position: absolute;
    top: 60px;
    left: 50%;
    transform: translateX(-50%);
    width: min(520px, calc(100% - 32px));
    max-height: calc(100% - 80px);
    overflow-y: auto;
    padding: var(--s5);
    display: grid;
    gap: var(--s3);
    border-top: 4px solid var(--warn);
    z-index: 5;
  }
  .options {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--s2);
  }
  .option {
    display: grid;
    gap: var(--s1);
    width: 100%;
    padding: var(--s3);
    text-align: left;
    background: #fff;
    border: 1px solid var(--panel-edge);
    border-radius: var(--radius-control);
    font: inherit;
    cursor: pointer;
  }
  .option:hover:not(:disabled) {
    border-color: var(--led);
  }
  .option:focus-visible {
    outline: none;
    box-shadow: var(--focus);
  }
  .option:disabled {
    cursor: not-allowed;
    background: var(--panel);
    color: var(--ink-soft);
  }
  .label {
    display: flex;
    justify-content: space-between;
    gap: var(--s3);
    font-weight: 600;
  }
  .cost {
    white-space: nowrap;
  }
  .desc {
    font-size: var(--fs-small);
    color: var(--ink-soft);
  }
  .why {
    font-size: var(--fs-small);
    color: #9a6110;
  }
  .timer {
    font-size: var(--fs-small);
    color: var(--ink-soft);
  }
</style>
