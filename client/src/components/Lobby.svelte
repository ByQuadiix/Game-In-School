<script lang="ts">
  import {
    COMPANY_NAME_MAX,
    COMPANY_NAME_MIN,
    type MeResponse,
    type SlotsResponse,
  } from '@ki-firma/shared';
  import { api, RequestError } from '../lib/api.ts';
  import type { Game } from '../lib/game.svelte.ts';
  import { LEFT_REASON, gameTime } from '../lib/texts.ts';

  let { me, game, onlogout }: { me: MeResponse; game: Game; onlogout: () => void } = $props();

  let data = $state<SlotsResponse | null>(null);
  let loadError = $state<string | null>(null);
  /** Which slot shows which inline form. */
  let form = $state<{ slot: number; kind: 'new' | 'delete' } | null>(null);
  let companyName = $state('');
  let difficulty = $state('normal');
  let botCount = $state(2);
  type Victory = 'market_leader' | 'monopoly' | 'technology' | 'endless';
  const VICTORIES: { id: Victory; name: string; hint: string }[] = [
    { id: 'market_leader', name: 'Marktführer', hint: 'lange den größten Marktanteil halten' },
    { id: 'monopoly', name: 'Monopol', hint: 'alle Bots verdrängen' },
    {
      id: 'technology',
      name: 'Technologie',
      hint: 'beste Modelle in allen Diensten, fast alles erforscht',
    },
    { id: 'endless', name: 'Endlos', hint: 'kein Ziel, nur die Bestenliste' },
  ];
  let victory = $state<Victory[]>(['market_leader', 'technology']);
  let confirm = $state('');
  let formError = $state<string | null>(null);
  let busy = $state(false);

  const dtf = new Intl.DateTimeFormat('de-DE', { dateStyle: 'medium', timeStyle: 'short' });

  async function load() {
    try {
      data = await api<SlotsResponse>('GET', '/api/slots');
      difficulty = data.defaultDifficulty;
      botCount = data.bots.default;
      loadError = null;
    } catch (err) {
      loadError = (err as Error).message;
    }
  }

  function open(slot: number, kind: 'new' | 'delete') {
    form = form?.slot === slot && form.kind === kind ? null : { slot, kind };
    companyName = '';
    confirm = '';
    formError = null;
    if (data) {
      difficulty = data.defaultDifficulty;
      botCount = data.bots.default;
    }
  }

  async function createGame(e: SubmitEvent, slot: number, replacing: string | null) {
    e.preventDefault();
    const name = companyName.trim();
    if (name.length < COMPANY_NAME_MIN) {
      formError = `Der Firmenname braucht mindestens ${COMPANY_NAME_MIN} Zeichen.`;
      return;
    }
    if (!victory.length) {
      formError = 'Wähle mindestens ein Ziel (oder „Endlos“).';
      return;
    }
    if (replacing && confirm !== replacing) {
      formError = `Tippe „${replacing}“ ein, um diesen Spielstand zu ersetzen.`;
      return;
    }
    busy = true;
    try {
      data = await api<SlotsResponse>('POST', `/api/slots/${slot}`, {
        companyName: name,
        difficulty,
        botCount,
        victory,
        ...(replacing && { replaceConfirm: confirm }),
      });
      form = null;
      game.join(slot);
    } catch (err) {
      formError =
        err instanceof RequestError ? err.message : 'Das Spiel konnte nicht angelegt werden.';
    } finally {
      busy = false;
    }
  }

  async function deleteGame(e: SubmitEvent, slot: number) {
    e.preventDefault();
    busy = true;
    try {
      data = await api<SlotsResponse>('DELETE', `/api/slots/${slot}`, { confirm });
      form = null;
    } catch (err) {
      formError = err instanceof RequestError ? err.message : 'Löschen fehlgeschlagen.';
    } finally {
      busy = false;
    }
  }

  // Load on start and whenever the player comes back from a game.
  $effect(() => {
    if (!game.joined && !game.joining) void load();
  });
</script>

<div class="lobby">
  <header class="bar">
    <strong>KI-Firma</strong>
    <span class="who">{me.displayName}</span>
    <button class="btn small" onclick={onlogout}>Abmelden</button>
  </header>

  <main class="content">
    <h1>Deine Spielstände</h1>

    {#if game.leftReason}
      <p class="notice" role="status">
        {LEFT_REASON[game.leftReason] ?? 'Du hast das Spiel verlassen.'}
      </p>
    {/if}
    {#if game.joinError}<p class="error-box" role="alert">{game.joinError}</p>{/if}
    {#if loadError}<p class="error-box" role="alert">{loadError}</p>{/if}

    {#if data}
      <ol class="slots">
        {#each data.slots as s (s.slot)}
          <li class="panel slot">
            <div class="slot-head">
              <span class="slot-no">Slot {s.slot}</span>
              {#if s.world}
                <h2>{s.world.companyName}</h2>
                <p class="meta">
                  {data.difficulties.find((d) => d.id === s.world!.difficulty)?.name ??
                    s.world.difficulty},
                  {gameTime(s.world.gameTick)}, zuletzt gespielt {dtf.format(
                    new Date(s.world.updatedAt),
                  )}
                </p>
              {:else}
                <h2 class="empty">Leer</h2>
              {/if}
            </div>

            <div class="actions">
              {#if s.world}
                <button
                  class="btn primary"
                  onclick={() => game.join(s.slot)}
                  disabled={game.joining}
                >
                  {game.joining ? 'Lädt …' : 'Weiterspielen'}
                </button>
                <button
                  class="btn"
                  onclick={() => open(s.slot, 'new')}
                  aria-expanded={form?.slot === s.slot && form.kind === 'new'}
                >
                  Neu beginnen
                </button>
                <button
                  class="btn danger"
                  onclick={() => open(s.slot, 'delete')}
                  aria-expanded={form?.slot === s.slot && form.kind === 'delete'}
                >
                  Löschen
                </button>
              {:else}
                <button
                  class="btn primary"
                  onclick={() => open(s.slot, 'new')}
                  aria-expanded={form?.slot === s.slot}
                >
                  Neues Spiel
                </button>
              {/if}
            </div>

            {#if form?.slot === s.slot && form.kind === 'new'}
              <form
                class="inline"
                onsubmit={(e) => createGame(e, s.slot, s.world?.companyName ?? null)}
                novalidate
              >
                <div class="field">
                  <label for="name-{s.slot}">Firmenname</label>
                  <!-- svelte-ignore a11y_autofocus -->
                  <input
                    id="name-{s.slot}"
                    bind:value={companyName}
                    maxlength={COMPANY_NAME_MAX}
                    autocomplete="off"
                    autofocus
                  />
                </div>
                <fieldset class="field">
                  <legend>Schwierigkeit</legend>
                  <div class="choices">
                    {#each data.difficulties as d (d.id)}
                      <label class="choice">
                        <input
                          type="radio"
                          name="diff-{s.slot}"
                          value={d.id}
                          bind:group={difficulty}
                        />
                        {d.name}
                      </label>
                    {/each}
                  </div>
                  <p class="hint">
                    {data.difficulties.find((d) => d.id === difficulty)?.description}
                  </p>
                </fieldset>
                <fieldset class="field">
                  <legend>Konkurrenz</legend>
                  <div class="choices">
                    {#each Array.from({ length: data.bots.max - data.bots.min + 1 }, (_, i) => data!.bots.min + i) as n (n)}
                      <label class="choice">
                        <input type="radio" name="bots-{s.slot}" value={n} bind:group={botCount} />
                        {n}
                        {n === 1 ? 'Bot' : 'Bots'}
                      </label>
                    {/each}
                  </div>
                  <p class="hint">
                    Computer-Firmen, die nach denselben Regeln spielen. Mehr Bots, mehr Konkurrenz.
                  </p>
                </fieldset>
                <fieldset class="field">
                  <legend>Ziel des Spiels</legend>
                  <div class="choices">
                    {#each VICTORIES as v (v.id)}
                      <label class="choice" title={v.hint}>
                        <input type="checkbox" value={v.id} bind:group={victory} />
                        {v.name}
                      </label>
                    {/each}
                  </div>
                  <p class="hint">
                    Wer ein gewähltes Ziel zuerst erreicht, gewinnt. Danach kannst du weiterspielen.
                  </p>
                </fieldset>
                {#if s.world}
                  <div class="field">
                    <label for="confirm-{s.slot}">
                      Zum Ersetzen „{s.world.companyName}“ eintippen
                    </label>
                    <input id="confirm-{s.slot}" bind:value={confirm} autocomplete="off" />
                    <span class="hint">Der bisherige Spielstand wird gelöscht.</span>
                  </div>
                {/if}
                {#if formError}<p class="error-box" role="alert">{formError}</p>{/if}
                <div class="row">
                  <button class="btn primary" type="submit" disabled={busy}>Firma gründen</button>
                  <button class="btn" type="button" onclick={() => (form = null)}>Abbrechen</button>
                </div>
              </form>
            {:else if form?.slot === s.slot && form.kind === 'delete' && s.world}
              <form class="inline" onsubmit={(e) => deleteGame(e, s.slot)} novalidate>
                <div class="field">
                  <label for="del-{s.slot}">Zum Löschen „{s.world.companyName}“ eintippen</label>
                  <input id="del-{s.slot}" bind:value={confirm} autocomplete="off" />
                  <span class="hint">Das lässt sich nicht rückgängig machen.</span>
                </div>
                {#if formError}<p class="error-box" role="alert">{formError}</p>{/if}
                <div class="row">
                  <button
                    class="btn danger"
                    type="submit"
                    disabled={busy || confirm !== s.world.companyName}
                  >
                    Spielstand löschen
                  </button>
                  <button class="btn" type="button" onclick={() => (form = null)}>Abbrechen</button>
                </div>
              </form>
            {/if}
          </li>
        {/each}
      </ol>
    {/if}
  </main>
</div>

<style>
  .lobby {
    min-height: 100%;
  }
  .bar {
    display: flex;
    align-items: center;
    gap: var(--s4);
    padding: var(--s2) var(--s4);
    background: var(--panel);
    border-bottom: 1px solid var(--panel-edge);
  }
  .who {
    margin-left: auto;
    color: var(--ink-soft);
  }
  .content {
    display: grid;
    gap: var(--s4);
    max-width: 760px;
    margin: 0 auto;
    padding: var(--s6) var(--s4);
  }
  .slots {
    display: grid;
    gap: var(--s4);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .slot {
    display: grid;
    gap: var(--s4);
    padding: var(--s5);
  }
  .slot-no {
    font-size: var(--fs-small);
    color: var(--ink-soft);
  }
  .empty {
    color: var(--ink-soft);
    font-weight: 600;
  }
  .meta {
    color: var(--ink-soft);
  }
  .actions,
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s2);
  }
  .inline {
    display: grid;
    gap: var(--s4);
    padding-top: var(--s4);
    border-top: 1px solid var(--panel-edge);
    max-width: 460px;
  }
  fieldset {
    border: 0;
    margin: 0;
    padding: 0;
  }
  legend {
    font-weight: 600;
    font-size: var(--fs-small);
    margin-bottom: var(--s1);
  }
  .choices {
    display: flex;
    flex-wrap: wrap;
    gap: var(--s2);
  }
  .choice {
    display: inline-flex;
    align-items: center;
    gap: var(--s1);
    min-height: 36px;
    padding: 0 var(--s3);
    border: 1px solid var(--panel-edge);
    border-radius: var(--radius-control);
    background: #fff;
    cursor: pointer;
  }
  .choice:has(input:checked) {
    border-color: var(--led);
    box-shadow: inset 0 0 0 1px var(--led);
  }
  .notice {
    padding: var(--s3);
    border-left: 3px solid var(--warn);
    background: #fbf3e6;
    border-radius: var(--radius-control);
  }
</style>
