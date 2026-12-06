<script lang="ts">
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
  import { countLabel } from '../ui/count-label';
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
              : Promise.reject(new Error('Enter a valid offset.')),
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
  <header><h2 id="shift-title">Shift / Align Cues</h2></header>
  <div class="review-content">
    <label
      >Scope <select
        aria-label="Review scope"
        bind:value={scope}
        disabled={!session.canClose}
        onchange={(event) => {
          if (event.currentTarget.value === 'playhead')
            scopePlayhead = playhead();
        }}
      >
        <option value="selected">List selection</option>
        <option value="following" disabled={primaryIndex < 0}
          >Current cue onward</option
        >
        <option value="filtered">Filtered list</option>
        <option value="all">Whole file</option>
        <option
          value="playhead"
          disabled={playhead() === null && scope !== 'playhead'}
          >At or after paused playhead</option
        >
      </select></label
    >
    <p class="scope-count">
      {scope === 'following' && primaryIndex >= 0
        ? `Row ${primaryIndex + 1} to end · `
        : ''}{countLabel(scopeCount, 'cue')} in scope
    </p>
    {#if scope === 'playhead'}
      <p>
        From {time(scopePlayhead)}
        <button
          disabled={!session.canClose || playhead() === null}
          onclick={() => (scopePlayhead = playhead())}
          >Capture scope playhead</button
        >
      </p>
    {/if}
    <label
      >Operation <select
        aria-label="Batch operation"
        bind:value={operation}
        disabled={session.accepting}
        ><option value="shift">Shift</option><option value="align"
          >Align earliest scoped start</option
        ></select
      ></label
    >
    {#if operation === 'align'}<p>
        {anchor === null
          ? 'To capture a playhead position, close the dialog, load or pause the video, and reopen Shift / Align Cues.'
          : `Captured playhead ${formatTime(anchor)}`}
      </p>
      <button
        disabled={session.accepting || playhead() === null}
        onclick={() => (anchor = playhead())}>Capture paused playhead</button
      >
    {:else}
      <label
        >Shift by <input
          aria-label="Shift offset in milliseconds"
          bind:this={offsetField}
          bind:value={offset}
          inputmode="numeric"
          disabled={session.accepting}
        /> ms</label
      >
      <p>
        Positive offsets move cues later. Negative offsets move them earlier.
      </p>
      {#if !valid}<p role="alert">
          Enter a nonzero whole-millisecond offset divisible by {subtitles
            .snapshot.format?.timeStepMs ?? 1}.
        </p>{/if}
    {/if}
    {#if !currentTarget}
      <p role="alert">
        The subtitles or media changed. Close and reopen Shift / Align Cues.
      </p>
    {:else if subtitles.dirty}
      <p>
        The current cue has an unapplied edit. Apply it to preview timings, or
        close to continue editing.
      </p>
      <button
        disabled={!session.canStart}
        onclick={() => void session.applyDraft()}>Apply cue draft</button
      >
    {:else if !scopeCount}
      <p role="status">Choose a scope containing cues.</p>
    {:else if request && !session.error}
      <p role="status">
        {session.accepting
          ? 'Applying timings…'
          : !session.current || session.pending || session.running
            ? 'Updating preview…'
            : view?.phase === 'reviewing'
              ? countLabel(view.changed, 'change')
              : view?.phase}
        {#if operation === 'align' && session.current && view?.alignedMs != null && view.offsetMs != null}
          · Target {time(view.alignedMs)} ({Number(view.offsetMs) > 0
            ? '+'
            : ''}{view.offsetMs} ms)
        {/if}
      </p>
    {/if}
    {#if session.error}<p role="alert">{session.error}</p>
    {/if}
    {#if session.error || view?.phase === 'stale' || view?.phase === 'failed'}<button
        onclick={() => session.retry()}>Retry preview</button
      >{/if}
    {#if view?.selectionError}<p role="alert">{view.selectionError}</p>{/if}
    {#if page}
      <div class="changes" aria-busy={!currentPage}>
        {#each page.rows as row (row.cueId)}
          <label class="change">
            <input
              type="checkbox"
              aria-label={`Include cue ${row.cueIndex + 1}`}
              checked={currentPage
                ? row.selected
                : !excluded.includes(Number(row.cueId))}
              disabled={session.accepting}
              onchange={(event) =>
                toggle(Number(row.cueId), event.currentTarget.checked)}
            />
            <span
              ><strong>Cue {row.cueIndex + 1}</strong><small
                >Start {time(row.oldStartMs)} → {time(row.newStartMs)}<br />End {time(
                  row.oldEndMs,
                )} → {time(row.newEndMs)}</small
              ></span
            >
          </label>
        {/each}
      </div>
    {/if}
    {#if navPage && navPage.total > 100}
      <nav aria-label="Timing proposal pages" aria-busy={changingPage}>
        <button
          bind:this={previousButton}
          disabled={!pagingBusy && !navPage.offset}
          aria-disabled={pagingBusy || !navPage.offset}
          onclick={() => changePage(Math.max(0, navPage.offset - 100))}
          >Previous</button
        >
        <span
          >{navPage.offset + 1}–{navPage.offset + navPage.rows.length} / {navPage.total}</span
        >
        <button
          bind:this={nextButton}
          disabled={!pagingBusy &&
            navPage.offset + navPage.rows.length >= navPage.total}
          aria-disabled={pagingBusy ||
            navPage.offset + navPage.rows.length >= navPage.total}
          onclick={() => changePage(navPage.offset + 100)}>Next</button
        >
      </nav>
    {/if}
    {#if previewIds().length > 200}<p class="hint">
        Preview shows the first 200 visible cues. Apply includes all selected
        changes across every page.
      </p>{/if}
    <p class="hint">One Undo step · Preview only until applied.</p>
  </div>
  <footer>
    <button disabled={!session.canClose} onclick={() => onclose()}>Close</button
    >
    <button
      class="apply"
      data-variant="primary"
      disabled={!session.canAccept}
      onclick={() => void accept()}
      >{currentPage
        ? `Apply ${countLabel(currentPage.changed, 'change')}`
        : 'Apply'}</button
    >
  </footer>
</dialog>

<style>
  .timing-review {
    width: min(34rem, calc(100% - 2rem));
    max-height: min(44rem, calc(100% - 2rem));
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
    min-height: 0;
    overflow: auto;
  }
  .review-content > label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    margin-inline-end: 8px;
    margin-block-end: 4px;
  }
  footer {
    flex: none;
    display: flex;
    justify-content: flex-end;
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
    align-items: center;
    gap: 6px;
    margin: 8px 0;
  }
  .hint {
    font-size: 11px;
  }
</style>
