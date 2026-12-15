<script lang="ts">
  import MatchingSubtitleOffer from '../start/MatchingSubtitleOffer.svelte';
  import type { MatchingSubtitles } from '../start/matching-subtitles.svelte';
  import type { CueEditing } from './cue-editing.svelte';
  import type { ExtractionSession } from '../extraction/extraction-session.svelte';
  import type { Workspace } from '../workspace/workspace.svelte';
  import { formatTime } from '../timeline/timeline';
  import { countLabel } from '../ui/count-label';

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
      >{editing.context.range
        ? 'Create cue from range'
        : mediaLoaded
          ? 'Create cue at playhead'
          : 'Create cue at start'}</button
    >
    <span id="first-cue-times" class:times={action?.kind === 'create'}>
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
      >Open subtitles…</button
    >
    {#if tracks}
      <span role="status"
        >{tracks.count
          ? countLabel(tracks.count, 'text track')
          : 'No usable text tracks'}</span
      >
      <button
        disabled={!workspace.canAct}
        onclick={() => void extraction.open(tracks.path)}
        >{tracks.count ? 'Choose track…' : 'View tracks…'}</button
      >
      <button
        data-variant="quiet"
        aria-label="Dismiss subtitle extraction notice"
        onclick={() => extraction.dismiss()}>×</button
      >
    {/if}
    <MatchingSubtitleOffer {matches} disabled={!workspace.canAct} />
  </div>
  {#if mediaLoaded}
    <div class="hint">
      {#if waveformVisible}<span>Drag across the waveform to mark a range.</span
        >{/if}
      {#if timingHint}<span>{timingHint}</span>{/if}
    </div>
  {/if}
</div>

<style>
  .first-cue {
    display: grid;
    grid-template-columns: 408px minmax(0, 1fr);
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
  button[data-variant='primary'] {
    width: 176px;
  }
  button:disabled {
    transition: opacity 0s 150ms;
  }
  .times {
    font: 500 12px var(--font-mono);
  }
  .source span,
  .hint {
    color: var(--text-muted);
  }
  .hint {
    grid-column: 1 / -1;
    gap: 4px 16px;
  }
  @container cue-table (max-width: 860px) {
    .first-cue {
      grid-template-columns: minmax(0, 1fr);
      gap: 5px;
      padding: 6px 10px;
    }
  }
</style>
