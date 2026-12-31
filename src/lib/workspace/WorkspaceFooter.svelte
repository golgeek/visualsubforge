<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import type { DocumentSnapshot } from '../client';
  import MatchingSubtitleOffer from '../start/MatchingSubtitleOffer.svelte';
  import type { MatchingSubtitles } from '../start/matching-subtitles.svelte';
  import type { ExtractionSession } from '../extraction/extraction-session.svelte';
  import type { Workspace } from './workspace.svelte';
  import type { MediaSession } from '../media/media-session.svelte';
  import type { TimingGesture } from '../timing/timing-gesture.svelte';
  import type { TimelineView } from '../timeline/timeline-view.svelte';
  import { formatTime } from '../timeline/timeline';
  const t = $derived(interfaceText().getFixedT(null, 'workspace'));
  let {
    workspace,
    launching,
    matches,
    media,
    gestures,
    timeline,
    extraction,
    documentGeneration,
    markersDirty = false,
    saveWarning,
    showExtraction = false,
    checkError,
    checkDetail,
  }: {
    workspace: Workspace;
    launching: boolean;
    matches: MatchingSubtitles;
    media: MediaSession;
    gestures: TimingGesture;
    timeline: TimelineView;
    extraction?: ExtractionSession;
    documentGeneration?: number;
    markersDirty?: boolean;
    saveWarning?: DocumentSnapshot['saveWarning'];
    showExtraction?: boolean;
    checkDetail?: string;
    checkError?: string | null;
  } = $props();
  const extract = $derived(interfaceText().getFixedT(null, 'extraction'));
  const playback = $derived(interfaceText().getFixedT(null, 'playback'));
  const status = $derived(media.status);
  const primaryError = $derived(
    workspace.error ||
      media.playbackError ||
      (status.subtitlePreviewError ? playback('previewFailed') : ''),
  );
  const qualityError = $derived(
    checkError && !primaryError ? t('checks', { error: checkError }) : '',
  );
  const detail = $derived(
    workspace.errorDetail ||
      workspace.error ||
      status.error ||
      status.subtitlePreviewError ||
      (qualityError && checkDetail) ||
      qualityError,
  );
</script>

<footer>
  {#if markersDirty}<span>{t('unsavedScenes')}</span>{/if}
  <span class={['activity-slot', { visible: workspace.activity.visible }]}>
    <span class="spinner" aria-hidden="true"></span>
  </span>
  {#if extraction?.result && extraction.result.generation === documentGeneration}
    <span class="result" role="status">{extraction.result.message}</span>
    <button
      class="notice-action"
      aria-label={extract('dismissResult')}
      onclick={() => {
        if (extraction) extraction.result = null;
      }}
    >
      {t('dismiss')}
    </button>
  {/if}
  {#if showExtraction}
    <MatchingSubtitleOffer {matches} disabled={!workspace.canAct} />
  {/if}
  {#if showExtraction && extraction?.notice?.count}
    <span role="status">
      {extract('tracks', { count: extraction.notice.count })}
    </span>
    <button
      class="notice-action"
      onclick={() => void extraction?.open(extraction.notice?.path)}
    >
      {extract('open')}
    </button>
    <button
      class="notice-action"
      aria-label={extract('dismissNotice')}
      onclick={() => extraction?.dismiss()}
    >
      {t('dismiss')}
    </button>
  {/if}
  <span
    class={[
      'message',
      { 'check-error': !!qualityError && !workspace.activity.visible },
    ]}
    role="status"
    title={detail || undefined}
  >
    {#if workspace.activity.visible}{t(
        'working',
      )}{:else if primaryError || qualityError}{primaryError ||
        qualityError}{:else if gestures.fitPreview}<span
        title={gestures.fitPreview.message}
      >
        {t('incomplete', { message: gestures.fitPreview.message })}
      </span>{:else if workspace.notice}<span title={workspace.notice}>
        {workspace.notice}
      </span>{:else if media.colorWarning}<span
        class="color-warning"
        title={media.colorWarning}
      >
        <span class="remedy">{media.colorWarning}</span><span class="summary">
          {playback('colorSummary', {
            diagnostics: playback('diagnostics'),
          })}
        </span>
      </span>{:else if !launching && workspace.ready}{t(
        'ready',
      )}{/if}{#if saveWarning}
      <span class="save-warning">
        &nbsp;· <span title={saveWarning.detail}>
          {saveWarning.kind === 'finderTags'
            ? t('finderTags')
            : t('saveWarning')}
        </span>
      </span>
    {/if}
  </span>{#if gestures.fitPreview}
    <button
      class="notice-action"
      disabled={!workspace.canAct}
      onclick={() => void gestures.confirmFitEnd()}
    >
      {t('applyEnd')}
    </button>
    <button
      class="notice-action"
      disabled={workspace.busy}
      onclick={() => gestures.cancelFitEnd()}
    >
      {t('cancel')}
    </button>
  {/if}{#if gestures.edit}<span>
      {gestures.snapHint || t('preview')}
      {formatTime(gestures.edit.preview.startMs)}–{formatTime(
        gestures.edit.preview.endMs,
      )}
    </span>{/if}{#if timeline.range}<span>
      {t(timeline.boundCueId === null ? 'freeRange' : 'boundRange', {
        start: timeline.range[0].toFixed(3),
        end: timeline.range[1].toFixed(3),
      })}
    </span>{/if}
</footer>

<style>
  footer {
    /* Keep a multi-line result and Dismiss inside the scrollable workspace
       even when the panes have reached their minimum height. */
    min-height: 20px;
    min-width: 0;
    display: flex;
    gap: 4px 16px;
    flex-wrap: wrap;
    overflow-wrap: anywhere;
    align-items: center;
    padding: 0 12px;
    background: var(--surface-raised);
    z-index: 2;
    color: var(--text-muted);
    font-size: 11px;
  }
  .activity-slot {
    width: 12px;
    height: 12px;
    flex: none;
    position: relative;
    visibility: hidden;
    opacity: 0;
  }
  .activity-slot.visible {
    visibility: visible;
    opacity: 1;
  }
  .spinner {
    display: block;
    width: 100%;
    height: 100%;
    border: 2px solid currentColor;
    border-right-color: transparent;
    border-radius: 50%;
  }
  @media (prefers-reduced-motion: no-preference) {
    .visible .spinner {
      animation: spin 800ms linear infinite;
    }
  }
  @keyframes spin {
    to {
      transform: rotate(360deg);
    }
  }
  .result {
    flex: 4 1 24rem;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .notice-action {
    white-space: normal;
    padding: 0 4px;
    max-width: 100%;
    font-size: inherit;
  }
  .result ~ .message,
  .message:has(.save-warning) {
    white-space: normal;
  }
  .save-warning {
    display: inline-block;
    max-width: 100%;
    vertical-align: top;
    font-weight: 600;
    color: var(--text);
  }
  .check-error {
    color: var(--err);
  }
  .message {
    flex: 1 1 9rem;
    line-height: 1.5;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  @media (max-width: 799px), (max-height: 609px) {
    footer {
      padding: 8px;
      gap: 8px;
    }
    .message {
      /* Keep the editor still when a delayed check replaces Ready. */
      min-height: 2lh;
      flex-basis: 100%;
      white-space: normal;
      overflow-wrap: anywhere;
    }
    .message.check-error {
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      line-clamp: 2;
    }
  }
  /* A compact footer still points to the full remedy. Budget for text
     scaling as well as neighboring notices and timing controls. */
  .color-warning {
    display: block;
    container-type: inline-size;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .summary {
    display: none;
  }
  @container (max-width: 88em) {
    .remedy {
      display: none;
    }
    .summary {
      display: inline;
    }
  }
</style>
