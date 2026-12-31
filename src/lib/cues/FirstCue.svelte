<script lang="ts">
  import MatchingSubtitleOffer from '../start/MatchingSubtitleOffer.svelte';
  import type { MatchingSubtitles } from '../start/matching-subtitles.svelte';
  import type { CueEditing } from './cue-editing.svelte';
  import type { ExtractionSession } from '../extraction/extraction-session.svelte';
  import type { Workspace } from '../workspace/workspace.svelte';
  import { formatTime } from '../timeline/timeline';
  import { interfaceText } from '../i18n/interface.svelte';

  let {
    workspace,
    matches,
    editing,
    mediaLoaded,
    waveformVisible,
    timingHint,
    extraction,
  }: {
    workspace: Workspace;
    matches: MatchingSubtitles;
    editing: CueEditing;
    mediaLoaded: boolean;
    waveformVisible: boolean;
    timingHint: string;
    extraction: ExtractionSession;
  } = $props();

  const t = $derived(interfaceText().getFixedT(null, 'operations'));
  const extract = $derived(interfaceText().getFixedT(null, 'extraction'));
  const create = $derived(
    editing.operations.find((op) => op.operation === 'createCue')!,
  );
  const action = $derived(create.plan?.action);
  const tracks = $derived(extraction.notice);
</script>

<div class="first-cue">
  <div class="actions">
    <button
      data-variant="primary"
      aria-describedby="first-cue-times"
      disabled={!workspace.canAct || !create.plan}
      onclick={() => void workspace.run('createCue')}
    >
      <span>
        {t(
          editing.context.range
            ? 'fromRange'
            : mediaLoaded
              ? 'atPlayhead'
              : 'atStart',
        )}
      </span>
      {#each [t('fromRange'), t('atPlayhead'), t('atStart')] as label, i (i)}
        <span class="reserve" aria-hidden="true" data-label={label}></span>
      {/each}
    </button>
    <span id="first-cue-times" class={{ times: action?.kind === 'create' }}>
      {#if action?.kind === 'create'}
        {formatTime(action.startMs)} – {formatTime(action.endMs)}
      {:else}
        {create.reason}
      {/if}
    </span>
  </div>
  <div class="actions source">
    <button
      disabled={!workspace.canAct}
      onclick={() => void workspace.run('openSubtitles')}
    >
      {t('openSubtitles')}
    </button>
  </div>
  <div class="actions offers">
    {#if tracks}
      <span role="status">
        {tracks.count
          ? extract('textTracks', { count: tracks.count })
          : extract('noTextTracks')}
      </span>
      <button
        disabled={!workspace.canAct}
        onclick={() => void extraction.open(tracks.path)}
      >
        {extract(tracks.count ? 'chooseTrack' : 'viewTracks')}
      </button>
      <button
        data-variant="quiet"
        aria-label={extract('dismissNotice')}
        onclick={() => extraction.dismiss()}
      >
        ×
      </button>
    {/if}
    <MatchingSubtitleOffer {matches} disabled={!workspace.canAct} />
  </div>
  {#if mediaLoaded}
    <div class="hint">
      {#if waveformVisible}<span>{t('markRange')}</span>{/if}
      {#if timingHint}<span>{timingHint}</span>{/if}
    </div>
  {/if}
</div>

<style>
  .first-cue {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    grid-template-rows: max-content auto;
    align-items: start;
    gap: 8px 14px;
    padding: 10px 12px;
    font-size: var(--font-size-sm);
  }
  .actions,
  .hint {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px 10px;
  }
  button {
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  /* Keep the same target and time preview when a range is marked. */
  button[data-variant='primary'] {
    display: grid;
    min-width: min(176px, 100%);
  }
  button[data-variant='primary'] > span {
    grid-area: 1 / 1;
  }
  .reserve {
    visibility: hidden;
  }
  .reserve::before {
    content: attr(data-label);
  }
  button:disabled {
    transition: opacity 0s 150ms;
  }
  .times {
    font: 500 12px var(--font-mono);
  }
  .offers span,
  .hint {
    color: var(--text-muted);
  }
  .hint {
    grid-column: 1;
    grid-row: 2;
    gap: 4px 16px;
  }
  .offers {
    grid-column: 2;
    grid-row: 2;
  }
  @container cue-table (max-width: 860px) {
    .offers,
    .hint {
      grid-column: 1;
      grid-row: auto;
    }
    .offers {
      order: 1;
    }
    .first-cue {
      grid-template-columns: minmax(0, 1fr);
      gap: 5px;
      padding: 6px 10px;
    }
  }
</style>
