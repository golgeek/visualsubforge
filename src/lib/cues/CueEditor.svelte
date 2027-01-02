<script lang="ts">
  import { fromAction } from 'svelte/attachments';
  import SubtitleTools from './SubtitleTools.svelte';
  import LineColor from './LineColor.svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import { getContext, tick } from 'svelte';
  import { acceptedSelection } from './cue-actions';
  import { LiveFeedback } from '../authoring/live-feedback.svelte';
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
  import { getPaneMeasurements } from '../layout/measure-pane-control';
  import {
    matchesShortcut,
    matchesBinding,
  } from '../workspace/action-registry';
  import type { TextFormat, QualityRule, ShortcutPreferences } from '../client';
  import type { AuthoringModal } from '../dialogs/workspace-modal.svelte';
  import CommentThreads from '../review/CommentThreads.svelte';
  import type { ReviewSession } from '../review/review-session.svelte';
  const measurePaneControl = getPaneMeasurements().observe;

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
    draftTimeError,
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
    draftTimeError: string;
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
      chooseEncoding: () => void;
      formatSelection: () => void;
      formatText: (style: TextFormat) => Promise<void>;
    };
  } = $props();
  const plugin = $derived(interfaceText().getFixedT(null, 'plugins'));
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
  // An automatic commit can finish before the user opens a formatting tool
  // or while its palette has focus. Capture before bind:value moves the caret.
  $effect.pre(() => {
    const editor = textEditor;
    if (
      !editor ||
      !subtitles.styled ||
      !subtitles.committing ||
      editing.composing
    )
      return;
    const accepted = subtitles.text;
    if (editor.value === accepted) return;
    const { selectionStart, selectionEnd, selectionDirection } = editor;
    const range = acceptedSelection(
      editor.value,
      accepted,
      subtitles.styled,
      selectionStart,
      selectionEnd,
    );
    if (!range) return;
    const generation = doc.generation;
    const id = selected;
    void tick().then(() => {
      if (
        editor === textEditor &&
        editor.value === accepted &&
        generation === doc.generation &&
        id === selected &&
        !editing.composing
      ) {
        editor.setSelectionRange(...range, selectionDirection);
      }
    });
  });
  let retrying = $state(false);
  async function retryEdit() {
    if (busy || subtitles.committing || retrying) return;
    retrying = true;
    try {
      await editing.flush().catch(() => false);
    } finally {
      retrying = false;
    }
  }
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
    draftMetric || (!acceptedMetric && draftDirty) ? t('draft') : t('accepted'),
  );
  const draftDetail = $derived(
    draftDirty && !draftTimeError && quality.view?.draftError,
  );
  const metricError = $derived.by(() => {
    if (draftDirty && draftTimeError) return draftTimeError;
    if (draftDetail) {
      switch (quality.view?.draftProblem) {
        case 'srtBlankLine':
          return t('draftBlankLine');
        case 'webVttPayload':
          return t('draftWebVtt');
        default:
          return t('draftFailed');
      }
    }
    return !lineMetric && quality.error;
  });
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
    {@attach fromAction(
      measurePaneControl,
      () => (height) => onmeasure('bar', height),
    )}
  >
    {#if onmove}<button
        disabled={!workspace.canAct}
        aria-label={editorAbove ? t('moveBelow') : t('moveAbove')}
        onclick={onmove}
      >
        {editorAbove ? '↓' : '↑'}
      </button>{/if}
    <strong>
      {cue
        ? t('cue', { number: doc.cues.findIndex((c) => c.id === selected) + 1 })
        : t('heading')}
    </strong>
    <TimecodeField
      edge="start"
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
      edge="end"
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
        }}
      >
        {t('startHere')}
      </button><button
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
        }}
      >
        {t('endHere')}
      </button>
    {/if}
    {#if doc.format && subtitles.styled}
      {const missingStyle = $derived(
        cue &&
          !doc.format.styles.some((style) => style.name === subtitles.style),
      )}
      {const styleLabel = $derived(
        missingStyle
          ? t('undefinedStyle', { name: subtitles.style })
          : subtitles.style,
      )}
      <label>
        {t('style')}
        <select
          onkeydown={editorKeydown}
          aria-label={t('cueStyle')}
          title={styleLabel}
          aria-invalid={!!subtitles.editError}
          aria-describedby={errorId}
          bind:value={subtitles.style}
          disabled={!cue || busy || confirming || editing.discarding}
        >
          {#if missingStyle}<option value={subtitles.style}>
              {styleLabel}
            </option>{/if}
          {#each doc.format.styles as style (style.name)}<option
              value={style.name}
            >
              {style.name}
            </option>{/each}
        </select>
      </label>
      <button
        disabled={busy || confirming || !ready}
        onclick={() => void actions.openAuthoring('styles')}
      >
        {t('inspect')}
      </button>
      <button
        type="button"
        disabled={busy || confirming || !ready}
        onclick={() => void actions.openAuthoring('fonts')}
      >
        {t('fonts')}
      </button>
      <small>
        {t('styled', {
          format: doc.format.name.toUpperCase(),
          step: timeStepMs,
          escape: '\\N',
        })}
      </small>
    {:else if doc.format?.name === 'vtt'}
      <small title={t('vttHelp')}>{t('vtt')}</small>
    {/if}
    {#if doc.loaded && doc.format?.name !== 'vtt'}
      <SubtitleTools
        disabled={busy ||
          confirming ||
          !ready ||
          editing.composing ||
          editing.discarding}
        ass={doc.format?.name === 'ass'}
        cue={!!cue}
        cues={!!doc.cues.length}
        canPlace={!!cue && !media.pending && !media.status.seeking}
        run={(item) => void workspace.run(item)}
      />
    {/if}
  </div>
  <div
    bind:this={readout}
    class={['quality-readout', { 'with-feedback': !!feedback?.source }]}
    {@attach fromAction(
      measurePaneControl,
      () => (height) => (qualityHeight = height),
    )}
  >
    {#if feedback?.source}
      {const source = $derived(plugin('source', { source: feedback.source }))}
      {const message = $derived(
        feedback.error ||
          (cue
            ? feedback.status === undefined
              ? '…'
              : feedback.status || plugin('noStatus')
            : plugin('select')),
      )}
      <div class="live" aria-label={t('liveFeedback')} role="group">
        <strong title={source}>{source}</strong>
        <span title={message}>{message}</span>
        <!-- Keep the retry slot when an error clears so the status and Off button stay put. -->
        <button
          class={{ reserved: !feedback.error }}
          disabled={!feedback.error}
          onclick={() => feedback.retry()}
        >
          {plugin('retry')}
        </button>
        <button
          aria-label={t('disableFeedback')}
          onclick={() => feedback.disable()}
        >
          {plugin('off')}
        </button>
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
        class={['metric-slot', { invalidMetric: !!metricError }]}
        aria-busy={pausedMetricStale || updating.showUpdating}
      >
        {#if metricError}<span
            role="alert"
            title={draftDetail ||
              (!draftTimeError && quality.detail) ||
              undefined}
          >
            {t(draftDirty ? 'draftError' : 'metricsError', {
              error: metricError,
            })}
          </span>
        {/if}
        {#if lineMetric && report}
          {#if pausedMetricStale}<span>{t('lastChecked')}</span>{/if}
          <CueMetrics
            value={lineMetric}
            profile={report.profile}
            label={metricLabel}
          />
        {:else if !metricError}<span>
            {t(quality.paused ? 'paused' : 'pending', {
              label: metricLabel,
            })}
          </span>{/if}
      </div>
    {:else if showQualityMetrics && doc.cues.length}
      <!-- Playback can cross an empty interval. Keep the meter row without
           exposing the previous cue's measurements. -->
      <div class="metric-slot" aria-hidden="true"></div>
    {/if}
  </div>

  <div class="text-area">
    <!-- An unset language must not inherit the UI language. The empty field's placeholder belongs to the UI. -->
    <textarea
      lang={subtitles.text
        ? (doc.translation?.languages.target ?? '')
        : undefined}
      onkeydown={editorKeydown}
      aria-label={t('text')}
      bind:this={textEditor}
      bind:value={subtitles.text}
      disabled={!cue && !draftDirty}
      readonly={busy || editing.discarding || !cue}
      placeholder={t('placeholder')}
      spellcheck="false"
      class={{ 'commit-error': !!subtitles.editError }}
      aria-invalid={!!subtitles.editError}
      aria-describedby={errorId}
      oncompositionstart={() => editing.composition(true)}
      oncompositionend={() => editing.composition(false)}></textarea>
    {#if showQualityMetrics && cue}<aside
        aria-label={t('counts')}
        title={lineMetric?.linesTruncated ? t('firstLines') : t('allLines')}
      >
        {#each lineMetric?.data.lineCharacters ?? [] as count, index (index)}<span>
            L{index + 1}: {count}
          </span>{:else}<span>L1: …</span>{/each}
        {#if lineMetric?.linesTruncated}<span>
            … {t('lines', { count: lineMetric.lineCount })}
          </span>{/if}
      </aside>{/if}
  </div>
  {#if reviewChange || removal}<div
      class="original"
      data-comment-pane
      aria-label={t('original')}
      {@attach fromAction(
        measurePaneControl,
        () => (height) => (originalHeight = height),
      )}
    >
      {#if review && review.removalCount > 1}
        <nav aria-label={t('removed')} class="removal-nav">
          <button
            aria-label={t('firstRemoved')}
            disabled={review.removalPosition === 0}
            onclick={() => void review?.goToRemoval(0)}
          >
            {t('first')}
          </button>
          <button
            aria-label={t('previousRemoved')}
            disabled={review.removalPosition === 0}
            onclick={() => void review?.goToRemoval(review.removalPosition - 1)}
          >
            {t('previous')}
          </button>
          <span>
            {t('position', {
              number: review.removalPosition + 1,
              total: review.removalCount,
            })}
          </span>
          <button
            aria-label={t('nextRemoved')}
            disabled={review.removalPosition + 1 === review.removalCount}
            onclick={() => void review?.goToRemoval(review.removalPosition + 1)}
          >
            {t('next')}
          </button>
          <button
            aria-label={t('lastRemoved')}
            disabled={review.removalPosition + 1 === review.removalCount}
            onclick={() => void review?.goToRemoval(review.removalCount - 1)}
          >
            {t('last')}
          </button>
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
    {@attach fromAction(
      measurePaneControl,
      () => (height) => onmeasure('footer', height),
    )}
  >
    <button
      disabled={!cue || busy || confirming}
      title={t('boldHelp')}
      onmousedown={(e) => e.preventDefault()}
      onclick={() => void actions.formatText('bold')}
    >
      {t('bold')}
    </button>
    <button
      disabled={!cue || busy || confirming}
      title={t('italicHelp')}
      onmousedown={(e) => e.preventDefault()}
      onclick={() => void actions.formatText('italic')}
    >
      {t('italic')}
    </button>
    <button
      disabled={!cue || busy || confirming}
      title={t('underlineHelp')}
      onmousedown={(e) => e.preventDefault()}
      onclick={() => void actions.formatText('underline')}
    >
      {t('underline')}
    </button>
    {#if doc.loaded && doc.format?.name !== 'vtt'}
      {#key `${doc.generation}:${cue?.id}`}
        <LineColor
          disabled={!cue ||
            busy ||
            confirming ||
            editing.composing ||
            editing.discarding}
          {doc}
          text={subtitles.text}
          format={actions.formatText}
        />
      {/key}
    {/if}
    {#if subtitles.styled}
      <button
        disabled={!cue ||
          busy ||
          confirming ||
          editing.composing ||
          editing.discarding}
        onmousedown={(e) => e.preventDefault()}
        onclick={actions.formatSelection}
      >
        {interfaceText().t('styles:selection')}
      </button>
    {/if}
    <button
      disabled={(!doc.canUndo && !draftDirty) || busy}
      onclick={(e) => void workspace.run('undo', e)}
      title={t('undoHelp')}
    >
      {interfaceText().t('actions:undo')}
    </button><button
      disabled={!doc.canRedo || draftDirty || busy}
      onclick={(e) => void workspace.run('redo', e)}
      title={t('redoHelp')}
    >
      {interfaceText().t('actions:redo')}
    </button>
    <button
      disabled={!draftDirty ||
        !cue ||
        !workspace.canAct ||
        !subtitles.stateConfirmed ||
        subtitles.committing ||
        editing.composing}
      title={t('discardHelp')}
      onmousedown={(e) => e.preventDefault()}
      onclick={() => void editing.discard()}
    >
      {t('discard')}
    </button>
    {#if doc.decoding}
      {const guess = $derived(
        doc.decoding.evidence === 'ambiguous' ||
          doc.decoding.evidence === 'likely',
      )}
      <button
        class="codec"
        title={t('encodingTitle')}
        disabled={busy ||
          confirming ||
          !ready ||
          editing.composing ||
          editing.discarding}
        onclick={actions.chooseEncoding}
      >
        {doc.decoding.codec.toUpperCase()}{guess ? ' ?' : ''}
      </button>
    {/if}
    <div
      class={[
        'edit-status',
        { recovery: (retrying || !!subtitles.editError) && !draftTimeError },
      ]}
    >
      {#if subtitles.editError || retrying}
        <span
          id="cue-commit-error"
          aria-busy={retrying}
          role="alert"
          title={subtitles.editError || undefined}
        >
          {retrying
            ? interfaceText().t('workspace:working')
            : subtitles.editError}
        </span>
        <button
          disabled={!retrying && (busy || subtitles.committing)}
          aria-disabled={retrying}
          aria-busy={retrying}
          aria-describedby="cue-commit-error"
          onmousedown={(e) => e.preventDefault()}
          onclick={retryEdit}
        >
          {t('retry')}
        </button>
      {:else}
        <span>
          {t('subtitleStatus', {
            status: t(
              draftDirty
                ? subtitles.committing
                  ? 'recording'
                  : 'editing'
                : doc.dirty || doc.requiresSaveAs
                  ? 'unsaved'
                  : doc.loaded
                    ? 'saved'
                    : 'none',
            ),
          })}
        </span>
      {/if}
    </div>
  </div>
</section>

<style>
  .codec {
    min-width: 10ch;
    font-variant-numeric: tabular-nums;
  }
  .removal-nav {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px;
  }

  .commit-error {
    outline: 1px solid var(--err);
  }
  /* Keep the controls still while a failed edit moves between recovery
     messages. Let long translations use a full row on narrow panels. */
  .edit-status.recovery {
    flex-basis: 36rem;
  }

  /* Typing an invalid time must not move the text area or footer buttons.
     Size the normal and validation states from the same two lines. */
  .edit-status:not(.recovery) span {
    line-height: 1.25;
    height: 2lh;
    overflow-y: auto;
    overflow-wrap: anywhere;
    align-content: center;
  }

  #cue-commit-error {
    /* Show the literal WebVTT delimiter as three characters. */
    font-variant-ligatures: none;
    flex: 1;
    line-height: 1.25;
    overflow-y: auto;
    color: var(--err);
    min-width: 0;
    overflow-wrap: anywhere;
  }

  #cue-commit-error[aria-busy='true'] {
    color: var(--text-muted);
  }

  .recovery #cue-commit-error {
    height: 3lh;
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
    flex: 1 1 22rem;
    min-width: 0;
    min-height: var(--control-height);
  }

  /* Reserve the encoding control from the existing status allowance.
     Its confirmation marker must not push the row onto another line. */
  @container (width > 42rem) {
    .codec + .edit-status:not(.recovery) {
      flex-basis: 11rem;
    }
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
  /* Let the composer below set its own height even on a comparison row. */
  .original:has(:global(:where(.removal-nav, .compare))) {
    max-height: clamp(9rem, 22vh, 12rem);
  }
  .original:has(:global(form)) {
    max-height: clamp(calc(5rem + 6 * var(--font-size-sm)), 22vh, 12rem);
  }
  .quality-readout {
    display: flex;
    flex-direction: column;
    gap: 3px;
    max-height: 20rem;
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
    /* The status may switch between scripts with different font metrics. */
    line-height: 1.5;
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
  .live .reserved {
    visibility: hidden;
  }
  .live button {
    height: 100%;
  }

  @container (max-width: 36rem) {
    .quality-readout.with-feedback {
      max-height: calc(103px + var(--control-height) + 3em);
    }
    .live {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto auto;
      grid-template-rows: var(--control-height) 2.5em;
      row-gap: 2px;
      height: auto;
    }
    .live strong {
      max-width: none;
    }
    .live span {
      grid-area: 2 / 1 / 3 / -1;
      align-self: stretch;
      white-space: normal;
      overflow-wrap: anywhere;
      line-height: 1.25;
      overflow: auto;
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
  /* Keep the last reading as a size reference during draft validation.
     Its wrapped meters can be several lines taller than the error. */
  .metric-slot.invalidMetric {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .invalidMetric > :global(*) {
    grid-area: 1 / 1;
  }
  .invalidMetric > :global(:not([role='alert'])) {
    visibility: hidden;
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

  /* Native select metrics differ across webviews. Keep compact rows
     within the measured pane allowance even when a control wraps. */
  @container (max-width: 70rem) {
    .editorbar,
    .editorfooter {
      gap: 4px;
    }
  }

  /* Fallback glyphs can otherwise increase both bars by several pixels.
     Follow the text size while keeping the same line box across scripts. */
  .editorbar button,
  .editorfooter button {
    line-height: 1.2;
  }

  @container (max-width: 42rem) {
    .edit-status:not(.recovery) {
      flex-basis: 100%;
    }
    .edit-status:not(.recovery) span {
      height: 3lh;
    }
    .recovery #cue-commit-error {
      height: 5lh;
      flex-basis: 100%;
      order: 1;
    }
    .edit-status.recovery {
      display: contents;
    }
    .editorfooter {
      gap: 4px;
    }
    .editorfooter button {
      padding-inline: 5px;
    }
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
