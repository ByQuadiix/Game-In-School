<script lang="ts">
  let { problems }: { problems: string[] } = $props();
</script>

{#if problems.length}
  <ul class="problems">
    {#each problems as p (p)}<li>{p}</li>{/each}
  </ul>
{/if}

<style>
  .problems {
    margin: 0;
    padding-left: var(--s5);
    font-size: var(--fs-small);
    color: var(--bad);
  }
</style>
