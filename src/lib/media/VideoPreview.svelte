<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { untrack, type Snippet } from 'svelte';
  import { stlLive } from '../authoring/stl-live.svelte';
  import { currentTeletext, TeletextTrack } from './teletext';
  import TimelineStrip from '../timeline/TimelineStrip.svelte';
  import type { TimelineView } from '../timeline/timeline-view.svelte';
  import type { Cue } from '../client';
  import type { MediaSession } from './media-session.svelte';
  const t = $derived(interfaceText().getFixedT(null, 'playback'));
  let {
    media,
    mediaPrompt,
    timeline,
    cues = [],
    generation = 0,
    revision = 0,
    selected = null,
    cuts = [],
    disabled = true,
    previousCut = false,
    nextCut = false,
    oncut = () => {},
    onseek = () => {},
    video = $bindable(),
  }: {
    media: MediaSession;
    mediaPrompt: Snippet<[boolean]>;
    video: HTMLDivElement | undefined;
    timeline?: TimelineView;
    cues?: Cue[];
    generation?: number;
    revision?: number;
    selected?: number | null;
    cuts?: number[];
    disabled?: boolean;
    previousCut?: boolean;
    nextCut?: boolean;
    oncut?: (backwards: boolean) => void;
    onseek?: (seconds: number) => void;
  } = $props();
  const status = $derived(media.status);
  const prepared = $derived(currentTeletext(stlLive, { generation, revision }));
  // Only session changes affect the upload. mpv, not the 100 ms status poll,
  // owns the clock for seeks, frame steps, loops and normal playback.
  const session = $derived(
    status.available && status.loaded && status.videoStream !== null
      ? status.session
      : null,
  );
  const active = $derived(prepared && stlLive.enabled && session !== null);
  const track = new TeletextTrack((session, preview) =>
    untrack(() => media.teletext(session, preview)),
  );
  let failed = $state(false);
  let restore = $state<number | null>(null);
  async function retryRestore() {
    const target = session;
    if (target === null || restore !== target || active) return;
    restore = null;
    try {
      await track.update(target, null);
      if (session === target && !active) failed = false;
    } catch {
      if (session === target && !active) restore = target;
    }
  }
  $effect(() => {
    restore = null;
    if (!prepared && stlLive.enabled) stlLive.setEnabled(false);
    if (session === null) return;
    if (active) failed = false;
    void track
      .update(
        session,
        active
          ? {
              generation,
              revision,
              grid: stlLive.grid,
              frames: stlLive.frames,
            }
          : null,
      )
      .catch(() => {
        failed = true;
        if (!active) restore = session;
        stlLive.setEnabled(false);
      });
  });
</script>

<section class="video-panel" aria-label={t('preview')}>
  <div class="panelbar">
    <strong>{t('video')}</strong><span class="filename" title={media.path}>
      {media.path.split(/[\\/]/).pop()}
    </span>
    {#if restore !== null && restore === session && !active}
      <button
        type="button"
        class="warning"
        title={t('teletextFailed')}
        aria-label={t('retryRestore')}
        onclick={retryRestore}
      >
        ⚠ ↻
      </button>
    {/if}
    {#if prepared}
      {#if failed && restore === null}
        <span
          class="warning"
          role="status"
          title={t('teletextFailed')}
          aria-label={t('teletextFailed')}
        >
          ⚠
        </span>
      {/if}
      <button
        type="button"
        aria-label={t('teletext')}
        title={session === null
          ? t('teletextUnavailable')
          : active
            ? t('teletextOff')
            : t('teletextOn')}
        aria-pressed={active}
        disabled={disabled || session === null}
        onclick={() => stlLive.setEnabled(!active)}
      >
        {t('teletextShort')}
      </button>
      {#if active}
        <button
          type="button"
          aria-label={t('teletextGrid')}
          title={t('teletextGrid')}
          aria-pressed={stlLive.grid}
          {disabled}
          onclick={() => (stlLive.grid = !stlLive.grid)}
        >
          {t('teletextGridShort')}
        </button>
      {/if}
    {/if}
  </div>
  <div
    bind:this={video}
    class={[
      'video-space',
      { covered: status.surfaceAboveWebview || !status.loaded },
    ]}
    aria-label={t('surface')}
  >
    {#if !status.loaded}<p>
        {@render mediaPrompt(true)}
      </p>{/if}
  </div>
  {#if timeline}<div class="scrubber">
      <button
        aria-label={t('previous')}
        disabled={disabled || !previousCut}
        onclick={() => oncut(true)}
      >
        ◂
      </button>
      <TimelineStrip
        {cues}
        {cuts}
        {selected}
        start={timeline.start}
        span={timeline.span}
        duration={timeline.duration}
        position={status.positionSeconds}
        mediaKey={status.session}
        enabled={!disabled && status.loaded}
        onmove={onseek}
        ongesture={(active) => {
          if (timeline) timeline.interacting = active;
        }}
      />
      <button
        aria-label={t('next')}
        disabled={disabled || !nextCut}
        onclick={() => oncut(false)}
      >
        ▸
      </button>
    </div>{/if}
</section>

<style>
  .scrubber {
    display: flex;
    align-items: center;
    gap: 3px;
    height: 20px;
    flex-shrink: 0;
    z-index: 2;
    background: var(--surface-timeline);
  }
  .scrubber button {
    height: 20px;
    min-height: 0;
    padding: 0 5px;
    flex-shrink: 0;
  }
  .scrubber :global(canvas) {
    flex: 1;
    width: 0;
  }
  .filename {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
    min-width: 0;
    color: var(--text-muted);
  }

  .panelbar {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 32px;
    padding: 4px 8px;
    background: var(--surface-raised);
    flex-shrink: 0;
  }

  .panelbar button {
    padding: 1px 5px;
    min-height: 22px;
    white-space: nowrap;
    font-size: 11px;
  }
  .panelbar button[aria-pressed='true'] {
    box-shadow: inset 0 -2px currentColor;
    font-weight: bold;
  }
  .panelbar strong {
    font-size: 12px;
  }

  .video-panel {
    display: flex;
    flex-direction: column;
    min-height: 0;
    min-width: 0;
  }

  .video-panel .panelbar {
    z-index: 2;
  }

  .video-space {
    flex: 1;
    position: relative;
    min-height: 0;
    background: transparent;
    /* Cover the scrollable workspace while retaining the legacy video hole. */
    box-shadow: 0 0 0 max(100vmax, var(--workspace-height)) var(--surface-base);
    z-index: 0;
  }

  .video-space p {
    position: absolute;
    inset: 0;
    margin: 0;
    padding: 4px;
    display: flex;
    align-items: center;
    justify-content: center;
    flex-direction: column;
    gap: 4px;
    font-size: 11px;
    line-height: 1.3;
    overflow-wrap: anywhere;
    overflow: hidden;
    text-align: center;
    color: var(--text-on-video);
  }

  .video-space.covered {
    /* Only the loaded legacy renderer needs a transparent webview hole. */
    background: var(--surface-video);
  }

  @media (max-width: 799px), (max-height: 609px) {
    .filename {
      flex-basis: 100%;
    }
  }
</style>
