<script lang="ts">
  import { onMount } from 'svelte';
  import { api, RequestError } from './lib/api.ts';
  import Accounts from './views/Accounts.svelte';
  import Audit from './views/Audit.svelte';
  import System from './views/System.svelte';
  import Worlds from './views/Worlds.svelte';

  type Tab = 'accounts' | 'worlds' | 'audit' | 'system';
  const TABS: { id: Tab; label: string }[] = [
    { id: 'accounts', label: 'Accounts' },
    { id: 'worlds', label: 'Welten' },
    { id: 'audit', label: 'Protokoll' },
    { id: 'system', label: 'System' },
  ];

  let admin = $state<{ username: string } | null>(null);
  let checked = $state(false);
  let tab = $state<Tab>((location.hash.slice(1) as Tab) || 'accounts');
  let username = $state('');
  let password = $state('');
  let error = $state<string | null>(null);
  let toastText = $state<string | null>(null);
  let toastTimer: ReturnType<typeof setTimeout>;

  function toast(text: string) {
    toastText = text;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => (toastText = null), 3500);
  }

  function go(t: Tab) {
    tab = t;
    history.replaceState(null, '', `#${t}`);
  }

  async function login(e: SubmitEvent) {
    e.preventDefault();
    error = null;
    try {
      admin = await api('POST', '/api/login', { username, password });
      password = '';
    } catch (err) {
      error = err instanceof RequestError ? err.message : 'Anmeldung fehlgeschlagen.';
    }
  }

  async function logout() {
    await api('POST', '/api/logout', {}).catch(() => {});
    admin = null;
  }

  // Session expired while working: back to the login form.
  window.addEventListener('admin-session-ended', () => {
    if (admin) {
      admin = null;
      error = 'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.';
    }
  });

  onMount(async () => {
    try {
      admin = await api('GET', '/api/me');
    } catch {
      admin = null;
    }
    checked = true;
  });
</script>

{#if checked && !admin}
  <main class="login-wrap">
    <form class="panel login" onsubmit={login} novalidate>
      <h1>KI-Firma Admin</h1>
      <div class="field">
        <label for="u">Admin-Name</label>
        <input id="u" bind:value={username} autocomplete="username" autocapitalize="none" />
      </div>
      <div class="field">
        <label for="p">Passwort</label>
        <input id="p" type="password" bind:value={password} autocomplete="current-password" />
      </div>
      {#if error}<p class="error-box" role="alert">{error}</p>{/if}
      <button class="btn primary" type="submit">Anmelden</button>
      <p class="muted small">Den ersten Admin legst du per CLI im Container an.</p>
    </form>
  </main>
{:else if admin}
  <div class="shell">
    <header class="top">
      <strong>KI-Firma Admin</strong>
      <nav aria-label="Bereiche">
        {#each TABS as t (t.id)}
          <button
            class="tab"
            aria-current={tab === t.id ? 'page' : undefined}
            onclick={() => go(t.id)}
          >
            {t.label}
          </button>
        {/each}
      </nav>
      <span class="muted">{admin.username}</span>
      <button class="btn small" onclick={logout}>Abmelden</button>
    </header>
    <main class="content">
      {#if tab === 'accounts'}<Accounts {toast} />
      {:else if tab === 'worlds'}<Worlds {toast} />
      {:else if tab === 'audit'}<Audit />
      {:else}<System {toast} />{/if}
    </main>
  </div>
{/if}

{#if toastText}<div class="toast" role="status">{toastText}</div>{/if}

<style>
  .login-wrap {
    display: grid;
    place-items: center;
    min-height: 100%;
    padding: var(--s4);
  }
  .login {
    display: grid;
    gap: var(--s4);
    width: min(340px, 100%);
    padding: var(--s6);
  }
  .small {
    font-size: var(--fs-small);
  }
  .top {
    display: flex;
    align-items: center;
    gap: var(--s4);
    flex-wrap: wrap;
    padding: var(--s2) var(--s5);
    background: var(--panel);
    border-bottom: 1px solid var(--panel-edge);
  }
  nav {
    display: flex;
    gap: var(--s1);
    margin-right: auto;
  }
  .tab {
    min-height: 40px;
    padding: 0 var(--s3);
    border: 0;
    border-bottom: 3px solid transparent;
    background: none;
    font-weight: 600;
    color: var(--ink-soft);
    cursor: pointer;
  }
  .tab[aria-current='page'] {
    color: var(--ink);
    border-bottom-color: var(--led);
  }
  .tab:focus-visible {
    outline: none;
    box-shadow: var(--focus);
  }
  .content {
    padding: var(--s5);
    max-width: 1200px;
  }
</style>
