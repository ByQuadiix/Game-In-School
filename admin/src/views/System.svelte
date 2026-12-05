<script lang="ts">
  import { checkPasswordPolicy, PASSWORD_PROBLEM_TEXT } from '@ki-firma/shared';
  import { onMount } from 'svelte';
  import { api, RequestError } from '../lib/api.ts';

  let { toast }: { toast: (text: string) => void } = $props();

  interface SystemInfo {
    configHash: string;
    configOverrides: string[];
    onlinePlayers: number;
    nodeVersion: string;
    uptimeSeconds: number;
  }
  let info = $state<SystemInfo | null>(null);
  let current = $state('');
  let next = $state('');
  let touched = $state(false);
  let error = $state<string | null>(null);
  const problems = $derived(
    touched ? checkPasswordPolicy(next).map((p) => PASSWORD_PROBLEM_TEXT[p]) : [],
  );

  onMount(async () => {
    info = await api<SystemInfo>('GET', '/api/system');
  });

  const uptime = (s: number) => `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;

  async function change(e: SubmitEvent) {
    e.preventDefault();
    touched = true;
    if (problems.length || !current) return;
    error = null;
    try {
      await api('POST', '/api/password', { currentPassword: current, newPassword: next });
      current = next = '';
      touched = false;
      toast('Admin-Passwort geändert');
    } catch (err) {
      error = err instanceof RequestError ? err.message : 'Passwort konnte nicht geändert werden.';
    }
  }
</script>

<section class="view">
  <h2>System</h2>
  {#if info}
    <dl class="panel facts">
      <dt>Spieler online</dt>
      <dd>{info.onlinePlayers}</dd>
      <dt>Laufzeit</dt>
      <dd>{uptime(info.uptimeSeconds)}</dd>
      <dt>Node.js</dt>
      <dd>{info.nodeVersion}</dd>
      <dt>Konfiguration</dt>
      <dd>{info.configHash}</dd>
      <dt>Konfig-Overrides</dt>
      <dd>{info.configOverrides.length ? info.configOverrides.join(', ') : 'keine'}</dd>
    </dl>
  {/if}

  <form class="panel pw" onsubmit={change} novalidate>
    <h3>Eigenes Admin-Passwort ändern</h3>
    <div class="field">
      <label for="a-cur">Aktuelles Passwort</label>
      <input id="a-cur" type="password" bind:value={current} autocomplete="current-password" />
    </div>
    <div class="field">
      <label for="a-new">Neues Passwort</label>
      <input
        id="a-new"
        type="password"
        bind:value={next}
        onblur={() => (touched = true)}
        aria-invalid={problems.length > 0}
        autocomplete="new-password"
      />
      {#each problems as p (p)}<span class="hint err">{p}</span>{/each}
    </div>
    {#if error}<p class="error-box" role="alert">{error}</p>{/if}
    <button class="btn primary" type="submit">Passwort ändern</button>
  </form>
</section>

<style>
  .view {
    display: grid;
    gap: var(--s4);
    max-width: 560px;
  }
  .facts {
    display: grid;
    grid-template-columns: max-content 1fr;
    gap: var(--s2) var(--s5);
    margin: 0;
    padding: var(--s5);
  }
  dt {
    color: var(--ink-soft);
  }
  dd {
    margin: 0;
  }
  .pw {
    display: grid;
    gap: var(--s4);
    padding: var(--s5);
  }
  .err {
    color: var(--bad);
  }
</style>
