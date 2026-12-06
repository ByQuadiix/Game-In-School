<script lang="ts">
  import type { AdminSaveRow, AdminWorldRow } from '@ki-firma/shared';
  import { onMount } from 'svelte';
  import { api, RequestError } from '../lib/api.ts';
  import { fmtDate } from '../lib/util.ts';

  let { toast }: { toast: (text: string) => void } = $props();

  let rows = $state<AdminWorldRow[] | null>(null);
  let error = $state<string | null>(null);
  let open = $state<string | null>(null);
  let saves = $state<AdminSaveRow[]>([]);
  let note = $state('');
  let confirmDelete = $state('');
  let confirmRestore = $state<number | null>(null);
  let busy = $state(false);
  let events = $state<{ id: string; title: string }[]>([]);
  let eventId = $state('');

  const KIND = { autosave: 'Autosave', manual: 'Manuell', admin: 'Admin' } as const;
  const day = (tick: number) =>
    `Tag ${Math.floor(tick / 24) + 1}, ${String(tick % 24).padStart(2, '0')}:00`;

  async function load() {
    try {
      rows = await api<AdminWorldRow[]>('GET', '/api/worlds');
      error = null;
    } catch (err) {
      error = (err as Error).message;
    }
  }

  async function toggle(id: string) {
    open = open === id ? null : id;
    note = '';
    confirmDelete = '';
    confirmRestore = null;
    if (open) saves = await api<AdminSaveRow[]>('GET', `/api/worlds/${id}/saves`);
  }

  async function run(fn: () => Promise<unknown>, done: string) {
    busy = true;
    try {
      await fn();
      toast(done);
      await load();
      if (open) saves = await api<AdminSaveRow[]>('GET', `/api/worlds/${open}/saves`);
    } catch (err) {
      toast(err instanceof RequestError ? err.message : 'Aktion fehlgeschlagen.');
    } finally {
      busy = false;
    }
  }

  const snapshot = (w: AdminWorldRow) =>
    run(
      () => api('POST', `/api/worlds/${w.id}/snapshot`, note.trim() ? { note: note.trim() } : {}),
      'Snapshot angelegt',
    );
  const restore = (w: AdminWorldRow, saveId: number) =>
    run(async () => {
      await api('POST', `/api/worlds/${w.id}/restore`, { saveId });
      confirmRestore = null;
    }, `Spielstand #${saveId} wiederhergestellt`);
  const remove = (w: AdminWorldRow) =>
    run(async () => {
      await api('DELETE', `/api/worlds/${w.id}`);
      open = null;
    }, `Welt „${w.name}“ gelöscht`);

  const trigger = (w: AdminWorldRow) =>
    run(() => api('POST', `/api/worlds/${w.id}/event`, { eventId }), 'Ereignis ausgelöst');

  onMount(async () => {
    await load();
    events = await api<{ id: string; title: string }[]>('GET', '/api/events').catch(() => []);
    eventId = events[0]?.id ?? '';
  });
</script>

<section class="view">
  <div class="head">
    <h2>Welten</h2>
    <button class="btn small" onclick={load}>Aktualisieren</button>
  </div>
  {#if error}<p class="error-box" role="alert">{error}</p>{/if}
  {#if rows && rows.length === 0}
    <div class="panel empty">
      <p>Noch keine Welten. Sie entstehen, sobald Spieler in einem Slot ein neues Spiel starten.</p>
    </div>
  {:else if rows}
    <div class="scroll">
      <table class="table">
        <thead>
          <tr>
            <th>Firma</th><th>Spieler</th><th>Schwierigkeit</th><th>Spielzeit</th><th>
              Status
            </th><th>Gespeichert</th><th><span class="visually-hidden">Aktionen</span></th>
          </tr>
        </thead>
        <tbody>
          {#each rows as w (w.id)}
            <tr>
              <td>
                <strong>{w.name}</strong><br /><span class="muted">
                  {w.mode === 'shared' ? 'geteilt' : 'privat'}
                </span>
              </td>
              <td>{w.ownerUsername ?? '–'}</td>
              <td>{w.difficulty}</td>
              <td>{day(w.gameTick)}</td>
              <td>
                <div class="badges">
                  {#if w.active}<span class="badge ok">läuft</span>{:else}<span class="muted">
                      pausiert
                    </span>{/if}
                  {#if w.configOutdated}<span
                      class="badge warn"
                      title="Mit anderer Balancing-Konfiguration angelegt"
                    >
                      Konfig geändert
                    </span>{/if}
                </div>
              </td>
              <td>{fmtDate(w.updatedAt)}<br /><span class="muted">{w.saves} Spielstände</span></td>
              <td>
                <button
                  class="btn small"
                  onclick={() => toggle(w.id)}
                  aria-expanded={open === w.id}
                >
                  Spielstände
                </button>
              </td>
            </tr>
            {#if open === w.id}
              <tr class="sub">
                <td colspan="7">
                  <div class="detail">
                    <form
                      class="row"
                      onsubmit={(e) => {
                        e.preventDefault();
                        snapshot(w);
                      }}
                    >
                      <div class="field grow">
                        <label for="note-{w.id}">Notiz für den Snapshot</label>
                        <input
                          id="note-{w.id}"
                          bind:value={note}
                          placeholder="optional"
                          maxlength="200"
                        />
                      </div>
                      <button class="btn small primary" type="submit" disabled={busy}>
                        Snapshot anlegen
                      </button>
                    </form>

                    <table class="table inner">
                      <thead>
                        <tr>
                          <th>#</th><th>Art</th><th>Spielzeit</th><th>Gespeichert</th><th>
                            Notiz
                          </th><th><span class="visually-hidden">Aktionen</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {#each saves as s (s.id)}
                          <tr>
                            <td>{s.id}</td>
                            <td>{KIND[s.kind]}</td>
                            <td>{day(s.gameTick)}</td>
                            <td>{fmtDate(s.createdAt)}</td>
                            <td>{s.note ?? ''}</td>
                            <td>
                              <div class="actions">
                                <a
                                  class="btn small"
                                  href="/api/worlds/{w.id}/saves/{s.id}/export"
                                  download
                                >
                                  Export
                                </a>
                                {#if confirmRestore === s.id}
                                  <button
                                    class="btn small danger"
                                    disabled={busy}
                                    onclick={() => restore(w, s.id)}
                                  >
                                    Jetzt wiederherstellen
                                  </button>
                                  <button class="btn small" onclick={() => (confirmRestore = null)}>
                                    Abbrechen
                                  </button>
                                {:else}
                                  <button class="btn small" onclick={() => (confirmRestore = s.id)}>
                                    Wiederherstellen
                                  </button>
                                {/if}
                              </div>
                            </td>
                          </tr>
                        {/each}
                      </tbody>
                    </table>
                    {#if confirmRestore !== null && w.active}
                      <p class="muted">
                        Der Spieler wird dabei zur Spielstand-Auswahl zurückgeschickt und kann
                        sofort weiterspielen.
                      </p>
                    {/if}

                    {#if w.active && events.length}
                      <form
                        class="row"
                        onsubmit={(e) => {
                          e.preventDefault();
                          trigger(w);
                        }}
                      >
                        <div class="field grow">
                          <label for="ev-{w.id}">Ereignis zum Testen auslösen</label>
                          <select id="ev-{w.id}" bind:value={eventId}>
                            {#each events as ev (ev.id)}<option value={ev.id}>
                                {ev.title}
                              </option>{/each}
                          </select>
                        </div>
                        <button class="btn small" type="submit" disabled={busy}>Auslösen</button>
                      </form>
                    {/if}

                    <form
                      class="row"
                      onsubmit={(e) => {
                        e.preventDefault();
                        if (confirmDelete === w.name) remove(w);
                      }}
                    >
                      <div class="field grow">
                        <label for="del-{w.id}">Zum Löschen der Welt „{w.name}“ eintippen</label>
                        <input id="del-{w.id}" bind:value={confirmDelete} autocomplete="off" />
                      </div>
                      <button
                        class="btn small danger"
                        type="submit"
                        disabled={busy || confirmDelete !== w.name}
                      >
                        Welt löschen
                      </button>
                    </form>
                  </div>
                </td>
              </tr>
            {/if}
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
  .head {
    display: flex;
    align-items: center;
    gap: var(--s4);
  }
  .empty {
    padding: var(--s5);
    max-width: 560px;
  }
  .badges,
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s1);
  }
  .sub > td {
    background: var(--panel);
  }
  .detail {
    display: grid;
    gap: var(--s4);
  }
  .row {
    display: flex;
    align-items: flex-end;
    gap: var(--s2);
    flex-wrap: wrap;
  }
  .grow {
    flex: 1;
    min-width: 220px;
    max-width: 420px;
  }
  select {
    min-height: 40px;
    border: 1px solid var(--panel-edge);
    border-radius: var(--radius-control);
    background: #fff;
  }
  .inner {
    font-size: var(--fs-small);
  }
  a.btn {
    text-decoration: none;
    color: inherit;
  }
</style>
