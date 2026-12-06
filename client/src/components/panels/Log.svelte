<script lang="ts">
  import type { Game } from '../../lib/game.svelte.ts';
  import { gameTime, logText } from '../../lib/texts.ts';

  let { game }: { game: Game } = $props();
  const cat = $derived(game.joined!.catalog);
  const entries = $derived([...game.view!.company.log].reverse());
  const name = (id: string) => {
    try {
      return cat.component(id).name;
    } catch {
      return id;
    }
  };
</script>

<section class="panel-body">
  <ol class="log">
    {#each entries as e, i (i)}
      <li><span class="muted">{gameTime(e.tick)}</span> {logText(e.code, e.params, name)}</li>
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
