<script lang="ts">
  import type { Game } from '../../lib/game.svelte.ts';
  import { gameTime, logNames, logText } from '../../lib/texts.ts';

  let { game }: { game: Game } = $props();
  const names = $derived(logNames(game.joined!.catalog));
  const entries = $derived([...game.view!.company.log].reverse());
</script>

<section class="panel-body">
  <ol class="log">
    {#each entries as e, i (i)}
      <li><span class="muted">{gameTime(e.tick)}</span> {logText(e.code, e.params, names)}</li>
    {/each}
  </ol>
</section>

<style>
  .log {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: var(--s2);
  }
  .log li {
    display: grid;
    font-size: var(--fs-small);
  }
</style>
