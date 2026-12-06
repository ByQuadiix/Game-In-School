<script lang="ts">
  import { CloseCode, type MeResponse } from '@ki-firma/shared';
  import { onMount } from 'svelte';
  import ChangePassword from './components/ChangePassword.svelte';
  import GameView from './components/GameView.svelte';
  import Lobby from './components/Lobby.svelte';
  import Login from './components/Login.svelte';
  import { Game } from './lib/game.svelte.ts';
  import { GameConnection } from './net/connection.svelte.ts';
  import SceneView from './components/SceneView.svelte';
  import { api, RequestError } from './lib/api.ts';

  type View = 'loading' | 'login' | 'password' | 'game' | 'offline';
  let view = $state<View>('loading');
  let me = $state<MeResponse | null>(null);
  let notice = $state<string | null>(null);
  let game = $state<Game | null>(null);
  let conn = $state<GameConnection | null>(null);

  /** One connection from login to logout; lobby and game share it. */
  function connect() {
    disconnect();
    const g = new Game();
    const c = new GameConnection({
      onMessage: (m) => g.handle(m),
      onFinalClose: (code) => kicked(code),
    });
    g.conn = c;
    game = g;
    conn = c;
    c.start();
  }
  function disconnect() {
    conn?.stop();
    conn = null;
    game = null;
  }

  const KICK_TEXT: Record<number, string> = {
    [CloseCode.replaced]:
      'Du hast dich auf einem anderen Gerät angemeldet. Hier wurdest du abgemeldet.',
    [CloseCode.sessionInvalid]: 'Deine Sitzung ist abgelaufen. Bitte melde dich erneut an.',
    [CloseCode.accountLocked]: 'Dein Account wurde gesperrt. Wende dich an den Admin.',
    [CloseCode.passwordChangeRequired]: 'Bitte lege zuerst ein eigenes Passwort fest.',
  };

  function enter(m: MeResponse) {
    me = m;
    notice = null;
    view = m.mustChangePassword ? 'password' : 'game';
    if (view === 'game') connect();
  }

  async function check() {
    view = 'loading';
    try {
      enter(await api<MeResponse>('GET', '/api/me'));
    } catch (err) {
      view = err instanceof RequestError && err.status === 0 ? 'offline' : 'login';
    }
  }

  async function logout() {
    disconnect();
    try {
      await api('POST', '/api/logout', {});
    } catch {
      // Cookie may already be gone; show the login anyway.
    }
    me = null;
    view = 'login';
  }

  function kicked(code: number) {
    disconnect();
    if (code === CloseCode.passwordChangeRequired && me) {
      view = 'password';
      return;
    }
    me = null;
    notice = KICK_TEXT[code] ?? 'Die Verbindung wurde beendet. Bitte melde dich erneut an.';
    view = 'login';
  }

  onMount(check);
</script>

{#if view === 'game' && me && game && conn}
  {#if game.joined && game.view}
    <GameView {me} {game} {conn} onlogout={logout} />
  {:else}
    <Lobby {me} {game} onlogout={logout} />
  {/if}
{:else}
  <div class="entry">
    <SceneView shiftX={0.17} />
    <div class="layer">
      {#if view === 'login'}
        <Login onlogin={enter} {notice} />
      {:else if view === 'password' && me}
        <ChangePassword {me} ondone={enter} onlogout={logout} />
      {:else if view === 'offline'}
        <div class="panel card">
          <h1>Server nicht erreichbar</h1>
          <p>Prüfe die Netzwerkverbindung und versuche es erneut.</p>
          <button class="btn primary" onclick={check}>Erneut versuchen</button>
        </div>
      {/if}
    </div>
  </div>
{/if}

<style>
  .entry {
    position: relative;
    height: 100%;
    overflow: hidden;
  }
  .layer {
    position: relative;
    display: flex;
    align-items: center;
    min-height: 100%;
    padding: var(--s5) clamp(var(--s4), 8vw, 120px);
    pointer-events: none;
  }
  .layer > :global(*) {
    pointer-events: auto;
  }
  .card {
    display: grid;
    gap: var(--s4);
    width: min(360px, 100%);
    padding: var(--s6);
  }
</style>
