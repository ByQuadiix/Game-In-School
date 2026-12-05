<script lang="ts">
  import type { MeResponse } from '@ki-firma/shared';
  import { api, RequestError } from '../lib/api.ts';

  let { onlogin, notice }: { onlogin: (me: MeResponse) => void; notice?: string | null } = $props();

  let username = $state('');
  let password = $state('');
  let busy = $state(false);
  let error = $state<string | null>(null);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (!username.trim() || !password) {
      error = 'Gib Benutzername und Passwort ein.';
      return;
    }
    busy = true;
    error = null;
    try {
      onlogin(await api<MeResponse>('POST', '/api/login', { username, password }));
    } catch (err) {
      error = err instanceof RequestError ? err.message : 'Anmeldung fehlgeschlagen.';
      password = '';
    } finally {
      busy = false;
    }
  }
</script>

<form class="panel card" onsubmit={submit} novalidate>
  <h1>KI-Firma</h1>
  <p class="lead">Melde dich an, um deine Firma weiterzuführen.</p>

  {#if notice}<p class="notice" role="status">{notice}</p>{/if}

  <div class="field">
    <label for="username">Benutzername</label>
    <!-- svelte-ignore a11y_autofocus -->
    <input
      id="username"
      bind:value={username}
      autocomplete="username"
      autocapitalize="none"
      spellcheck="false"
      autofocus
    />
  </div>
  <div class="field">
    <label for="password">Passwort</label>
    <input id="password" type="password" bind:value={password} autocomplete="current-password" />
  </div>

  {#if error}<p class="error-box" role="alert">{error}</p>{/if}

  <button class="btn primary" type="submit" disabled={busy}>
    {busy ? 'Anmelden …' : 'Anmelden'}
  </button>
  <p class="foot">Kein Zugang? Accounts vergibt der Admin.</p>
</form>

<style>
  .card {
    display: grid;
    gap: var(--s4);
    width: min(360px, 100%);
    padding: var(--s6);
  }
  .lead,
  .foot {
    color: var(--ink-soft);
  }
  .foot {
    font-size: var(--fs-small);
  }
  .notice {
    padding: var(--s3);
    border-left: 3px solid var(--warn);
    background: #fbf3e6;
    border-radius: var(--radius-control);
  }
</style>
