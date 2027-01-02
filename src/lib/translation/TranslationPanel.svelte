<script lang="ts">
  import { fromAction } from 'svelte/attachments';
  import { interfaceText } from '../i18n/interface.svelte';
  import ReferenceEncoding from './ReferenceEncoding.svelte';
  import { watchMemoryCollapse } from './memory-focus';
  import LanguageFields from './LanguageFields.svelte';
  import { onMount, tick } from 'svelte';
  import type { TranslationLanguages } from '../client';
  import type { DocumentSession } from '../document/document-session.svelte';
  import type {
    MemoryOperation,
    TranslationSession,
  } from './translation-session.svelte';
  import { formatTime } from '../timeline/timeline';
  let {
    subtitles,
    session,
    disabled,
    onload,
    onencoding,
    onoffset,
    onlanguages,
    onmemory,
    ondetach,
    onclose,
  }: {
    subtitles: DocumentSession;
    session: TranslationSession;
    disabled: boolean;
    onload: (copy: boolean) => void;
    onencoding: () => void;
    onoffset: (offset: number) => Promise<boolean>;
    onlanguages: (languages: TranslationLanguages) => Promise<boolean>;
    onmemory: (operation: MemoryOperation) => Promise<boolean>;
    ondetach: () => void;
    onclose: () => void;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'translation'));
  function warningText(
    warning: NonNullable<
      NonNullable<TranslationSession['page']>['rows'][number]['warning']
    >,
  ) {
    if (warning.kind === 'tooLong')
      return t('tooLong', { limit: warning.value });
    if (warning.kind === 'markup') {
      const ui = interfaceText();
      const key = `markup_${warning.value}` as const;
      if (ui.exists(`findings:${key}`))
        return ui.getFixedT(null, 'findings')(key);
    }
    return t('unavailable');
  }
  const doc = $derived(subtitles.snapshot);
  const reference = $derived(doc.translation?.reference);
  const languages = $derived(doc.translation?.languages);
  let languageDraft = $state<TranslationLanguages | null>(null);
  let options = $state(false);
  let optionsButton = $state<HTMLButtonElement>();
  let offsetSubmit = $state<HTMLButtonElement>();
  const estimated = $derived(
    reference && ['ambiguous', 'likely'].includes(reference.decoding.evidence),
  );
  // Both forms advance the same translation epoch. Only reset the submitted
  // fields during our serialized action. A new target resets the whole panel.
  let applying: 'offset' | 'languages' | 'memory' | null = $state(null);
  const memoryErrorId = $props.id();
  let stopWatching: (() => void) | undefined;
  let memoryTitle: HTMLButtonElement;
  let memoryDismiss = $state<HTMLButtonElement>();
  function revealMemoryFeedback(row: HTMLElement) {
    row.scrollIntoView({ block: 'nearest' });
  }
  async function changeMemory(operation: MemoryOperation) {
    const before = document.activeElement;
    const generation = doc.generation;
    applying = 'memory';
    try {
      await onmemory(operation);
      await tick();
      if (
        generation === doc.generation &&
        document.activeElement === document.body
      ) {
        // A recovered link can put a long path between the title and warning.
        const trigger =
          before instanceof HTMLButtonElement && before.isConnected
            ? before
            : memoryTitle;
        (memoryDismiss ?? trigger)?.focus();
      }
    } finally {
      applying = null;
    }
  }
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
  let previousEpoch = -1;
  let previousGeneration = -1;
  $effect(() => {
    const epoch = doc.translation?.epoch ?? 0;
    const replaced = previousGeneration !== doc.generation;
    if (replaced || epoch !== previousEpoch) {
      previousGeneration = doc.generation;
      previousEpoch = epoch;
      if (replaced || applying === 'languages') languageDraft = null;
      else if (
        applying !== 'offset' &&
        applying !== 'memory' &&
        languageDraft
      ) {
        // The reference changed within the same target. Keep the target edit
        // verbatim (even an empty input), never the previous source draft.
        languageDraft =
          languageDraft.target !== (languages?.target ?? null)
            ? {
                source: languages?.source ?? null,
                target: languageDraft.target,
              }
            : null;
      }
      if (replaced || (applying !== 'languages' && applying !== 'memory')) {
        offsetText = String(reference?.offsetMs ?? 0);
        offsetError = '';
        options = applying === 'offset' && !!languageDraft;
      }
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
  onMount(() => () => {
    if (session.encoding) session.cancel();
    session.request(subtitles.snapshot, null, 0, null, false);
  });
  async function applyLanguages(value: TranslationLanguages) {
    applying = 'languages';
    try {
      // A case-only change can succeed without advancing the epoch.
      if (await onlanguages(value)) languageDraft = null;
    } finally {
      applying = null;
    }
  }
  async function applyOffset() {
    const value = Number(offsetText);
    if (!/^[+-]?\d+$/.test(offsetText.trim()) || !Number.isSafeInteger(value)) {
      offsetError = t('wholeNumber');
      return;
    }
    offsetError = '';
    const before = document.activeElement;
    const target = doc.generation;
    if (value === reference?.offsetMs) options = !!languageDraft;
    else {
      applying = 'offset';
      try {
        await onoffset(value);
      } finally {
        applying = null;
      }
    }
    await tick();
    if (
      target === doc.generation &&
      (document.activeElement === document.body ||
        document.activeElement === before)
    )
      (options ? offsetSubmit : optionsButton)?.focus();
  }
  const time = (ms: number) => (ms < 0 ? '−' : '') + formatTime(Math.abs(ms));
</script>

{#snippet memoryControls()}
  {const path = $derived(doc.translation?.memoryPath)}
  {let expanded = $state(false)}
  <div class="memory">
    <button
      type="button"
      bind:this={memoryTitle}
      aria-expanded={expanded}
      {@attach () => () => stopWatching?.()}
      onclick={(event) => {
        stopWatching?.();
        expanded = !expanded;
        if (
          !expanded &&
          event.detail === 0 &&
          document.activeElement === memoryTitle
        )
          stopWatching = watchMemoryCollapse(memoryTitle);
      }}
    >
      {t('memory')}{#if path}
        · <bdi>{path.split(/[\\/]/).pop()}</bdi>{/if}
    </button>
    {#if expanded && path}
      <p><bdi>{path}</bdi></p>
      <p class="hint">{t('memoryLinked')}</p>
      <div class="actions">
        <button {disabled} onclick={() => changeMemory('relocate')}>
          {t('locateMemory')}
        </button>
        <button {disabled} onclick={() => changeMemory('detach')}>
          {t('detachMemory')}
        </button>
      </div>
    {:else if expanded}
      <p class="hint">{t('memoryHelp')}</p>
      <div class="actions">
        <button {disabled} onclick={() => changeMemory('create')}>
          {t('createMemory')}
        </button>
        <button {disabled} onclick={() => changeMemory('attach')}>
          {t('attachMemory')}
        </button>
      </div>
    {/if}
  </div>
{/snippet}

{#snippet languageFields()}
  <LanguageFields
    {disabled}
    {languages}
    hasReference={!!reference}
    bind:draft={languageDraft}
    onapply={applyLanguages}
  />
{/snippet}

{#snippet files()}
  <div class="actions">
    <button disabled={disabled || !doc.loaded} onclick={() => onload(false)}>
      {reference ? t('replace') : t('attach')}
    </button>
    <button {disabled} onclick={() => onload(true)}>{t('copy')}</button>
    {#if reference}
      <button {disabled} onclick={ondetach}>{t('detach')}</button>
    {/if}
  </div>
{/snippet}

<section class="translation" aria-label={t('title')}>
  <header>
    <strong>{reference ? t('reference') : t('title')}</strong>
    {#if reference}
      <span class="source" title={reference.path}>
        {reference.path.split(/[\\/]/).pop()}
      </span>
      <span class="offset">
        {t('offset', {
          value: (reference.offsetMs > 0 ? '+' : '') + reference.offsetMs,
        })}
      </span>
    {/if}
    {#if estimated || doc.translation?.dirty}
      <div class="warnings">
        {#if estimated && reference}
          <button class="warning" {disabled} onclick={onencoding}>
            {t('guessed', { codec: reference.decoding.codec.toUpperCase() })}
          </button>
        {/if}
        {#if doc.translation?.dirty}
          <span class="warning" title={t('unsavedHelp')}>{t('unsaved')}</span>
        {/if}
      </div>
    {/if}
    {#if reference}
      <button
        {disabled}
        bind:this={optionsButton}
        aria-expanded={options}
        onclick={() => (options = !options)}
      >
        {t('options')}
      </button>
    {/if}
    <button
      class="close"
      data-variant="quiet"
      aria-label={t('close')}
      title={t('close')}
      {disabled}
      onclick={close}
    >
      <span class="sr-only">{t('close')}</span>
    </button>
  </header>

  {#if doc.loaded}
    <div
      class={[
        'direction',
        { 'sr-only': !languages?.source && !languages?.target },
      ]}
      role="status"
      aria-atomic="true"
    >
      <span class="sr-only">{t('sourceLanguage')}</span>
      {languages?.source ?? t('unset')} →
      <span class="sr-only">{t('targetLanguage')}</span>
      {languages?.target ?? t('unset')}
    </div>
  {/if}
  {#if session.encoding}
    <ReferenceEncoding
      choice={session.encoding}
      hasSourceLanguage={!!languages?.source}
    />
  {:else if !reference}
    {@render files()}
    <p>
      {t('intro')}
    </p>
    {#if doc.loaded}{@render languageFields()}{@render memoryControls()}{/if}
  {:else if options}
    {const reading = $derived(reference.decoding)}
    <div class="settings">
      <p>{t('encodingLabel', { codec: reading.codec.toUpperCase() })}</p>
      {#if reference.format !== 'vtt' && !['ascii', 'bom'].includes(reading.evidence)}
        <button {disabled} onclick={onencoding}>{t('chooseEncoding')}</button>
      {/if}
      <form
        onsubmit={(event) => {
          event.preventDefault();
          void applyOffset();
        }}
      >
        <label>
          {t('offsetLabel')}
          <input
            aria-label={t('offsetField')}
            inputmode="numeric"
            bind:value={offsetText}
            {disabled}
          />
        </label>
        <button {disabled} bind:this={offsetSubmit}>{t('apply')}</button>
      </form>
      {#if offsetError}<p role="alert">{offsetError}</p>{/if}
      <p class="hint">
        {t('offsetHelp')}
      </p>
      {@render languageFields()}
      {@render memoryControls()}
      {@render files()}
      <p class="hint">{t('saveHelp')}</p>
      <p>
        {reference.path} · {reference.format.toUpperCase()} · {t('cues', {
          count: reference.cues,
        })}
      </p>
      <button
        {disabled}
        onclick={() => {
          options = false;
          session.retry();
        }}
      >
        {t('refresh')}
      </button>
      <p class="hint">
        {t('viewHelp')}
      </p>
    </div>
  {:else}
    <div class="actions">
      <select aria-label={t('view')} bind:value={session.browse} {disabled}>
        <option value={false}>{t('matching')}</option>
        <option value={true}>{t('browse')}</option>
      </select>
      <label>
        <input type="checkbox" bind:checked={session.raw} {disabled} />
        {t('raw')}
      </label>
      <div class="summary">
        {#if session.loading || slowQuery}
          <span role="status">
            {session.loading ? t('loading') : t('reading')}
          </span>
          <button aria-label={t('cancel')} onclick={() => session.cancel()}>
            {interfaceText().t('workspace:cancel')}
          </button>
        {:else if !session.browse && subtitles.dirty}
          <span class="warning" role="status">{t('draft')}</span>
        {:else if session.page && session.page.total > 0}
          <span role="status" class="hint">
            {t(session.browse ? 'referenceCount' : 'matchingCount', {
              count: session.page.total,
            })}
          </span>
        {/if}
      </div>
    </div>
    {#if !session.browse && !subtitles.cue}
      <p role="status">{t('select')}</p>
    {:else if session.page}
      {#if session.page.total === 0}
        <p role="status">
          {session.browse ? t('empty') : t('noMatch')}
        </p>
      {:else}
        <div
          class="reference-rows"
          role="group"
          aria-label={t('list')}
          {@attach fromAction(restoreScroll)}
          onscroll={(event) =>
            (session.scrollTop = event.currentTarget.scrollTop)}
        >
          {#each session.page.rows as row (row.index)}
            {const text = $derived(
              session.raw ? row.raw : (row.reading ?? row.raw),
            )}
            {const selected = $derived(session.selected === row.index)}
            <button
              aria-pressed={selected}
              {disabled}
              onclick={() => (session.selected = selected ? null : row.index)}
            >
              <strong>
                #{row.index + 1} · {time(row.startMs)} → {time(row.endMs)}
              </strong>
              <span>
                <span lang={languages?.source ?? ''}>
                  {text}
                </span>{#if row.truncated}{t('excerpt')}{/if}
              </span>
            </button>
            {#if selected && session.page.selected?.index === row.index}
              {const detail = $derived(session.page.selected)}
              <section aria-label={t('selected')}>
                <h3>{t('cue', { number: detail.index + 1 })}</h3>
                {#if detail.warning}<p>{warningText(detail.warning)}</p>{/if}
                {#if detail.timed || detail.layout}
                  <p class="hint">
                    {t(
                      detail.timed && detail.layout
                        ? 'both'
                        : detail.timed
                          ? 'timed'
                          : 'layout',
                    )}
                  </p>
                {/if}
                <h4>{t('readingText')}</h4>
                <pre
                  lang={detail.reading == null
                    ? undefined
                    : (languages?.source ?? '')}>{detail.reading ??
                    t('unavailable')}</pre>
                <h4>{t('raw')}</h4>
                <pre lang={languages?.source ?? ''}>{detail.raw}</pre>
                {#if detail.truncated}<p>
                    {t('truncated')}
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
            >
              {t('previous')}
            </button>
            <button
              disabled={disabled || session.offset + 100 >= session.page.total}
              onclick={() => session.moveToPage(session.offset + 100)}
            >
              {t('next')}
            </button>
          </div>
        {/if}
      {/if}
    {:else if !disabled && !session.error && !session.loading && !session.querying}
      <button onclick={() => session.retry()}>{t('refresh')}</button>
    {/if}
  {/if}
  {#if !session.encoding && (!reference || options) && (session.loading || slowQuery)}
    <div
      class="actions"
      {@attach applying === 'memory' ? revealMemoryFeedback : undefined}
    >
      <span role="status">
        {applying === 'memory'
          ? t('checkingMemory')
          : session.loading
            ? t('loading')
            : t('reading')}
      </span>
      <button onclick={() => session.cancel()}>
        {applying === 'memory' ? t('cancelMemory') : t('cancel')}
      </button>
    </div>
  {/if}
  {#if session.error}
    <div
      class="feedback"
      role={session.memoryFailed ? undefined : 'alert'}
      {@attach session.memoryFailed ? revealMemoryFeedback : undefined}
    >
      {#if session.memoryFailed}
        <!-- Keep the alert out of the button's ancestors. Orca otherwise
             reads both the ancestor and the description on focus. -->
        <span title={session.detail}>
          <span role="alert">
            <span id={memoryErrorId}>{session.error}</span>
          </span>
        </span>
        <button
          bind:this={memoryDismiss}
          aria-describedby={memoryErrorId}
          {disabled}
          onclick={() => {
            session.dismissMemoryError();
            (memoryTitle ?? optionsButton)?.focus();
          }}
        >
          {interfaceText().t('workspace:dismiss')}
        </button>
      {:else}
        <span title={session.detail}>{session.error}</span>
        <button {disabled} onclick={() => session.retry()}>{t('retry')}</button>
      {/if}
    </div>
  {/if}
</section>

<style>
  .translation {
    container-type: inline-size;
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
  /* WebKit adds its own menu inset. Leave room for the status alongside
     expanded labels so it doesn't push the first match out of sight. */
  .actions select {
    padding: 2px 4px;
  }
  /* Reserve the same space for draft, count and progress at every width. */
  .summary {
    display: flex;
    align-items: center;
    gap: 6px;
    flex: 1 0 min(176px, 100%);
    min-width: 0;
    min-height: max(24px, 2.5em);
    line-height: 1.2;
    font-size: var(--font-size-xs);
  }
  button,
  select,
  input,
  label {
    max-width: 100%;
    min-width: 0;
  }
  button {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .summary button {
    flex: none;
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
  .memory {
    flex: none;
    padding-block: 6px;
    border-top: 1px solid var(--line-strong);
  }
  .memory > button {
    scroll-margin-block: 4px;
    text-align: start;
    font-weight: 600;
  }
  .memory > button::before {
    content: '';
    display: inline-block;
    margin-inline-end: 0.4em;
    border: 0.35em solid transparent;
    border-inline-start: 0.5em solid currentColor;
    border-inline-end: 0;
  }
  .memory > button[aria-expanded='true']::before {
    transform: rotate(90deg);
  }
  .direction {
    font-weight: 600;
  }
  .offset {
    font-variant-numeric: tabular-nums;
  }
  .warnings {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    align-items: center;
    min-width: 0;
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
  @container (max-width: 36em) {
    header:has(.source) {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) auto;
      grid-template-areas: 'name file close' 'offset warning options';
    }
    header strong {
      grid-area: name;
    }
    .source {
      grid-area: file;
      min-width: 0;
    }
    .offset {
      grid-area: offset;
      line-height: 1.2;
      min-height: 2.5em;
      display: flex;
      align-items: center;
    }
    header .warnings {
      grid-area: warning;
    }
    header button[aria-expanded] {
      grid-area: options;
    }
    header .close {
      grid-area: close;
    }
  }
  @container (max-width: 24em) {
    header:has(.source) {
      grid-template-columns: minmax(0, 3fr) minmax(0, 2fr);
      grid-template-areas: 'name close' 'file warning' 'offset options';
    }
    header .warnings {
      justify-content: flex-end;
    }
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
  /* Leave room for the focus outline at the panel's scroll edge. */
  .translation > .actions,
  .translation > .feedback {
    scroll-margin-block: 4px;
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
  .reference-rows {
    flex: 1 0 58px;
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
