<script lang="ts">
  import { checkPasswordPolicy, PASSWORD_PROBLEM_TEXT, type MeResponse } from '@ki-firma/shared';
  import { api, RequestError } from '../lib/api.ts';
  import PasswordProblems from './PasswordProblems.svelte';

  let {
    me,
    ondone,
    onlogout,
  }: { me: MeResponse; ondone: (me: MeResponse) => void; onlogout: () => void } = $props();

  let current = $state('');
  let next = $state('');
  let repeat = $state('');
  let touched = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let serverProblems = $state<string[]>([]);

  let problems = $derived(
    touched ? checkPasswordPolicy(next).map((p) => PASSWORD_PROBLEM_TEXT[p]) : [],
  );
  let mismatch = $derived(repeat.length > 0 && repeat !== next);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    touched = true;
    if (checkPasswordPolicy(next).length || mismatch || !current || !repeat) {
      error = !repeat ? 'Wiederhole das neue Passwort.' : null;
      return;
    }
    busy = true;
    error = null;
    serverProblems = [];
    try {
      ondone(
        await api<MeResponse>('POST', '/api/password', {
          currentPassword: current,
          newPassword: next,
        }),
      );
    } catch (err) {
      if (err instanceof RequestError) {
        error = err.message;
        serverProblems = err.body.problems ?? [];
      } else error = 'Passwort konnte nicht geändert werden.';
    } finally {
      busy = false;
    }
  }
</script>

<form class="panel card" onsubmit={submit} novalidate>
  <h1>Eigenes Passwort festlegen</h1>
  <p class="lead">
    Hallo {me.displayName}! Dein Account wurde mit einem vorläufigen Passwort angelegt. Wähle jetzt
    ein eigenes.
  </p>

  <div class="field">
    <label for="current">Vorläufiges Passwort</label>
    <input id="current" type="password" bind:value={current} autocomplete="current-password" />
  </div>
  <div class="field">
    <label for="next">Neues Passwort</label>
    <input
      id="next"
      type="password"
      bind:value={next}
      onblur={() => (touched = true)}
      aria-invalid={problems.length > 0}
      aria-describedby="next-hint"
      autocomplete="new-password"
    />
    <span class="hint" id="next-hint">Mindestens 8 Zeichen, mit Ziffer und Sonderzeichen.</span>
    <PasswordProblems {problems} />
  </div>
  <div class="field">
    <label for="repeat">Neues Passwort wiederholen</label>
    <input
      id="repeat"
      type="password"
      bind:value={repeat}
      aria-invalid={mismatch}
      autocomplete="new-password"
    />
    {#if mismatch}<PasswordProblems problems={['Die Passwörter stimmen nicht überein']} />{/if}
  </div>

  {#if error}
    <div class="error-box" role="alert">
      {error}
      {#if serverProblems.length}<ul>
          {#each serverProblems as p (p)}<li>{p}</li>{/each}
        </ul>{/if}
    </div>
  {/if}

  <div class="actions">
    <button class="btn primary" type="submit" disabled={busy}>Passwort ändern</button>
    <button class="btn" type="button" onclick={onlogout}>Abmelden</button>
  </div>
</form>

<style>
  .card {
    display: grid;
    gap: var(--s4);
    width: min(400px, 100%);
    padding: var(--s6);
  }
  .lead {
    color: var(--ink-soft);
  }
  .actions {
    display: flex;
    gap: var(--s2);
  }
</style>
