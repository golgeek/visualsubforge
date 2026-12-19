<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import ChangeDetail from '../review/ChangeDetail.svelte';
  import type { ReviewChange } from '../client';
  import { settled } from '../ui/settled.svelte';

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

  const t = $derived(interfaceText().getFixedT(null, 'editor'));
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
  let qualityHeight = $state(0);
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
    draftMetric || (!acceptedMetric && draftDirty) ? t('draft') : t('accepted'),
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
    if (e.key === 'Escape' && !e.isComposing) {
      e.preventDefault();
      e.stopPropagation();
      void editing.escape();
      return;
    }
    if (!(e.target instanceof HTMLTextAreaElement)) return;
    if (
      (e.metaKey || e.ctrlKey) &&
      !e.altKey &&
      !e.shiftKey &&
      !e.repeat &&
      !e.isComposing &&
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
      !e.isComposing &&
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
  aria-label={t('region')}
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
        aria-label={editorAbove ? t('moveBelow') : t('moveAbove')}
        onclick={onmove}>{editorAbove ? '↓' : '↑'}</button
      >{/if}
    <strong
      >{cue
        ? t('cue', { number: doc.cues.findIndex((c) => c.id === selected) + 1 })
        : t('heading')}</strong
    >
    <TimecodeField
      edge="start"
      bind:value={subtitles.start}
      disabled={!cue}
      readonly={busy || editing.escaping}
      {timeStepMs}
      frameRate={status.loaded ? (status.nominalFrameRate ?? null) : null}
      invalid={!!subtitles.editError}
      onerror={(message) => (subtitles.editError = message)}
      onkeydown={editorKeydown}
    />
    <TimecodeField
      edge="end"
      bind:value={subtitles.end}
      disabled={!cue}
      readonly={busy || editing.escaping}
      {timeStepMs}
      frameRate={status.loaded ? (status.nominalFrameRate ?? null) : null}
      invalid={!!subtitles.editError}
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
        }}>{t('startHere')}</button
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
        }}>{t('endHere')}</button
      >
    {/if}
    {#if doc.format && subtitles.styled}
      {@const missingStyle =
        cue &&
        !doc.format.styles.some((style) => style.name === subtitles.style)}
      {@const styleLabel = missingStyle
        ? t('undefinedStyle', { name: subtitles.style })
        : subtitles.style}
      <label
        >{t('style')}
        <select
          onkeydown={editorKeydown}
          aria-label={t('cueStyle')}
          title={styleLabel}
          bind:value={subtitles.style}
          disabled={!cue || busy || confirming}
        >
          {#if missingStyle}<option value={subtitles.style}>{styleLabel}</option
            >{/if}
          {#each doc.format.styles as style (style.name)}<option
              value={style.name}>{style.name}</option
            >{/each}
        </select></label
      >
      <button
        disabled={busy || confirming || !ready}
        onclick={() => void actions.openAuthoring('styles')}
        >{t('inspect')}</button
      >
      <button
        type="button"
        disabled={busy || confirming || !ready}
        onclick={() => void actions.openAuthoring('fonts')}>{t('fonts')}</button
      >
      <small
        >{t('styled', {
          format: doc.format.name.toUpperCase(),
          step: timeStepMs,
          escape: '\\N',
        })}</small
      >
    {:else if doc.format?.name === 'vtt'}
      <small title={t('vttHelp')}>{t('vtt')}</small>
    {/if}
    {#if doc.loaded && doc.format?.name !== 'vtt'}
      <button
        type="button"
        disabled={busy || confirming || !ready}
        onclick={() => void workspace.run('convertSubtitles')}
        >{t('export')}</button
      >
    {/if}
  </div>
  <div
    class="quality-readout"
    use:measurePaneControl={(height) => (qualityHeight = height)}
  >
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
            >{t(draftDirty ? 'draftError' : 'metricsError', {
              error: metricError,
            })}</span
          >
        {:else if lineMetric && report}
          {#if pausedMetricStale}<span>{t('lastChecked')}</span>{/if}
          <CueMetrics
            value={lineMetric}
            profile={report.profile}
            label={metricLabel}
          />
        {:else}<span
            >{t(quality.paused ? 'paused' : 'pending', {
              label: metricLabel,
            })}</span
          >{/if}
      </div>
    {/if}
  </div>

  <div class="text-area">
    <textarea
      onkeydown={editorKeydown}
      aria-label={t('text')}
      bind:this={textEditor}
      bind:value={subtitles.text}
      disabled={!cue && !draftDirty}
      readonly={busy || editing.escaping || !cue}
      placeholder={t('placeholder')}
      spellcheck="false"
      class:commit-error={!!subtitles.editError}
      aria-invalid={!!subtitles.editError}
      aria-describedby={subtitles.editError ? 'cue-commit-error' : undefined}
      oncompositionstart={() => editing.composition(true)}
      oncompositionend={() => editing.composition(false)}></textarea>
    {#if showQualityMetrics && cue}<aside
        aria-label={t('counts')}
        title={lineMetric?.linesTruncated ? t('firstLines') : t('allLines')}
      >
        {#each lineMetric?.data.lineCharacters ?? [] as count, index (index)}<span
            >L{index + 1}: {count}</span
          >{:else}<span>L1: …</span>{/each}
        {#if lineMetric?.linesTruncated}<span
            >… {t('lines', { count: lineMetric.lineCount })}</span
          >{/if}
      </aside>{/if}
  </div>
  {#if reviewChange || removal}<div
      class="original"
      aria-label={t('original')}
      use:measurePaneControl={(height) => (originalHeight = height)}
    >
      {#if review && review.removalCount > 1}
        <nav aria-label={t('removed')} class="removal-nav">
          <button
            aria-label={t('firstRemoved')}
            disabled={review.removalPosition === 0}
            onclick={() => void review?.goToRemoval(0)}>{t('first')}</button
          >
          <button
            aria-label={t('previousRemoved')}
            disabled={review.removalPosition === 0}
            onclick={() => void review?.goToRemoval(review.removalPosition - 1)}
            >{t('previous')}</button
          >
          <span
            >{t('position', {
              number: review.removalPosition + 1,
              total: review.removalCount,
            })}</span
          >
          <button
            aria-label={t('nextRemoved')}
            disabled={review.removalPosition + 1 === review.removalCount}
            onclick={() => void review?.goToRemoval(review.removalPosition + 1)}
            >{t('next')}</button
          >
          <button
            aria-label={t('lastRemoved')}
            disabled={review.removalPosition + 1 === review.removalCount}
            onclick={() => void review?.goToRemoval(review.removalCount - 1)}
            >{t('last')}</button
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
      title={t('boldHelp')}
      onmousedown={(e) => e.preventDefault()}
      onclick={() => void actions.formatText('bold')}>{t('bold')}</button
    >
    <button
      disabled={!cue || busy || confirming}
      title={t('italicHelp')}
      onmousedown={(e) => e.preventDefault()}
      onclick={() => void actions.formatText('italic')}>{t('italic')}</button
    >
    <button
      disabled={!cue || busy || confirming}
      title={t('underlineHelp')}
      onmousedown={(e) => e.preventDefault()}
      onclick={() => void actions.formatText('underline')}
      >{t('underline')}</button
    >
    <button
      disabled={(!doc.canUndo && !draftDirty) || busy}
      onclick={(e) => void workspace.run('undo', e)}
      title={t('undoHelp')}>{interfaceText().t('actions:undo')}</button
    ><button
      disabled={!doc.canRedo || draftDirty || busy}
      onclick={(e) => void workspace.run('redo', e)}
      title={t('redoHelp')}>{interfaceText().t('actions:redo')}</button
    ><span class="spacer"></span><span
      >{draftDirty
        ? subtitles.committing
          ? t('recording')
          : t('editing')
        : doc.dirty
          ? t('unsaved')
          : t('saved')}</span
    >
    {#if subtitles.editError}<button
        disabled={busy || subtitles.committing}
        onclick={() => void editing.flush().catch(() => {})}
        >{t('retry')}</button
      ><span id="cue-commit-error" role="alert">{subtitles.editError}</span
      >{/if}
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
    overflow-wrap: anywhere;
  }

  .panel {
    background: var(--surface-panel);
    position: relative;
    z-index: 2;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .spacer {
    flex: 1;
  }

  .original {
    overflow: auto;
    max-height: min(12rem, 22vh);
    flex-shrink: 0;
    font-size: 11px;
  }
  .original:has(.removal-nav) {
    max-height: clamp(9rem, 22vh, 12rem);
  }
  .quality-readout {
    display: flex;
    flex-direction: column;
    gap: 3px;
    max-height: 16rem;
    flex-shrink: 0;
    overflow: auto;
    font-size: 11px;
  }

  /* Wide editors can show both readouts without taking a cue row from the list. */
  @container (min-width: 68rem) {
    .quality-readout:has(.metric-slot) {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(34rem, 1fr);
      align-items: center;
      column-gap: 12px;
    }
  }

  .metric-slot {
    min-height: 28px;
    flex-wrap: wrap;
    flex: none;
    display: flex;
    align-items: center;
    overflow-wrap: anywhere;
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

  .editorbar label {
    max-width: 100%;
    display: flex;
    align-items: center;
    gap: 5px;
  }

  .editorbar select {
    min-width: 0;
    max-width: max(150px, 14em);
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
