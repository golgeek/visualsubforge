<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  const t = $derived(interfaceText().getFixedT(null, 'timing'));
  import { onMount, untrack } from 'svelte';
  import {
    batchTimingStart,
    batchTimingView,
    batchTimingCancel,
    type BatchTimingRequest,
    type BatchTimingView,
    type ReviewSelection,
  } from '../client';
  import type { DocumentSession } from '../document/document-session.svelte';
  import {
    TimingRepairSession,
    type LiveTimingReview,
  } from './timing-repair-session.svelte';
  import { sameBatchRequest, type ShiftTarget } from './batch-timing';
  import { timingGhosts, type TimingPreview } from './review-preview';
  import { formatTime } from '../timeline/timeline';
  import type { WorkspaceActivity } from '../workspace/workspace-activity.svelte';
  let {
    activity,
    subtitles,
    mediaSession,
    playhead,
    target,
    context,
    filteredIds,
    previewIds,
    onpreview,
    onclose,
  }: {
    activity: WorkspaceActivity;
    subtitles: DocumentSession;
    mediaSession: () => number;
    playhead: () => number | null;
    target: ShiftTarget;
    context: () => string;
    filteredIds: () => number[];
    previewIds: () => readonly number[];
    onpreview: (value: TimingPreview | null) => void;
    onclose: (accepted?: boolean) => void;
  } = $props();
  let dialog: HTMLDialogElement;
  let offsetField = $state<HTMLInputElement>();
  type Scope = ShiftTarget['defaultScope'] | 'filtered' | 'playhead';
  let scope = $state<Scope>(untrack(() => target.defaultScope));
  let scopePlayhead = $state<number | null>(untrack(() => target.playhead));
  const currentTarget = $derived(
    subtitles.snapshot.generation === target.generation &&
      mediaSession() === target.session,
  );
  const primaryIndex = $derived(
    subtitles.snapshot.cues.findIndex((cue) => cue.id === target.primary),
  );
  const scopeIds = $derived.by(() => {
    if (!currentTarget) return [];
    const cues = subtitles.snapshot.cues;
    switch (scope) {
      case 'all':
        return null;
      case 'selected':
        return target.ids;
      case 'filtered':
        return filteredIds();
      case 'following':
        return primaryIndex < 0
          ? []
          : cues.slice(primaryIndex).map((cue) => cue.id);
      case 'playhead': {
        const position = scopePlayhead;
        return position === null
          ? []
          : cues.filter((cue) => cue.startMs >= position).map((cue) => cue.id);
      }
    }
  });
  const scopeCount = $derived(
    scopeIds?.length ?? subtitles.snapshot.cues.length,
  );
  let excluded = $state<number[]>([]);
  let offset = $state('100');
  let operation = $state<'shift' | 'align'>('shift');
  let anchor = $state<number | null>(untrack(() => target.playhead));
  const amount = $derived(Number(offset));
  const valid = $derived(
    /^[+-]?\d+$/.test(offset.trim()) &&
      Number.isSafeInteger(amount) &&
      amount !== 0 &&
      Math.abs(amount) <= 35_999_999_999 &&
      amount % (subtitles.snapshot.format?.timeStepMs ?? 1) === 0,
  );
  const request = $derived.by<BatchTimingRequest | null>(() => {
    const ids = scopeIds;
    const scope: BatchTimingRequest['scope'] =
      ids === null ? { kind: 'all' } : { kind: 'selected', cueIds: ids };
    if (operation === 'align')
      return anchor !== null && (ids === null || ids.length > 0)
        ? { scope, change: { kind: 'align', playheadMs: anchor } }
        : null;
    return valid && (ids === null || ids.length > 0)
      ? {
          scope,
          change: {
            kind: 'shift',
            earlier: amount < 0,
            amountMs: Math.abs(amount),
          },
        }
      : null;
  });
  const baseKey = $derived(
    JSON.stringify([
      subtitles.snapshot.generation,
      subtitles.snapshot.revision,
      mediaSession(),
      scope,
      scopePlayhead,
      scopeIds,
      offset,
      operation,
      anchor,
      context(),
    ]),
  );
  let exclusionKey = $state('');
  const selection = (): ReviewSelection => ({
    scope: scopeIds,
    excluded: exclusionKey === baseKey ? excluded : [],
  });
  function toggle(id: number, checked: boolean) {
    if (currentPage) held = { page: currentPage, inputs };
    const previous = exclusionKey === baseKey ? excluded : [];
    exclusionKey = baseKey;
    excluded = checked
      ? previous.filter((value) => value !== id)
      : [...previous, id];
  }
  const live: LiveTimingReview = {
    enabled: () => currentTarget && request !== null,
    pageKey: () => baseKey,
    activity: untrack(() => activity),
    selection,
    context: () => baseKey,
    previewIds: () => previewIds(),
  };
  const session = untrack(
    () =>
      new TimingRepairSession<BatchTimingView, BatchTimingRequest | null>(
        subtitles,
        mediaSession,
        {
          start: (media, document, input, subset) =>
            input
              ? batchTimingStart(media, document, input, subset)
              : Promise.reject(new Error(t('valid'))),
          purpose: 'batch',
          view: batchTimingView,
          cancel: batchTimingCancel,
          accept: (id, doc) => subtitles.acceptBatchTiming(id, doc),
        },
        () => request,
        [''],
        sameBatchRequest,
        live,
      ),
  );
  const view = $derived(session.view);
  // A checkbox edit may keep its keyed DOM page while Rust prepares the subset.
  // Only the current session proposal can authorize Apply.
  const inputs = $derived({
    key: baseKey,
    document: subtitles.snapshot,
    dirty: subtitles.dirty,
  });
  let held = $state.raw<{
    page: BatchTimingView;
    inputs: typeof inputs;
  } | null>(null);
  let changingPage = $state(false);
  const reviewedPage = $derived(
    session.current && view?.phase === 'reviewing' ? view : null,
  );
  const currentPage = $derived(changingPage ? null : reviewedPage);
  const page = $derived(
    currentPage ??
      (held?.inputs === inputs &&
      currentTarget &&
      !session.error &&
      (!view || view.phase === 'reviewing' || view.phase === 'preparing')
        ? held.page
        : null),
  );
  const navPage = $derived(reviewedPage ?? page);
  const pagingBusy = $derived(!currentPage || session.pending);
  let previousButton = $state<HTMLButtonElement>();
  let nextButton = $state<HTMLButtonElement>();
  async function changePage(offset: number) {
    if (pagingBusy) return;
    held = null;
    changingPage = true;
    try {
      await session.page(offset);
      // Move focus before restoring native disabled at either end of the list.
      if (
        reviewedPage &&
        document.activeElement === nextButton &&
        reviewedPage.offset + reviewedPage.rows.length >= reviewedPage.total
      )
        previousButton?.focus();
      else if (
        reviewedPage?.offset === 0 &&
        document.activeElement === previousButton
      )
        nextButton?.focus();
    } finally {
      changingPage = false;
    }
  }
  $effect(() => {
    const preview =
      session.current && session.preview && session.previewDocument
        ? {
            document: session.previewDocument,
            ghosts: timingGhosts(session.preview),
          }
        : null;
    untrack(() => onpreview(preview));
  });
  onMount(() => {
    dialog.showModal();
    offsetField?.focus();
    offsetField?.select();
    return () => {
      session.dispose();
      onpreview(null);
    };
  });
  async function accept() {
    if (await session.accept()) onclose(true);
  }
  const time = (value: number | null) =>
    value === null ? '—' : formatTime(value);
</script>

<dialog
  class="timing-review"
  bind:this={dialog}
  aria-labelledby="shift-title"
  oncancel={(event) => {
    event.preventDefault();
    if (session.canClose) onclose();
  }}
>
  <header><h2 id="shift-title">{t('title')}</h2></header>
  <div class="review-content">
    <label>
      {t('scope')}
      <select
        aria-label={t('scopeLabel')}
        bind:value={scope}
        disabled={!session.canClose}
        onchange={(event) => {
          if (event.currentTarget.value === 'playhead')
            scopePlayhead = playhead();
        }}
      >
        <option value="selected">{t('selected')}</option>
        <option value="following" disabled={primaryIndex < 0}>
          {t('following')}
        </option>
        <option value="filtered">{t('filtered')}</option>
        <option value="all">{t('all')}</option>
        <option
          value="playhead"
          disabled={playhead() === null && scope !== 'playhead'}
        >
          {t('playhead')}
        </option>
      </select>
    </label>
    <p class="scope-count">
      {scope === 'following' && primaryIndex >= 0
        ? t('remaining', { row: primaryIndex + 1, count: scopeCount })
        : t('scopeCount', { count: scopeCount })}
    </p>
    {#if scope === 'playhead'}
      <p>
        {t('from', { time: time(scopePlayhead) })}
        <button
          disabled={!session.canClose || playhead() === null}
          onclick={() => (scopePlayhead = playhead())}
        >
          {t('captureScope')}
        </button>
      </p>
    {/if}
    <label>
      {t('operation')}
      <select
        aria-label={t('batch')}
        bind:value={operation}
        disabled={session.accepting}
      >
        <option value="shift">{t('shift')}</option><option value="align">
          {t('align')}
        </option>
      </select>
    </label>
    {#if operation === 'align'}<p>
        {anchor === null
          ? t('captureHelp')
          : t('captured', { time: formatTime(anchor) })}
      </p>
      <button
        disabled={session.accepting || playhead() === null}
        onclick={() => (anchor = playhead())}
      >
        {t('capturePaused')}
      </button>
    {:else}
      <label>
        {t('by')}
        <input
          aria-label={t('offset')}
          bind:this={offsetField}
          bind:value={offset}
          inputmode="numeric"
          disabled={session.accepting}
        /> ms
      </label>
      <p>
        {t('help')}
      </p>
      {#if !valid}<p role="alert">
          {t('invalid', { step: subtitles.snapshot.format?.timeStepMs ?? 1 })}
        </p>{/if}
    {/if}
    {#if !currentTarget}
      <p role="alert">
        {t('reopen')}
      </p>
    {:else if subtitles.dirty}
      <p>
        {t('dirty')}
      </p>
      <button
        disabled={!session.canStart}
        onclick={() => void session.applyDraft()}
      >
        {t('applyDraft')}
      </button>
    {:else if !scopeCount}
      <p role="status">{t('empty')}</p>
    {:else if request && !session.error && !session.retrying}
      <p
        role="status"
        class="pending"
        data-size={operation === 'align'
          ? t('aligned', {
              count: scopeCount,
              time: '00:00:00,000',
              offset: '−35999999999',
            })
          : t('updating')}
      >
        <span>
          {session.accepting
            ? t('applying')
            : !session.current || session.pending || session.running || !view
              ? t('updating')
              : view.phase !== 'reviewing'
                ? t(view.phase)
                : operation === 'align' &&
                    view.alignedMs != null &&
                    view.offsetMs != null
                  ? t('aligned', {
                      count: view.changed,
                      time: time(view.alignedMs),
                      offset:
                        (Number(view.offsetMs) > 0 ? '+' : '') + view.offsetMs,
                    })
                  : t('changes', { count: view.changed })}
        </span>
      </p>
    {/if}
    {#if session.error || session.retrying || view?.phase === 'stale' || view?.phase === 'failed'}
      <p
        role={session.retrying ? 'status' : 'alert'}
        id="shift-preview-error"
        title={session.detail || undefined}
      >
        {session.retrying ? t('updating') : session.error || t('stale')}
      </p>
      {#if !subtitles.dirty}<button
          aria-describedby="shift-preview-error"
          aria-disabled={session.retrying}
          aria-busy={session.retrying}
          onclick={() => session.retry()}
        >
          {t('retry')}
        </button>{/if}
    {/if}
    {#if view?.selectionError}<p role="alert" title={view.selectionError}>
        {t('coupled')}
      </p>{/if}
    {#if page}
      <div class="changes" aria-busy={!currentPage}>
        {#each page.rows as row (row.cueId)}
          <label class="change">
            <input
              type="checkbox"
              aria-label={t('include', { number: row.cueIndex + 1 })}
              checked={currentPage
                ? row.selected
                : !excluded.includes(Number(row.cueId))}
              disabled={session.accepting}
              onchange={(event) =>
                toggle(Number(row.cueId), event.currentTarget.checked)}
            />
            <span>
              <strong>{t('cue', { number: row.cueIndex + 1 })}</strong><small>
                {t('start', {
                  before: time(row.oldStartMs),
                  after: time(row.newStartMs),
                })}<br />{t('end', {
                  before: time(row.oldEndMs),
                  after: time(row.newEndMs),
                })}
              </small>
            </span>
          </label>
        {/each}
      </div>
    {/if}
    {#if navPage && navPage.total > 100}
      <nav aria-label={t('pages')} aria-busy={changingPage}>
        <button
          bind:this={previousButton}
          disabled={!pagingBusy && !navPage.offset}
          aria-disabled={pagingBusy || !navPage.offset}
          onclick={() => changePage(Math.max(0, navPage.offset - 100))}
        >
          {t('previous')}
        </button>
        <span>
          {navPage.offset + 1}–{navPage.offset + navPage.rows.length} / {navPage.total}
        </span>
        <button
          bind:this={nextButton}
          disabled={!pagingBusy &&
            navPage.offset + navPage.rows.length >= navPage.total}
          aria-disabled={pagingBusy ||
            navPage.offset + navPage.rows.length >= navPage.total}
          onclick={() => changePage(navPage.offset + 100)}
        >
          {t('next')}
        </button>
      </nav>
    {/if}
    {#if previewIds().length > 200}<p class="hint">
        {t('limit')}
      </p>{/if}
    <p class="hint">{t('undo')}</p>
  </div>
  <footer>
    <button disabled={!session.canClose} onclick={() => onclose()}>
      {t('close')}
    </button>
    <button
      class="apply"
      data-size={t('applyChanges', {
        count: Math.max(subtitles.snapshot.cues.length, 2),
      })}
      data-variant="primary"
      disabled={!session.canAccept}
      onclick={() => void accept()}
    >
      <span>
        {currentPage
          ? t('applyChanges', { count: currentPage.changed })
          : t('apply')}
      </span>
    </button>
  </footer>
</dialog>

<style>
  .timing-review {
    width: min(34rem, calc(100% - 2rem));
    /* Keep the dialog anchored when the preview or its status changes. */
    height: min(44rem, calc(100% - 2rem));
    overflow-wrap: anywhere;
    padding: 0;
  }
  .timing-review[open] {
    display: flex;
    flex-direction: column;
  }
  header,
  footer,
  .review-content {
    padding: 12px 16px;
  }
  header {
    border-bottom: 1px solid var(--line);
  }
  h2 {
    margin: 0;
    font-size: var(--font-size-lg);
  }
  .scope-count {
    color: var(--text);
  }
  .review-content {
    flex: 1;
    min-height: 0;
    overflow: auto;
  }
  .review-content > label {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;

    margin-block-end: 4px;
  }
  select,
  button {
    max-width: 100%;
    min-width: 0;
    white-space: normal;
  }
  .apply,
  .pending {
    display: grid;
    font-variant-numeric: tabular-nums;
  }
  .apply {
    place-items: center;
  }
  [data-size]::before,
  [data-size] > span {
    grid-area: 1/1;
  }
  [data-size]::before {
    content: attr(data-size);
    visibility: hidden;
  }
  footer {
    flex: none;
    display: flex;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
    border-top: 1px solid var(--line);
  }
  p {
    line-height: 1.4;
    margin: 8px 0;
    color: var(--text-muted);
  }
  [role='alert'] {
    color: var(--err);
  }
  input:not([type='checkbox']) {
    width: 100px;
  }
  .changes[aria-busy='true'] small {
    opacity: 0.65;
  }
  .change {
    display: flex;
    gap: 8px;
    padding: 8px 0;
    border-bottom: 1px solid var(--line);
    align-items: start;
  }
  small {
    display: block;
    font-variant-numeric: tabular-nums;
    color: var(--text-muted);
    margin-top: 4px;
  }
  nav {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    margin: 8px 0;
  }
  .hint {
    font-size: 11px;
  }
</style>
