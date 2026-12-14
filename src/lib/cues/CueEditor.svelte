<script lang="ts">
  import { getContext } from 'svelte';
  import { LiveFeedback } from '../authoring/live-feedback.svelte';
  import ChangeDetail from '../review/ChangeDetail.svelte';
  import type { ReviewChange } from '../client';
  import { settled } from '../ui/settled.svelte';
  import { countLabel } from '../ui/count-label';
  import type { CueEditing } from './cue-editing.svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import type { MediaSession } from '../media/media-session.svelte';
  import type { QualitySession } from '../quality/quality-session.svelte';
  import type { Workspace } from '../workspace/workspace.svelte';
  import type { CueFixes } from '../quality/cue-fixes.svelte';
  import CueIssueStrip from '../quality/CueIssueStrip.svelte';
  import TimecodeField from '../ui/TimecodeField.svelte';
  import CueMetrics from '../quality/CueMetrics.svelte';
  import { formatTime } from '../timeline/timeline';
  import { measurePaneControl } from '../layout/measure-pane-control';
  import {
    matchesShortcut,
    matchesBinding,
  } from '../workspace/action-registry';
  import type { TextFormat, QualityRule, ShortcutPreferences } from '../client';
  import type { AuthoringModal } from '../dialogs/workspace-modal.svelte';
  import CommentThreads from '../review/CommentThreads.svelte';
  import type { ReviewSession } from '../review/review-session.svelte';
  let {
    review,
    reviewChange = null,
    editing,
    shortcuts,
    fixes,
    subtitles,
    media,
    quality,
    workspace,
    metrics: showQualityMetrics,
    draftMetricError,
    textEditor = $bindable(),
    oneditorfocus,
    onmeasure,
    editorAbove = false,
    onmove,
    actions,
  }: {
    review?: ReviewSession;
    reviewChange?: ReviewChange | null;
    editing: CueEditing;
    shortcuts?: ShortcutPreferences;
    fixes: CueFixes;
    subtitles: DocumentSession;
    media: MediaSession;
    quality: QualitySession;
    workspace: Workspace;
    metrics: boolean;
    draftMetricError: string;
    textEditor: HTMLTextAreaElement | undefined;
    oneditorfocus: (focused: boolean) => void;
    editorAbove?: boolean;
    onmove?: () => void;
    onmeasure: (part: 'bar' | 'footer' | 'metrics', height: number) => void;
    actions: {
      showCueIssues: () => void;
      fixCurrentCue: () => void;
      reviewIssue: (rule: QualityRule) => void;
      openAuthoring: (kind: AuthoringModal) => Promise<void>;
      formatText: (style: TextFormat) => Promise<void>;
    };
  } = $props();
  const feedback = getContext<LiveFeedback | undefined>(LiveFeedback);
  let qualityHeight = $state(0);
  let readout = $state<HTMLDivElement>();
  let measuredFeedback = false;
  $effect(() => {
    // ResizeObserver reports on the next frame. Reserve or release the status
    // row before the first paint, even if the dialog closes on the same tick.
    const visible = !!feedback?.source;
    if (!readout || visible === measuredFeedback) return;
    measuredFeedback = visible;
    qualityHeight = Math.ceil(readout.getBoundingClientRect().height);
  });
  const removal = $derived(review?.selectedRemoval);
  let originalHeight = $state(0);
  $effect(() => {
    if (qualityHeight > 0)
      onmeasure(
        'metrics',
        qualityHeight + (reviewChange || removal ? originalHeight + 3 : 0),
      );
  });
  const status = $derived(media.status);
  const busy = $derived(workspace.busy);
  const confirming = $derived(workspace.confirming);
  const ready = $derived(workspace.ready);
  const doc = $derived(subtitles.snapshot);
  const cue = $derived(subtitles.cue);
  const selected = $derived(subtitles.selected);
  const draftDirty = $derived(subtitles.dirty);
  const errorId = $derived(
    subtitles.editError ? 'cue-commit-error' : undefined,
  );
  const timeStepMs = $derived(doc.format?.timeStepMs ?? 1);

  const report = $derived(quality.displayedList);
  const acceptedMetric = $derived(
    report?.selected?.data.cueId === String(selected) ? report.selected : null,
  );
  const draftMetric = $derived(
    draftDirty && quality.lastDraft?.data.cueId === String(selected)
      ? quality.lastDraft
      : null,
  );
  const lineMetric = $derived(draftMetric ?? acceptedMetric);
  const metricLabel = $derived(
    draftMetric
      ? 'Draft'
      : acceptedMetric
        ? 'Accepted'
        : draftDirty
          ? 'Draft'
          : 'Accepted',
  );
  const metricError = $derived(
    (draftDirty && (draftMetricError || quality.view?.draftError)) ||
      (!lineMetric && quality.error) ||
      quality.view?.error,
  );
  const pausedMetricStale = $derived(
    quality.paused &&
      !!acceptedMetric &&
      !!cue &&
      report?.key.revision !== doc.revision &&
      (!quality.retainingIndex || quality.checkingCue(cue.id)),
  );
  const updating = settled(
    () =>
      quality.refreshStarted &&
      showQualityMetrics &&
      !!cue &&
      (!quality.retainingIndex || quality.checkingCue(cue.id) || draftDirty) &&
      (quality.stale ||
        quality.view?.phase !== 'ready' ||
        (draftDirty && (!draftMetric || !!quality.view?.draftChecking))),
  );
  function editorKeydown(e: KeyboardEvent) {
    if (e.defaultPrevented || e.isComposing) return;
    if (editing.composing) {
      e.stopPropagation();
      return;
    }
    if (e.key === 'Escape' && workspace.canAct) {
      e.preventDefault();
      e.stopPropagation();
      if (!e.repeat) void editing.escape();
      return;
    }
    if (!(e.target instanceof HTMLTextAreaElement)) return;
    if (
      (e.metaKey || e.ctrlKey) &&
      !e.altKey &&
      !e.shiftKey &&
      !e.repeat &&
      ['b', 'i', 'u'].includes(e.key.toLowerCase())
    ) {
      e.preventDefault();
      void actions.formatText(
        e.key.toLowerCase() === 'b'
          ? 'bold'
          : e.key.toLowerCase() === 'i'
            ? 'italic'
            : 'underline',
      );
      return;
    }
    if (
      !e.repeat &&
      (shortcuts
        ? shortcuts.bindings.some(
            (binding) =>
              binding.action === 'apply' &&
              ['global', 'alternate', 'text'].includes(binding.mode) &&
              matchesBinding(binding, e),
          )
        : matchesShortcut('CmdOrCtrl+Return', e))
    ) {
      e.preventDefault();
      void workspace.run('apply', e);
    }
  }
</script>

<section
  class="editor panel"
  aria-label="Selected subtitle editor"
  onfocusin={(e) => {
    oneditorfocus(
      e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLSelectElement ||
        e.target instanceof HTMLTextAreaElement,
    );
    if (e.target instanceof HTMLTextAreaElement) editing.focusText();
  }}
  onfocusout={(e) => {
    oneditorfocus(false);
    if (
      e.target instanceof HTMLInputElement ||
      e.target instanceof HTMLTextAreaElement ||
      e.target instanceof HTMLSelectElement
    )
      editing.blur();
  }}
>
  <div
    class="editorbar"
    use:measurePaneControl={(height) => onmeasure('bar', height)}
  >
    {#if onmove}<button
        disabled={!workspace.canAct}
        aria-label={editorAbove
          ? 'Move editor below list'
          : 'Move editor above list'}
        onclick={onmove}>{editorAbove ? '↓' : '↑'}</button
      >{/if}
    <strong
      >{cue
        ? `Cue ${doc.cues.findIndex((c) => c.id === selected) + 1}`
        : 'Cue editor'}</strong
    >
    <TimecodeField
      label="Start"
      bind:value={subtitles.start}
      disabled={!cue}
      readonly={busy || editing.discarding}
      {timeStepMs}
      frameRate={status.loaded ? (status.nominalFrameRate ?? null) : null}
      {errorId}
      onerror={(message) => (subtitles.editError = message)}
      onkeydown={editorKeydown}
    />
    <TimecodeField
      label="End"
      bind:value={subtitles.end}
      disabled={!cue}
      readonly={busy || editing.discarding}
      {timeStepMs}
      frameRate={status.loaded ? (status.nominalFrameRate ?? null) : null}
      {errorId}
      onerror={(message) => (subtitles.editError = message)}
      onkeydown={editorKeydown}
    />
    {#if status.loaded}
      <button
        disabled={!cue ||
          busy ||
          !status.loaded ||
          media.settledPosition === null}
        onclick={() => {
          if (media.settledPosition !== null)
            subtitles.start = formatTime(
              Math.round((media.settledPosition * 1000) / timeStepMs) *
                timeStepMs,
            );
        }}>Start here</button
      ><button
        disabled={!cue ||
          busy ||
          !status.loaded ||
          media.settledPosition === null}
        onclick={() => {
          if (media.settledPosition !== null)
            subtitles.end = formatTime(
              Math.round((media.settledPosition * 1000) / timeStepMs) *
                timeStepMs,
            );
        }}>End here</button
      >
    {/if}
    {#if doc.format && subtitles.styled}
      <label
        >Style <select
          onkeydown={editorKeydown}
          aria-label="Cue style"
          aria-invalid={!!subtitles.editError}
          aria-describedby={errorId}
          bind:value={subtitles.style}
          disabled={!cue || busy || confirming || editing.discarding}
        >
          {#if cue && !doc.format.styles.some((style) => style.name === subtitles.style)}<option
              value={subtitles.style}>{subtitles.style} (undefined)</option
            >{/if}
          {#each doc.format.styles as style (style.name)}<option
              value={style.name}>{style.name}</option
            >{/each}
        </select></label
      >
      <button
        disabled={busy || confirming || !ready}
        onclick={() => void actions.openAuthoring('styles')}
        >Inspect styles…</button
      >
      <button
        type="button"
        disabled={busy || confirming || !ready}
        onclick={() => void actions.openAuthoring('fonts')}
        >Manage fonts…</button
      >
      <small
        >{doc.format.name.toUpperCase()} · {timeStepMs} ms · line breaks save as \N</small
      >
    {:else if doc.format?.name === 'vtt'}
      <small
        title="WebVTT settings, style/region records and identifiers are preserved. Native preview may omit CSS and region layout or show ruby annotations inline. Timed text may differ from browsers."
        >WebVTT · 1 ms · Preview may differ from browsers</small
      >
    {/if}
    {#if doc.loaded && doc.format?.name !== 'vtt'}
      <button
        type="button"
        disabled={busy || confirming || !ready}
        onclick={() => void workspace.run('convertSubtitles')}
        >Export subtitles…</button
      >
    {/if}
  </div>
  <div
    bind:this={readout}
    class="quality-readout"
    class:with-feedback={!!feedback?.source}
    use:measurePaneControl={(height) => (qualityHeight = height)}
  >
    {#if feedback?.source}
      <div class="live" aria-label="Live plugin feedback" role="group">
        <strong title={feedback.source}>{feedback.source} · Accepted</strong>
        <span title={feedback.error || feedback.status}>
          {feedback.error ||
            (cue
              ? feedback.status === undefined
                ? '…'
                : feedback.status || 'No status'
              : 'Select a cue')}
        </span>
        {#if feedback.error}
          <button onclick={() => feedback.retry()}>Retry</button>
        {/if}
        <button
          aria-label="Disable live feedback"
          onclick={() => feedback.disable()}>Off</button
        >
      </div>
    {/if}
    <CueIssueStrip
      {quality}
      {fixes}
      cueId={selected}
      disabled={!workspace.canAct}
      onfix={actions.fixCurrentCue}
      onexplanations={actions.showCueIssues}
      onreview={actions.reviewIssue}
    />
    {#if showQualityMetrics && cue}
      <div
        class="metric-slot"
        aria-busy={pausedMetricStale || updating.showUpdating}
      >
        {#if metricError}<span role="alert"
            >{draftDirty
              ? 'Draft metrics unavailable: '
              : 'Metrics unavailable: '}{metricError}</span
          >
        {:else if lineMetric && report}
          {#if pausedMetricStale}<span>Last checked</span>{/if}
          <CueMetrics
            value={lineMetric}
            profile={report.profile}
            label={metricLabel}
          />
        {:else}<span
            >{metricLabel} metrics {quality.paused
              ? 'paused'
              : 'pending'}…</span
          >{/if}
      </div>
    {/if}
  </div>

  <div class="text-area">
    <textarea
      onkeydown={editorKeydown}
      aria-label="Subtitle text"
      bind:this={textEditor}
      bind:value={subtitles.text}
      disabled={!cue && !draftDirty}
      readonly={busy || editing.discarding || !cue}
      placeholder="Select a subtitle to edit its text."
      spellcheck="false"
      class:commit-error={!!subtitles.editError}
      aria-invalid={!!subtitles.editError}
      aria-describedby={errorId}
      oncompositionstart={() => editing.composition(true)}
      oncompositionend={() => editing.composition(false)}></textarea>
    {#if showQualityMetrics && cue}<aside
        aria-label="Source line character counts"
        title={lineMetric?.linesTruncated
          ? 'First 20 source lines; wrapped display lines do not change the source counts'
          : 'Source line character counts; wrapped display lines do not change these counts'}
      >
        {#each lineMetric?.data.lineCharacters ?? [] as count, index (index)}<span
            >L{index + 1}: {count}</span
          >{:else}<span>L1: …</span>{/each}
        {#if lineMetric?.linesTruncated}<span
            >… {countLabel(lineMetric.lineCount, 'line')}</span
          >{/if}
      </aside>{/if}
  </div>
  {#if reviewChange || removal}<div
      class="original"
      aria-label="Original"
      use:measurePaneControl={(height) => (originalHeight = height)}
    >
      {#if review && review.removalCount > 1}
        <nav aria-label="Removed cues before this cue" class="removal-nav">
          <button
            aria-label="First removed cue"
            disabled={review.removalPosition === 0}
            onclick={() => void review?.goToRemoval(0)}>First</button
          >
          <button
            aria-label="Previous removed cue"
            disabled={review.removalPosition === 0}
            onclick={() => void review?.goToRemoval(review.removalPosition - 1)}
            >Previous</button
          >
          <span
            >Removed {review.removalPosition + 1} of {review.removalCount}</span
          >
          <button
            aria-label="Next removed cue"
            disabled={review.removalPosition + 1 === review.removalCount}
            onclick={() => void review?.goToRemoval(review.removalPosition + 1)}
            >Next</button
          >
          <button
            aria-label="Last removed cue"
            disabled={review.removalPosition + 1 === review.removalCount}
            onclick={() => void review?.goToRemoval(review.removalCount - 1)}
            >Last</button
          >
        </nav>
      {/if}
      {#if removal}<ChangeDetail change={removal} {review} editor />{/if}
      {#if reviewChange && reviewChange.kind !== 'unchanged'}<ChangeDetail
          change={reviewChange}
          {review}
          editor
        />{/if}
      {#if review && reviewChange}{#key review.rowId(reviewChange)}<CommentThreads
            {review}
            change={reviewChange}
            projection
          />{/key}{/if}
    </div>{/if}
  <div
    class="editorfooter"
    use:measurePaneControl={(height) => onmeasure('footer', height)}
  >
    <button
      disabled={!cue || busy || confirming}
      title="Bold selection (Ctrl/Cmd+B)"
      onmousedown={(e) => e.preventDefault()}
      onclick={() => void actions.formatText('bold')}>Bold</button
    >
    <button
      disabled={!cue || busy || confirming}
      title="Italic selection (Ctrl/Cmd+I)"
      onmousedown={(e) => e.preventDefault()}
      onclick={() => void actions.formatText('italic')}>Italic</button
    >
    <button
      disabled={!cue || busy || confirming}
      title="Underline selection (Ctrl/Cmd+U)"
      onmousedown={(e) => e.preventDefault()}
      onclick={() => void actions.formatText('underline')}>Underline</button
    >
    <button
      disabled={(!doc.canUndo && !draftDirty) || busy}
      onclick={(e) => void workspace.run('undo', e)}
      title="Undo the last document change">Undo</button
    ><button
      disabled={!doc.canRedo || draftDirty || busy}
      onclick={(e) => void workspace.run('redo', e)}
      title="Redo the last undone document change">Redo</button
    >
    <button
      disabled={!draftDirty ||
        !cue ||
        !workspace.canAct ||
        !subtitles.stateConfirmed ||
        subtitles.committing ||
        editing.composing}
      title="Discard uncommitted changes to this cue. Use Undo for recorded edits."
      onmousedown={(e) => e.preventDefault()}
      onclick={() => void editing.discard()}>Discard draft</button
    >
    <div class="edit-status">
      {#if subtitles.editError}
        <span id={errorId} role="alert" title={subtitles.editError}
          >{subtitles.editError}</span
        >
        <button
          disabled={busy || subtitles.committing}
          onmousedown={(e) => e.preventDefault()}
          onclick={() => void editing.flush().catch(() => {})}
          >Retry edit</button
        >
      {:else}
        <span
          >Subtitles · {draftDirty
            ? subtitles.committing
              ? 'Recording…'
              : 'Editing…'
            : doc.dirty || doc.requiresSaveAs
              ? 'Unsaved changes'
              : doc.loaded
                ? 'Saved'
                : 'None'}</span
        >
      {/if}
    </div>
  </div>
</section>

<style>
  .removal-nav {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
  }

  .commit-error {
    outline: 1px solid var(--err);
  }
  #cue-commit-error {
    color: var(--err);
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .panel {
    background: var(--surface-panel);
    position: relative;
    z-index: 2;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .edit-status {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 8px;
    flex: 1 1 11rem;
    min-width: 0;
    min-height: var(--control-height);
  }

  .edit-status button {
    height: var(--control-height);
  }

  .original {
    overflow: auto;
    max-height: min(12rem, 22vh);
    flex-shrink: 0;
    font-size: 11px;
  }
  .quality-readout {
    display: flex;
    flex-direction: column;
    gap: 3px;
    max-height: 100px;
    flex-shrink: 0;
    overflow: auto;
    font-size: 11px;
  }

  /* Wide editors can show both readouts without taking a cue row from the list. */
  @container (min-width: 68rem) {
    .quality-readout {
      --quality-columns: minmax(0, 1fr) minmax(34rem, 1fr);
      display: grid;
      grid-template-columns: var(--quality-columns);
      column-gap: 12px;
    }
    .metric-slot {
      grid-area: 1 / 2;
      align-self: start;
    }
  }

  .quality-readout.with-feedback {
    max-height: calc(103px + var(--control-height));
  }

  .live {
    grid-column: 1 / -1;
    grid-row: 2;
    display: flex;
    align-items: center;
    flex: none;
    min-width: 0;
    height: var(--control-height);
    gap: 6px;
  }
  .live strong,
  .live span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .live strong {
    max-width: 30%;
  }
  .live span {
    flex: 1;
  }
  .live button {
    height: 100%;
  }

  .metric-slot {
    height: 28px;
    flex: none;
    display: flex;
    align-items: center;
    overflow: hidden;
  }
  .metric-slot[aria-busy='true'] {
    opacity: 0.65;
  }
  .quality-readout [role='alert'] {
    color: var(--err);
  }

  .editor {
    container-type: inline-size;
    display: flex;
    flex-direction: column;
    padding: 3px 8px;
    gap: 3px;
  }

  .editorbar,
  .editorfooter {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    flex-shrink: 0;
  }

  @container (max-width: 42rem) {
    .editorfooter {
      gap: 4px;
    }
    .editorfooter button {
      padding-inline: 5px;
    }
  }

  .editorbar label {
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .editorbar select {
    max-width: 150px;
  }

  .editorbar small {
    color: var(--text-muted);
  }

  .text-area {
    display: flex;
    flex: 1;
    min-height: 34px;
    gap: 6px;
  }
  aside {
    display: flex;
    flex-direction: column;
    width: 70px;
    flex-shrink: 0;
    overflow: auto;
    font: 11px/1.6 var(--font-mono);
    color: var(--text-muted);
  }
  .editor textarea {
    resize: none;
    flex: 1;
    min-height: 34px;
    width: 100%;
    font-size: 16px;
    line-height: 1.4;
    padding: 8px;
  }

  .editorfooter span {
    font-size: 11px;
    color: var(--text-muted);
  }

  /* A scaled desktop can be smaller than the normal three-pane workspace.
     Keep every control reachable by scrolling instead of clipping fixed rows.
     This changes presentation only; drafts and accepted state stay mounted. */
  @media (max-width: 799px), (max-height: 609px) {
    .editor {
      min-height: 210px;
    }
  }
</style>
