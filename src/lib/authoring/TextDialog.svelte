<script lang="ts">
  import { recordedProfileName } from '../quality/profile-text';
  import { interfaceText } from '../i18n/interface.svelte';
  import { onMount, untrack } from 'svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import { TextSession } from './text-session.svelte';
  import type { TextOperation, TextTarget, TextView } from '../client';
  let {
    subtitles,
    initial,
    onclose,
    onaccepted,
    onnavigate,
  }: {
    subtitles: DocumentSession;
    initial: TextOperation;
    onclose: (operation: TextOperation) => void;
    onaccepted: (operation: TextOperation) => void;
    onnavigate: (
      cue: number,
      start: number,
      end: number,
      operation: TextOperation,
    ) => void;
  } = $props();
  const session = untrack(() => {
    const s = new TextSession(subtitles);
    s.mode = initial.kind;
    if (initial.kind === 'find' || initial.kind === 'replace') {
      s.query = initial.query;
      s.caseSensitive = initial.caseSensitive;
      if (initial.kind === 'replace') s.replacement = initial.replacement;
    }
    if (
      initial.kind === 'languageSuggestions' ||
      initial.kind === 'languageCorrection'
    ) {
      s.languageTarget = {
        cueIndex: initial.cueIndex,
        start: initial.start,
        end: initial.end,
        original: initial.original,
      };
      if (initial.kind === 'languageCorrection')
        s.replacement = initial.replacement;
    }
    return s;
  });
  const ui = $derived(interfaceText());
  const t = $derived(ui.getFixedT(null, 'textTools'));
  function skipText(reason: NonNullable<TextView['rows'][number]['skipped']>) {
    if (reason.kind === 'markup') {
      const key = `markup_${reason.value}` as const;
      return ui.exists(`findings:${key}`)
        ? ui.getFixedT(null, 'findings')(key)
        : t('skip_manual');
    }
    const key =
      `skip_${reason.kind === 'payload' ? reason.value : reason.kind}` as const;
    return ui.exists(`textTools:${key}`) ? t(key) : t('skip_manual');
  }
  const view = $derived(session.view);
  // Reuse the status row for preview and page failures so retrying cannot
  // shrink the scroll range. A running or uncertain operation still needs
  // its progress message alongside any error.
  const resultError = $derived(
    !!session.error &&
      !session.uncertain &&
      (!view || view.phase === 'failed' || view.phase === 'reviewing'),
  );
  const searchable = $derived(
    session.mode === 'find' || session.mode === 'replace',
  );
  const language = $derived(
    session.mode === 'languageSuggestions' ||
      session.mode === 'languageCorrection',
  );
  let dialog: HTMLDialogElement;
  let focus: HTMLSelectElement;
  let query = $state<HTMLInputElement>();
  let matches = $state.raw<{
    cue: number;
    offset: number;
    rows: TextView['rows'][number]['matches'];
  } | null>(null);
  let matchPending = $state(false);
  let matchEpoch = 0;
  onMount(() => {
    dialog.showModal();
    if (query) {
      query.focus();
      query.select();
    } else focus.focus();
    const timer = setInterval(() => void session.poll(), 400);
    return () => {
      clearInterval(timer);
      ++matchEpoch;
      session.dispose();
    };
  });
  async function start() {
    ++matchEpoch;
    matches = null;
    await session.start();
  }
  async function accept(target: TextTarget = null) {
    if (await session.accept(target)) onaccepted(session.operation);
  }
  async function matchPage(cue: number, offset: number) {
    const epoch = ++matchEpoch;
    matchPending = true;
    try {
      const rows = await session.matches(cue, offset);
      if (epoch === matchEpoch) {
        matches = { cue, offset, rows };
        session.report('');
      }
    } catch (e) {
      if (epoch === matchEpoch) session.report(ui.t('find:pageUnavailable'), e);
    } finally {
      if (epoch === matchEpoch) matchPending = false;
    }
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="text-title"
  oncancel={(e) => {
    e.preventDefault();
    if (session.canClose) onclose(session.operation);
  }}
>
  <div class="content">
    <h2 id="text-title">{t(language ? 'languageTitle' : 'title')}</h2>
    <p>{t('intro')}</p>
    {#if subtitles.dirty}
      <section aria-label={t('draftTitle')} class="draft">
        <p>{t('draftHelp')}</p>
        <button
          disabled={!session.canStart}
          onclick={() => void session.applyDraft()}
        >
          {t('applyDraft')}
        </button>
        <button disabled={!session.canStart} onclick={() => subtitles.revert()}>
          {t('discardDraft')}
        </button>
        <button
          disabled={!session.canClose}
          onclick={() => onclose(session.operation)}
        >
          {t('cancel')}
        </button>
      </section>
    {/if}
    <div class="inputs">
      <label>
        {t('operation')}
        <select
          bind:this={focus}
          bind:value={session.mode}
          disabled={session.pending || session.accepting || language}
        >
          <option value="find">{ui.t('find:label')}</option><option
            value="replace"
          >
            {t('replace')}
          </option>
          <option value="joinLines">{t('joinLines')}</option><option
            value="reflow"
          >
            {t('reflow')}
          </option>
          {#if language}<option value="languageSuggestions">
              {t('suggestions')}
            </option><option value="languageCorrection">
              {t('correction')}
            </option>{/if}
        </select>
      </label>
      {#if searchable}
        <label>
          {ui.t('find:field')}
          <input
            autocomplete="off"
            autocorrect="off"
            autocapitalize="off"
            spellcheck="false"
            aria-label={ui.t('find:field')}
            bind:this={query}
            bind:value={session.query}
            disabled={session.pending || session.accepting}
          />
        </label>
        <label>
          <input
            type="checkbox"
            bind:checked={session.caseSensitive}
            disabled={session.pending || session.accepting}
          />
          {ui.t('find:matchCase')}
        </label>
      {/if}
      {#if language}<p>
          {t('target', {
            number: session.languageTarget.cueIndex + 1,
            original: session.languageTarget.original,
          })}
        </p>{/if}
      {#if session.mode === 'replace' || session.mode === 'languageCorrection'}
        <label>
          {t('replacement')}
          <input
            aria-label={t('replacement')}
            bind:value={session.replacement}
            disabled={session.pending || session.accepting}
          />
        </label>
      {/if}
      <button
        disabled={!session.canStart ||
          subtitles.dirty ||
          (searchable && !session.query)}
        onclick={() => void start()}
      >
        {t(
          session.mode === 'find'
            ? 'search'
            : session.mode === 'languageSuggestions'
              ? 'suggest'
              : 'preview',
        )}
      </button>
      <button
        class={{ reserved: !session.running }}
        disabled={!session.running || session.pending || session.accepting}
        onclick={() => void session.cancel()}
      >
        {t('cancelPreview')}
      </button>
    </div>
    <details>
      <summary>{t('rules')}</summary>
      <p>{t('searchRules')}</p>
      <p>{t('lineRules')}</p>
    </details>
    <p
      class={['status', { error: resultError }]}
      role={resultError ? 'alert' : 'status'}
      title={(resultError && session.detail) || undefined}
      aria-label={resultError ? session.error : undefined}
    >
      {#if resultError}{session.error}
      {:else if session.accepting}{t('applying')}
      {:else if session.pending}{t('working')}
      {:else if session.uncertain}{t('uncertain')}
      {:else if view?.phase === 'preparing'}{t('preparing')}
      {:else if view?.phase === 'cancelling'}{t('cancelling')}
      {:else if view?.phase === 'cancelled'}{t('cancelled')}
      {:else if view?.phase === 'stale'}{t('stale')}
      {:else if view?.phase === 'reviewing' && session.current && session.mode === 'languageSuggestions'}{t(
          'suggestionCount',
          { count: view.suggestions.length },
        )}
      {:else if view?.phase === 'reviewing' && session.current}{t('summary', {
          matches: ui.t('find:matches', { count: view.matches }),
          changed: t('changed', { count: view.changed }),
          rows: t('rows', { count: view.total }),
        })}
      {:else if view?.phase === 'reviewing'}{t('inputsChanged')}
      {:else if !session.error}{t('begin')}{/if}
    </p>
    {#if session.error && !resultError}<p
        role="alert"
        aria-label={session.error}
        class="error"
        title={session.detail || undefined}
      >
        {session.error}
      </p>{/if}
    {#if session.uncertain}
      <button
        disabled={session.pending || session.accepting}
        onclick={() => void session.refreshOutcome()}
      >
        {t('refresh')}
      </button>
    {/if}
    {#if view?.phase === 'reviewing' && session.current}
      {#if session.mode === 'languageSuggestions'}
        <section aria-label={t('suggestions')}>
          {#if !view.suggestions.length}<p>{t('noSuggestions')}</p>{/if}
          {#each view.suggestions as suggestion (suggestion)}
            <button
              disabled={!session.canStart}
              onclick={() => {
                session.replacement = suggestion;
                session.mode = 'languageCorrection';
                void start();
              }}
            >
              {t('previewWord', { word: suggestion })}
            </button>
          {/each}
        </section>
      {:else}
        <p>
          {t('quality', {
            profile: recordedProfileName(
              view.profileName,
              view.profileHash,
              ui,
            ),
            before: view.beforeFindings,
            after: view.afterFindings,
          })}
        </p>
        <!-- svelte-ignore a11y_no_noninteractive_tabindex (Keyboard access to independently scrolling results.) -->
        <div
          class="results"
          tabindex="0"
          role="region"
          aria-label={t('proposal')}
        >
          {#each view.rows as row (row.cueId)}
            {const offset = $derived(
              matches?.cue === row.cueIndex ? matches.offset : 0,
            )}
            {const shown = $derived(
              matches?.cue === row.cueIndex ? matches.rows : row.matches,
            )}
            <section class="row">
              <h3>{ui.t('editor:cue', { number: row.cueIndex + 1 })}</h3>
              {#if row.skipped}<p class="skip">
                  {t('skipped', { reason: skipText(row.skipped) })}
                </p>{/if}
              <div class="comparison">
                <div>
                  <strong>{t('before')}</strong>
                  <pre>{row.before}</pre>
                </div>
                {#if row.after !== null}<div>
                    <strong>{t('after')}</strong>
                    <pre>{row.after}</pre>
                  </div>{/if}
              </div>
              {#if !row.matches.length}<button
                  disabled={!session.canClose || !session.current}
                  onclick={() => onnavigate(row.cueId, 0, 0, session.operation)}
                >
                  {t('goCue', { number: row.cueIndex + 1 })}
                </button>{/if}
              {#each shown as match, index (index)}
                <div class="match">
                  <button
                    disabled={!session.canClose || !session.current}
                    onclick={() =>
                      onnavigate(
                        row.cueId,
                        match.start,
                        match.end,
                        session.operation,
                      )}
                  >
                    {t('goMatch', {
                      match: offset + index + 1,
                      cue: row.cueIndex + 1,
                    })}
                  </button>
                  {#if session.mode === 'replace'}<button
                      disabled={!session.canAccept || match.skipped !== null}
                      onclick={() =>
                        void accept({
                          cueIndex: row.cueIndex,
                          matchIndex: offset + index,
                        })}
                    >
                      {t('replaceOne')}
                    </button>{/if}
                  {#if match.skipped}<span class="skip">
                      {skipText(match.skipped)}
                    </span>{/if}
                </div>
              {/each}
              {#if row.matchCount > 100}<nav aria-label={t('matchPages')}>
                  <button
                    disabled={matchPending || offset === 0}
                    onclick={() =>
                      void matchPage(row.cueIndex, Math.max(0, offset - 100))}
                  >
                    {t('previousMatches')}
                  </button>
                  <span>
                    {t('range', {
                      first: offset + 1,
                      last: offset + shown.length,
                      total: row.matchCount,
                    })}
                  </span>
                  <button
                    disabled={matchPending ||
                      offset + shown.length >= row.matchCount}
                    onclick={() => void matchPage(row.cueIndex, offset + 100)}
                  >
                    {t('nextMatches')}
                  </button>
                </nav>{/if}
            </section>
          {/each}
        </div>
        {#if view.total > 100}<nav aria-label={t('resultPages')}>
            <button
              disabled={!session.canStart || !view.offset}
              onclick={() => void session.page(Math.max(0, view.offset - 100))}
            >
              {t('previousCues')}
            </button>
            <span>
              {t('range', {
                first: view.offset + 1,
                last: view.offset + view.rows.length,
                total: view.total,
              })}
            </span>
            <button
              disabled={!session.canStart ||
                view.offset + view.rows.length >= view.total}
              onclick={() => void session.page(view.offset + 100)}
            >
              {t('nextCues')}
            </button>
          </nav>{/if}
      {/if}
    {/if}
  </div>
  <div class="actions">
    <button
      disabled={!session.canClose}
      onclick={() => onclose(session.operation)}
    >
      {t('close')}
    </button>
    <button disabled={!session.canAccept} onclick={() => void accept()}>
      {t(session.mode === 'replace' ? 'acceptAll' : 'accept')}
    </button>
  </div>
</dialog>

<style>
  dialog {
    color: var(--text);
    background: var(--surface-panel);
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    width: min(1000px, 92vw);
    height: min(780px, 90dvh);
    overflow: hidden;
    padding: 0;
    overflow-wrap: anywhere;
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  .content {
    padding: 18px 20px;
    overflow: auto;
    scrollbar-gutter: stable;
    scroll-padding-block: 10px;
    flex: 1;
    min-height: 0;
  }
  .reserved {
    visibility: hidden;
  }
  .status {
    min-height: 2lh;
    font-variant-numeric: tabular-nums;
  }
  button,
  select,
  label {
    min-width: 0;
    max-width: 100%;
  }
  button {
    white-space: normal;
    text-wrap: balance;
    overflow-wrap: anywhere;
  }
  .draft button {
    margin: 2px 0;
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  h2 {
    margin-top: 0;
  }
  h3 {
    font-size: 14px;
    margin-block: 0 8px;
  }
  p,
  details {
    font-size: 13px;
    line-height: 1.5;
  }
  .inputs,
  nav,
  .actions,
  .match {
    display: flex;
    gap: 10px;
    align-items: center;
    flex-wrap: wrap;
  }
  label {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  nav {
    font-variant-numeric: tabular-nums;
    margin-block: 8px;
  }
  nav span {
    min-width: 16ch;
    text-align: center;
  }
  .inputs {
    margin-block: 15px;
  }
  input:not([type='checkbox']) {
    min-width: 0;
    width: 210px;
    max-width: 100%;
  }
  .actions {
    justify-content: flex-end;
    padding: 12px 20px;
    flex-shrink: 0;
    border-top: 1px solid var(--line);
  }
  .results {
    max-height: max(240px, 43dvh);
    overflow: auto;
  }
  .row {
    padding: 12px 4px;
    border-bottom: 1px solid var(--line-strong);
  }
  .comparison {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(260px, 100%), 1fr));
    gap: 12px;
  }
  .comparison > div {
    min-width: 0;
  }
  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    font-family: inherit;
    font-size: 13px;
    margin-top: 5px;
  }
  .match {
    margin-block: 6px;
  }
  .skip {
    color: var(--warn);
    font-size: 12px;
  }
  .draft {
    padding: 10px;
    background: var(--surface-raised);
    margin-block: 10px;
  }
  .error {
    color: var(--err);
  }
  @media (max-width: 650px) {
    .content {
      padding: 12px;
    }
    .inputs {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
    }
    label:has(select),
    label:has(input:not([type='checkbox'])) {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
    }
    input:not([type='checkbox']) {
      width: 100%;
    }
    nav {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      align-items: stretch;
    }
    nav span {
      grid-area: 1 / 1 / 2 / -1;
    }
    .actions {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      padding: 8px;
      align-items: stretch;
    }
    .status {
      min-height: 3lh;
    }
    .match button {
      flex: 1 1 140px;
    }
    .results {
      max-height: none;
    }
  }
</style>
