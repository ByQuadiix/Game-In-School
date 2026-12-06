<script lang="ts">
  import type { Game } from '../lib/game.svelte.ts';
  import { TIPS } from '../lib/texts.ts';

  type Tab = 'sites' | 'servers' | 'shop' | 'service' | 'staff' | 'research' | 'overview' | 'log';
  let { game, ongo }: { game: Game; ongo: (tab: Tab) => void } = $props();

  const c = $derived(game.view!.company);
  const site = $derived(c.sites[0]!);
  const servers = $derived(site.racks.flatMap((r) => r.servers));
  const cat = $derived(game.joined!.catalog);
  const owned = $derived([
    ...c.inventory.map((i) => i.componentId),
    ...c.deliveries.map((d) => d.item.componentId),
  ]);

  const steps = $derived([
    {
      text: 'Teile für den ersten Server kaufen',
      hint: 'Gehäuse, 1–2 Grafikkarten, Prozessor, Arbeitsspeicher, SSD, Netzteil',
      tab: 'shop' as Tab,
      done: servers.length > 0 || owned.some((id) => cat.componentOf(id, 'chassis')),
    },
    {
      text: 'Gehäuse ins Rack einbauen',
      hint: 'sobald die Lieferung da ist',
      tab: 'servers' as Tab,
      done: servers.length > 0,
    },
    {
      text: 'Teile einsetzen und Server einschalten',
      hint: 'dann kommen die ersten Kunden',
      tab: 'servers' as Tab,
      done: servers.some((s) => s.on) || c.history.some((d) => d.servedMtok > 0),
    },
    {
      text: 'Einen eigenen Preis festlegen',
      hint: 'im Reiter Dienst',
      tab: 'service' as Tab,
      done: c.priceLog.filter((e) => (e.service ?? 'chat') === 'chat').length > 1,
    },
    {
      text: 'Erste Forschung starten',
      hint: 'zum Beispiel E1 Batching',
      tab: 'research' as Tab,
      done: !!c.research.active || c.research.completed.length > 0 || c.research.queue.length > 0,
    },
    {
      text: 'Die Garage ausbauen',
      hint: 'stärkerer Anschluss, Klimagerät, zweites Rack',
      tab: 'servers' as Tab,
      done: site.upgrades.length > 0 || site.pendingUpgrades.length > 0,
    },
  ]);
  const doneCount = $derived(steps.filter((s) => s.done).length);

  // Hidden per world, remembered in this browser.
  const key = $derived(`kif-onboarding-${game.joined!.worldId}`);
  let hidden = $state(false);
  let open = $state(true);
  $effect(() => {
    hidden = localStorage.getItem(key) === 'hidden';
  });
  function hide() {
    hidden = true;
    localStorage.setItem(key, 'hidden');
  }

  let tip = $state(Math.floor(Math.random() * TIPS.length));
</script>

{#if !hidden}
  <aside class="panel onboarding" aria-label="Erste Schritte">
    <header>
      <button class="title" onclick={() => (open = !open)} aria-expanded={open}>
        Erste Schritte <span class="count">{doneCount} von {steps.length}</span>
      </button>
      <button
        class="close"
        onclick={hide}
        aria-label="Erste Schritte ausblenden"
        title="Ausblenden"
      >
        ×
      </button>
    </header>
    {#if open}
      {#if doneCount === steps.length}
        <p class="done-all">
          Alles erledigt. Jetzt heißt es wachsen, bis die Garage zu klein wird.
        </p>
      {:else}
        <ol>
          {#each steps as s (s.text)}
            <li class:done={s.done}>
              <button onclick={() => ongo(s.tab)}>
                <span class="mark" aria-hidden="true">{s.done ? '✓' : ''}</span>
                <span><span class="text">{s.text}</span><span class="hint">{s.hint}</span></span>
              </button>
              {#if s.done}<span class="visually-hidden">erledigt</span>{/if}
            </li>
          {/each}
        </ol>
      {/if}
      <div class="tip">
        <strong>Wusstest du?</strong>
        <p>{TIPS[tip]}</p>
        <button class="link" onclick={() => (tip = (tip + 1) % TIPS.length)}>Nächster Tipp</button>
      </div>
    {/if}
  </aside>
{/if}

<style>
  .onboarding {
    position: absolute;
    left: var(--s4);
    bottom: var(--s4);
    width: min(330px, calc(100% - 32px));
    padding: var(--s3) var(--s4);
    display: grid;
    gap: var(--s2);
    z-index: 3;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .title,
  .close,
  .link,
  ol button {
    border: 0;
    background: none;
    font: inherit;
    cursor: pointer;
    padding: 0;
    color: inherit;
    text-align: left;
  }
  .title {
    font-weight: 700;
  }
  .count {
    font-weight: 400;
    color: var(--ink-soft);
    font-size: var(--fs-small);
    margin-left: var(--s2);
  }
  .close {
    font-size: 20px;
    line-height: 1;
    width: 28px;
    height: 28px;
    text-align: center;
    color: var(--ink-soft);
  }
  ol {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--s1);
  }
  ol button {
    display: flex;
    gap: var(--s2);
    align-items: flex-start;
    width: 100%;
    padding: var(--s1);
    border-radius: var(--radius-control);
  }
  ol button:hover {
    background: #fff;
  }
  .mark {
    flex: none;
    width: 18px;
    height: 18px;
    border: 2px solid var(--panel-edge);
    border-radius: 4px;
    display: grid;
    place-items: center;
    font-size: 12px;
    font-weight: 700;
    color: #fff;
    margin-top: 2px;
  }
  .done .mark {
    background: var(--ok);
    border-color: var(--ok);
  }
  .text {
    display: block;
    font-size: var(--fs-small);
    font-weight: 600;
  }
  .done .text {
    color: var(--ink-soft);
    text-decoration: line-through;
  }
  .hint {
    display: block;
    font-size: 12px;
    color: var(--ink-soft);
  }
  .tip {
    border-top: 1px solid var(--panel-edge);
    padding-top: var(--s2);
    font-size: var(--fs-small);
    display: grid;
    gap: var(--s1);
  }
  .link {
    color: var(--led);
    font-weight: 600;
    justify-self: start;
  }
  .done-all {
    font-size: var(--fs-small);
  }
  :focus-visible {
    outline: none;
    box-shadow: var(--focus);
  }
</style>
