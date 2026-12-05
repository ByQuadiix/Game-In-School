<script lang="ts">
  import type { AdminWorldRow } from '@ki-firma/shared';
  import { onMount } from 'svelte';
  import { api } from '../lib/api.ts';
  import { fmtDate } from '../lib/util.ts';

  let rows = $state<AdminWorldRow[] | null>(null);
  let error = $state<string | null>(null);
  onMount(async () => {
    try {
      rows = await api<AdminWorldRow[]>('GET', '/api/worlds');
    } catch (err) {
      error = (err as Error).message;
    }
  });
</script>

<section class="view">
  <h2>Welten</h2>
  {#if error}<p class="error-box" role="alert">{error}</p>{/if}
  {#if rows && rows.length === 0}
    <div class="panel empty">
      <p>
        Noch keine Welten. Sie entstehen, sobald Spieler ein neues Spiel starten (ab Meilenstein
        M2).
      </p>
      <p class="muted">Snapshots anlegen, wiederherstellen und exportieren kommt mit M2.</p>
    </div>
  {:else if rows}
    <div class="scroll">
      <table class="table">
        <thead>
          <tr>
            <th>Welt</th><th>Besitzer</th><th>Art</th><th>Schwierigkeit</th><th>Status</th><th>
              Spielstunde
            </th><th>Spielstände</th><th>Geändert</th>
          </tr>
        </thead>
        <tbody>
          {#each rows as w (w.id)}
            <tr>
              <td>{w.name}</td><td>{w.ownerUsername ?? '–'}</td><td>
                {w.mode === 'shared' ? 'geteilt' : 'privat'}
              </td>
              <td>{w.difficulty}</td><td>{w.status}</td><td>{w.gameTick}</td><td>{w.saves}</td><td>
                {fmtDate(w.updatedAt)}
              </td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
  {/if}
</section>

<style>
  .view {
    display: grid;
    gap: var(--s4);
  }
  .empty {
    display: grid;
    gap: var(--s2);
    padding: var(--s5);
    max-width: 560px;
  }
</style>
