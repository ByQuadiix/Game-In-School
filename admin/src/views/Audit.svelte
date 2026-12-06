<script lang="ts">
  import type { AuditRow } from '@ki-firma/shared';
  import { onMount } from 'svelte';
  import { api } from '../lib/api.ts';
  import { fmtDate } from '../lib/util.ts';

  const PAGE = 50;
  const ACTIONS: Record<string, string> = {
    login: 'Spieler-Login',
    login_failed: 'Login fehlgeschlagen',
    logout: 'Spieler-Logout',
    password_changed: 'Passwort geändert',
    admin_login: 'Admin-Login',
    admin_login_failed: 'Admin-Login fehlgeschlagen',
    admin_logout: 'Admin-Logout',
    admin_password_changed: 'Admin-Passwort geändert',
    admin_created: 'Admin angelegt',
    admin_password_reset: 'Admin-Passwort gesetzt (CLI)',
    account_created: 'Account angelegt',
    account_locked: 'Account gesperrt',
    account_unlocked: 'Account entsperrt',
    account_password_reset: 'Passwort zurückgesetzt',
    account_sessions_ended: 'Sitzungen beendet',
    account_deleted: 'Account gelöscht',
    backup_created: 'Backup erstellt',
    world_created: 'Spiel gegründet',
    world_replaced: 'Spielstand ersetzt',
    world_deleted: 'Welt gelöscht',
    world_snapshot: 'Snapshot angelegt',
    world_restored: 'Spielstand wiederhergestellt',
    world_exported: 'Spielstand exportiert',
    world_event_triggered: 'Ereignis ausgelöst (Test)',
    config_reloaded: 'Konfiguration neu geladen',
  };
  const DETAILS: Record<string, string> = {
    invalid_credentials: 'Name oder Passwort falsch',
    temporarily_locked: 'vorübergehend gesperrt (Fehlversuche)',
    account_locked: 'Account ist gesperrt',
    rate_limited: 'zu viele Versuche',
  };
  const ACTORS: Record<string, string> = {
    account: 'Spieler',
    admin: 'Admin',
    system: 'System',
    anonymous: 'unbekannt',
  };

  let rows = $state<AuditRow[]>([]);
  let more = $state(false);
  let error = $state<string | null>(null);

  async function load(before?: number) {
    try {
      const page = await api<AuditRow[]>(
        'GET',
        `/api/audit?limit=${PAGE}${before ? `&before=${before}` : ''}`,
      );
      rows = before ? [...rows, ...page] : page;
      more = page.length === PAGE;
    } catch (err) {
      error = (err as Error).message;
    }
  }
  onMount(() => load());
</script>

<section class="view">
  <div class="head">
    <h2>Protokoll</h2>
    <button class="btn small" onclick={() => load()}>Aktualisieren</button>
  </div>
  {#if error}<p class="error-box" role="alert">{error}</p>{/if}
  <div class="scroll">
    <table class="table">
      <thead><tr><th>Zeit</th><th>Wer</th><th>Aktion</th><th>Ziel</th><th>IP</th></tr></thead>
      <tbody>
        {#each rows as r (r.id)}
          <tr class:failed={r.action.endsWith('_failed')}>
            <td class="when">{fmtDate(r.at)}</td>
            <td>{r.actorName ?? ACTORS[r.actorType] ?? r.actorType}</td>
            <td>
              {ACTIONS[r.action] ?? r.action}{#if r.detail}<br /><span class="muted">
                  {DETAILS[r.detail] ?? r.detail}
                </span>{/if}
            </td>
            <td>{r.target ?? ''}</td>
            <td class="muted">{r.ip ?? ''}</td>
          </tr>
        {/each}
      </tbody>
    </table>
  </div>
  {#if more}<button class="btn" onclick={() => load(rows.at(-1)?.id)}>
      Ältere Einträge laden
    </button>{/if}
</section>

<style>
  .view {
    display: grid;
    gap: var(--s4);
    justify-items: start;
  }
  .view > .scroll {
    width: 100%;
  }
  .head {
    display: flex;
    align-items: center;
    gap: var(--s4);
  }
  .when {
    white-space: nowrap;
  }
  .failed td:nth-child(3) {
    color: var(--bad);
  }
</style>
