<script lang="ts">
  import { countLabel } from '../ui/count-label';
  import { onMount } from 'svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import type { TranslationSession } from './translation-session.svelte';
  import { formatTime } from '../timeline/timeline';
  let {
    subtitles,
    session,
    disabled,
    onload,
    onoffset,
    ondetach,
    onclose,
  }: {
    subtitles: DocumentSession;
    session: TranslationSession;
    disabled: boolean;
    onload: (copy: boolean) => void;
    onoffset: (offset: number) => void;
    ondetach: () => void;
    onclose: () => void;
  } = $props();
  const doc = $derived(subtitles.snapshot);
  const reference = $derived(doc.translation?.reference);
  let options = $state(false);
  let slowQuery = $state(false);
  $effect(() => {
    // A quick selection should not flash a progress message over the count.
    if (!session.querying) {
      slowQuery = false;
      return;
    }
    const timer = setTimeout(() => (slowQuery = true), 150);
    return () => clearTimeout(timer);
  });
  let offsetText = $state('0'),
    offsetError = $state('');
  const context = $derived(`${doc.generation}/${doc.translation?.epoch ?? 0}`);
  let previousContext = '';
  $effect(() => {
    if (context !== previousContext) {
      previousContext = context;
      offsetText = String(reference?.offsetMs ?? 0);
      offsetError = '';
      options = false;
    }
    session.show(doc, subtitles.cue, !disabled);
  });
  function restoreScroll(rows: HTMLElement) {
    rows.scrollTop = session.scrollTop;
  }
  function close() {
    session.browse = false;
    session.raw = false;
    session.moveToPage(0);
    onclose();
  }
  onMount(
    () => () => session.request(subtitles.snapshot, null, 0, null, false),
  );
  function applyOffset() {
    const value = Number(offsetText);
    if (!/^[+-]?\d+$/.test(offsetText.trim()) || !Number.isSafeInteger(value)) {
      offsetError = 'Enter an exact whole number of milliseconds.';
      return;
    }
    offsetError = '';
    if (value === reference?.offsetMs) options = false;
    else onoffset(value);
  }
  const time = (ms: number) => (ms < 0 ? '−' : '') + formatTime(Math.abs(ms));
</script>

{#snippet files()}
  <div class="actions">
    <button disabled={disabled || !doc.loaded} onclick={() => onload(false)}
      >{reference ? 'Replace reference…' : 'Attach reference…'}</button
    >
    <button {disabled} onclick={() => onload(true)}>Start target copy…</button>
    {#if reference}
      <button {disabled} onclick={ondetach}>Detach reference</button>
    {/if}
  </div>
{/snippet}

<section class="translation" aria-label="Translation reference">
  <header>
    <strong>{reference ? 'Reference' : 'Translation reference'}</strong>
    {#if reference}
      <span class="source" title={reference.path}
        >{reference.path.split(/[\\/]/).pop()}</span
      >
      <span class="offset"
        >Offset {reference.offsetMs > 0 ? '+' : ''}{reference.offsetMs} ms</span
      >
      {#if doc.translation?.dirty}<span
          class="warning"
          title="Save a project to keep reference changes">Unsaved</span
        >{/if}
      <button
        {disabled}
        aria-expanded={options}
        onclick={() => (options = !options)}>Options</button
      >
    {/if}
    <button
      class="close"
      data-variant="quiet"
      aria-label="Close reference panel"
      title="Close reference panel"
      {disabled}
      onclick={close}><span class="sr-only">Close reference panel</span></button
    >
  </header>

  {#if !reference}
    {@render files()}
    <p>
      Attach a read-only SRT, ASS, SSA or WebVTT reference to your target, or
      start an independent copy to translate. The reference file stays
      unchanged.
    </p>
  {:else if options}
    <div class="settings">
      <form
        onsubmit={(event) => {
          event.preventDefault();
          applyOffset();
        }}
      >
        <label
          >Reference offset (ms)
          <input
            aria-label="Reference offset in milliseconds"
            inputmode="numeric"
            bind:value={offsetText}
            {disabled}
          />
        </label>
        <button {disabled}>Apply offset</button>
      </form>
      {#if offsetError}<p role="alert">{offsetError}</p>{/if}
      <p class="hint">
        Reference time + offset = target time. Subtitle timings are unchanged.
      </p>
      {@render files()}
      <p class="hint">Save a project to keep this reference and offset.</p>
      <p>
        {reference.path} · {reference.format.toUpperCase()} · {countLabel(
          reference.cues,
          'cue',
        )}
      </p>
      <button
        {disabled}
        onclick={() => {
          options = false;
          session.retry();
        }}>Refresh reference view</button
      >
      <p class="hint">
        Matches overlap the selected target cue. Touching endpoints do not
        match. Reading text omits styling and timed effects. Raw text preserves
        markup.
      </p>
    </div>
  {:else}
    <div class="actions">
      <select
        aria-label="Reference view"
        bind:value={session.browse}
        {disabled}
      >
        <option value={false}>Matching cues</option>
        <option value={true}>Browse all</option>
      </select>
      <label
        ><input type="checkbox" bind:checked={session.raw} {disabled} /> Raw text</label
      >
      <div class="summary">
        {#if session.loading || slowQuery}
          <span role="status"
            >{session.loading
              ? 'Loading reference…'
              : 'Reading reference…'}</span
          >
          <button
            aria-label="Cancel reference operation"
            onclick={() => session.cancel()}>Cancel</button
          >
        {:else if !session.browse && subtitles.dirty}
          <span class="warning" role="status"
            >Uses accepted timing · unapplied draft</span
          >
        {:else if session.page && session.page.total > 0}
          <span role="status" class="hint"
            >{countLabel(
              session.page.total,
              session.browse ? 'reference cue' : 'matching cue',
            )}</span
          >
        {/if}
      </div>
    </div>
    {#if !session.browse && !subtitles.cue}
      <p role="status">Select a target cue or browse all reference cues.</p>
    {:else if session.page}
      {#if session.page.total === 0}
        <p role="status">
          {session.browse
            ? 'No reference cues.'
            : 'No matching reference cues.'}
        </p>
      {:else}
        <div
          class="reference-rows"
          aria-label="Reference cues"
          use:restoreScroll
          onscroll={(event) =>
            (session.scrollTop = event.currentTarget.scrollTop)}
        >
          {#each session.page.rows as row (row.index)}
            {@const selected = session.selected === row.index}
            <button
              aria-pressed={selected}
              {disabled}
              onclick={() => (session.selected = selected ? null : row.index)}
            >
              <strong
                >#{row.index + 1} · {time(row.startMs)} → {time(
                  row.endMs,
                )}</strong
              >
              <span
                >{session.raw
                  ? row.raw
                  : (row.reading ?? row.raw)}{row.truncated
                  ? '… (excerpt)'
                  : ''}</span
              >
            </button>
            {#if selected && session.page.selected?.index === row.index}
              {@const detail = session.page.selected}
              <section aria-label="Selected reference cue">
                <h3>Reference cue #{detail.index + 1}</h3>
                {#if detail.warning}<p>{detail.warning}</p>{/if}
                {#if detail.timed || detail.layout}
                  <p class="hint">
                    Contains {detail.timed
                      ? 'timed effects'
                      : ''}{detail.timed && detail.layout
                      ? ' and '
                      : ''}{detail.layout ? 'layout markup' : ''}.
                  </p>
                {/if}
                <h4>Reading text</h4>
                <pre>{detail.reading ?? 'Reading projection unavailable.'}</pre>
                <h4>Raw text</h4>
                <pre>{detail.raw}</pre>
                {#if detail.truncated}<p>
                    Preview truncated. The complete reference remains preserved.
                  </p>{/if}
              </section>
            {/if}
          {/each}
        </div>
        {#if session.page.total > 100}
          <div class="actions">
            <button
              disabled={disabled || session.offset === 0}
              onclick={() =>
                session.moveToPage(Math.max(0, session.offset - 100))}
              >Previous reference page</button
            >
            <button
              disabled={disabled || session.offset + 100 >= session.page.total}
              onclick={() => session.moveToPage(session.offset + 100)}
              >Next reference page</button
            >
          </div>
        {/if}
      {/if}
    {:else if !disabled && !session.error && !session.loading && !session.querying}
      <button onclick={() => session.retry()}>Refresh reference view</button>
    {/if}
  {/if}
  {#if (!reference || options) && (session.loading || slowQuery)}
    <div class="actions">
      <span role="status"
        >{session.loading ? 'Loading reference…' : 'Reading reference…'}</span
      >
      <button onclick={() => session.cancel()}
        >Cancel reference operation</button
      >
    </div>
  {/if}
  {#if session.error}
    <div role="alert">
      {session.error}
      <button {disabled} onclick={() => session.retry()}>Retry reading</button>
    </div>
  {/if}
</section>

<style>
  .translation {
    width: min(46%, 620px);
    min-width: 280px;
    display: flex;
    flex-direction: column;
    gap: 5px;
    padding: 5px 8px;
    overflow: auto;
    overflow-wrap: anywhere;
    border-left: 1px solid var(--line-strong);
    background: var(--surface-raised);
    font-size: var(--font-size-sm);
  }
  header,
  .actions,
  form,
  label {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    align-items: center;
  }
  header,
  .actions {
    flex: none;
  }
  /* Reserve the same space for draft, count and progress at every width. */
  .summary {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1 0 215px;
    min-height: 24px;
    font-size: var(--font-size-xs);
  }
  .summary button {
    padding: 2px 6px;
  }
  .source {
    flex: 1;
    min-width: 40px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-muted);
  }
  .offset {
    white-space: nowrap;
  }
  .warning {
    color: var(--warn);
  }
  .close {
    margin-left: auto;
    padding: 2px 6px;
    font-size: var(--font-size-lg);
  }
  .close::before {
    content: '×';
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  [aria-expanded='true'],
  .reference-rows button[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--selection);
  }
  .hint,
  .reference-rows strong {
    color: var(--text-muted);
    font-size: var(--font-size-xs);
  }
  p,
  h3,
  h4,
  pre {
    margin: 5px 0;
  }
  input[inputmode] {
    width: 110px;
  }
  [role='alert'] {
    color: var(--err);
  }
  .settings,
  .reference-rows {
    overflow: auto;
    min-height: 58px;
    background: var(--surface-panel);
  }
  .settings,
  .reference-rows section {
    padding: 6px;
  }
  .reference-rows button {
    display: flex;
    flex-direction: column;
    width: 100%;
    text-align: left;
    /* Keep two short matches visible above the expanded cue diagnostics. */
    padding-block: calc(var(--control-pad-y) - 2px);
    gap: 2px;
    border-radius: 0;
    background: var(--surface-panel);
    border-color: transparent;
    border-bottom-color: var(--line-strong);
    white-space: normal;
    outline-offset: -2px;
  }
  .reference-rows strong {
    font-family: var(--font-mono);
    font-weight: 500;
  }
  .reference-rows span,
  pre {
    font-size: var(--font-size-lg);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-width: 100%;
  }
  pre {
    font-family: inherit;
  }
</style>
