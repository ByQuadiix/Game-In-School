<script lang="ts">
  import {
    checkPasswordPolicy,
    isValidUsername,
    PASSWORD_PROBLEM_TEXT,
    type AdminAccountRow,
  } from '@ki-firma/shared';
  import { onMount } from 'svelte';
  import { api, RequestError } from '../lib/api.ts';
  import { fmtDate, generatePassword } from '../lib/util.ts';

  let { toast }: { toast: (text: string) => void } = $props();

  let rows = $state<AdminAccountRow[]>([]);
  let loadError = $state<string | null>(null);

  // create form
  let showCreate = $state(false);
  let cUser = $state('');
  let cName = $state('');
  let cPass = $state(generatePassword());
  let cTouched = $state(false);
  let cError = $state<string | null>(null);
  let created = $state<{ username: string; password: string } | null>(null);

  // per-row panels
  let openRow = $state<{ id: number; kind: 'reset' | 'delete' } | null>(null);
  let rPass = $state('');
  let dConfirm = $state('');
  let rowError = $state<string | null>(null);

  const userProblem = $derived(
    cTouched && !isValidUsername(cUser) ? '3–20 Zeichen: a–z, 0–9, _ und -' : null,
  );
  const passProblems = $derived(
    cTouched ? checkPasswordPolicy(cPass).map((p) => PASSWORD_PROBLEM_TEXT[p]) : [],
  );

  async function load() {
    try {
      rows = await api<AdminAccountRow[]>('GET', '/api/accounts');
      loadError = null;
    } catch (err) {
      loadError = (err as Error).message;
    }
  }

  async function create(e: SubmitEvent) {
    e.preventDefault();
    cTouched = true;
    if (userProblem || passProblems.length) return;
    cError = null;
    try {
      const row = await api<AdminAccountRow>('POST', '/api/accounts', {
        username: cUser,
        displayName: cName || cUser,
        password: cPass,
      });
      created = { username: row.username, password: cPass };
      cUser = cName = '';
      cPass = generatePassword();
      cTouched = false;
      showCreate = false;
      await load();
    } catch (err) {
      cError = err instanceof RequestError ? err.message : 'Account konnte nicht angelegt werden.';
    }
  }

  function open(id: number, kind: 'reset' | 'delete') {
    openRow = openRow?.id === id && openRow.kind === kind ? null : { id, kind };
    rPass = generatePassword();
    dConfirm = '';
    rowError = null;
  }

  async function act(fn: () => Promise<unknown>, done: string) {
    rowError = null;
    try {
      await fn();
      toast(done);
      await load();
      return true;
    } catch (err) {
      rowError = err instanceof RequestError ? err.message : 'Aktion fehlgeschlagen.';
      if (!openRow) toast(rowError);
      return false;
    }
  }

  const resetPw = async (r: AdminAccountRow) => {
    const pw = rPass;
    if (
      await act(
        () => api('POST', `/api/accounts/${r.id}/reset-password`, { password: pw }),
        `Passwort von ${r.username} zurückgesetzt`,
      )
    ) {
      created = { username: r.username, password: pw };
      openRow = null;
    }
  };
  const toggleLock = (r: AdminAccountRow) =>
    act(
      () => api('POST', `/api/accounts/${r.id}/lock`, { locked: !r.isLocked }),
      r.isLocked ? `${r.username} entsperrt` : `${r.username} gesperrt und abgemeldet`,
    );
  const endSessions = (r: AdminAccountRow) =>
    act(
      () => api('POST', `/api/accounts/${r.id}/logout-all`, {}),
      `Alle Sitzungen von ${r.username} beendet`,
    );
  const remove = async (r: AdminAccountRow) => {
    if (await act(() => api('DELETE', `/api/accounts/${r.id}`), `${r.username} gelöscht`))
      openRow = null;
  };

  onMount(load);
</script>

<section class="view">
  <div class="head">
    <h2>Accounts</h2>
    <button
      class="btn primary"
      onclick={() => (showCreate = !showCreate)}
      aria-expanded={showCreate}
    >
      Account anlegen
    </button>
  </div>

  {#if created}
    <div class="panel handover" role="status">
      <p>
        Zugangsdaten für <strong>{created.username}</strong>: vorläufiges Passwort
        <code>{created.password}</code>. Gib sie persönlich weiter. Beim ersten Login muss ein
        eigenes Passwort gewählt werden.
      </p>
      <button class="btn small hide" onclick={() => (created = null)}>Ausblenden</button>
    </div>
  {/if}

  {#if showCreate}
    <form class="panel create" onsubmit={create} novalidate>
      <div class="field">
        <label for="c-user">Benutzername</label>
        <input
          id="c-user"
          bind:value={cUser}
          onblur={() => (cTouched = true)}
          aria-invalid={!!userProblem}
          autocomplete="off"
        />
        {#if userProblem}<span class="hint err">{userProblem}</span>{/if}
      </div>
      <div class="field">
        <label for="c-name">Anzeigename</label>
        <input id="c-name" bind:value={cName} placeholder="optional" autocomplete="off" />
      </div>
      <div class="field">
        <label for="c-pass">Vorläufiges Passwort</label>
        <div class="row">
          <input
            id="c-pass"
            bind:value={cPass}
            aria-invalid={passProblems.length > 0}
            autocomplete="off"
          />
          <button class="btn small" type="button" onclick={() => (cPass = generatePassword())}>
            Neu erzeugen
          </button>
        </div>
        {#each passProblems as p (p)}<span class="hint err">{p}</span>{/each}
      </div>
      {#if cError}<p class="error-box" role="alert">{cError}</p>{/if}
      <div class="row">
        <button class="btn primary" type="submit">Account anlegen</button>
        <button class="btn" type="button" onclick={() => (showCreate = false)}>Abbrechen</button>
      </div>
    </form>
  {/if}

  {#if loadError}<p class="error-box" role="alert">{loadError}</p>{/if}

  {#if rows.length === 0 && !loadError}
    <div class="panel empty">
      <p>Noch keine Spieler-Accounts. Lege den ersten an, damit jemand spielen kann.</p>
    </div>
  {:else}
    <div class="scroll">
      <table class="table">
        <thead>
          <tr>
            <th>Account</th><th>Status</th><th>Letzter Login</th><th>Sitzungen</th><th>
              <span class="visually-hidden">Aktionen</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {#each rows as r (r.id)}
            <tr>
              <td><strong>{r.username}</strong><br /><span class="muted">{r.displayName}</span></td>
              <td>
                <div class="badges">
                  {#if r.online}<span class="badge ok">online</span>{/if}
                  {#if r.isLocked}<span class="badge bad">gesperrt</span>{/if}
                  {#if r.lockedUntil}<span class="badge warn">
                      Fehlversuche, gesperrt bis {fmtDate(r.lockedUntil)}
                    </span>{/if}
                  {#if r.mustChangePassword}<span class="badge">Passwortwechsel offen</span>{/if}
                  {#if !r.online && !r.isLocked && !r.lockedUntil && !r.mustChangePassword}<span
                      class="muted"
                    >
                      aktiv
                    </span>{/if}
                </div>
              </td>
              <td>{fmtDate(r.lastLoginAt)}</td>
              <td>{r.activeSessions}</td>
              <td>
                <div class="actions">
                  <button class="btn small" onclick={() => open(r.id, 'reset')}>
                    Passwort zurücksetzen
                  </button>
                  <button class="btn small" onclick={() => toggleLock(r)}>
                    {r.isLocked ? 'Entsperren' : 'Sperren'}
                  </button>
                  <button
                    class="btn small"
                    onclick={() => endSessions(r)}
                    disabled={r.activeSessions === 0}
                  >
                    Abmelden
                  </button>
                  <button class="btn small danger" onclick={() => open(r.id, 'delete')}>
                    Löschen
                  </button>
                </div>
              </td>
            </tr>
            {#if openRow?.id === r.id}
              <tr class="sub">
                <td colspan="5">
                  {#if openRow.kind === 'reset'}
                    <form
                      class="inline"
                      onsubmit={(e) => {
                        e.preventDefault();
                        resetPw(r);
                      }}
                    >
                      <div class="field">
                        <label for="r-pass-{r.id}">
                          Neues vorläufiges Passwort für {r.username}
                        </label>
                        <div class="row">
                          <input id="r-pass-{r.id}" bind:value={rPass} autocomplete="off" />
                          <button
                            class="btn small"
                            type="button"
                            onclick={() => (rPass = generatePassword())}
                          >
                            Neu erzeugen
                          </button>
                        </div>
                        <span class="hint">
                          Beendet alle Sitzungen; beim nächsten Login muss ein eigenes Passwort
                          gewählt werden.
                        </span>
                      </div>
                      <div class="row">
                        <button class="btn primary small" type="submit">
                          Passwort zurücksetzen
                        </button>
                        <button class="btn small" type="button" onclick={() => (openRow = null)}>
                          Abbrechen
                        </button>
                      </div>
                    </form>
                  {:else}
                    <form
                      class="inline"
                      onsubmit={(e) => {
                        e.preventDefault();
                        if (dConfirm === r.username) remove(r);
                      }}
                    >
                      <div class="field">
                        <label for="d-confirm-{r.id}">Zum Löschen „{r.username}“ eintippen</label>
                        <input id="d-confirm-{r.id}" bind:value={dConfirm} autocomplete="off" />
                        <span class="hint">
                          Löscht den Account mit Sitzungen und Slots. Das lässt sich nicht
                          rückgängig machen.
                        </span>
                      </div>
                      <div class="row">
                        <button
                          class="btn small danger"
                          type="submit"
                          disabled={dConfirm !== r.username}
                        >
                          {r.username} löschen
                        </button>
                        <button class="btn small" type="button" onclick={() => (openRow = null)}>
                          Abbrechen
                        </button>
                      </div>
                    </form>
                  {/if}
                  {#if rowError}<p class="error-box" role="alert">{rowError}</p>{/if}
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
    justify-content: space-between;
    gap: var(--s4);
  }
  .create,
  .handover,
  .empty {
    display: grid;
    gap: var(--s4);
    padding: var(--s5);
    max-width: 560px;
  }
  .hide {
    justify-self: start;
  }
  .handover {
    max-width: none;
    border-left: 3px solid var(--ok);
  }
  code {
    padding: 0 var(--s1);
    background: #fff;
    border: 1px solid var(--panel-edge);
    border-radius: 4px;
    font-size: 1.05em;
  }
  .row {
    display: flex;
    gap: var(--s2);
    align-items: center;
    flex-wrap: wrap;
  }
  .row input {
    flex: 1;
    min-width: 160px;
  }
  .err {
    color: var(--bad);
  }
  .badges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s1);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s1);
    justify-content: flex-end;
  }
  .sub td {
    background: var(--panel);
  }
  .inline {
    display: grid;
    gap: var(--s3);
    max-width: 520px;
  }
</style>
