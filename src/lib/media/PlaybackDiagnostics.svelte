<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { buildIdentity } from '../client';
  import type { Workspace } from '../workspace/workspace.svelte';
  import type { MediaSession } from './media-session.svelte';
  import type { TimelineView } from '../timeline/timeline-view.svelte';
  const t = $derived(interfaceText().getFixedT(null, 'playback'));
  let {
    workspace,
    media,
    timeline,
    diagnostics,
    hardware = $bindable(),
  }: {
    workspace: Workspace;
    media: MediaSession;
    timeline: TimelineView;
    diagnostics: boolean;
    hardware: boolean;
  } = $props();
  const status = $derived(media.status);
  const identity = $derived(
    diagnostics ? buildIdentity().catch(() => null) : null,
  );
</script>

{#if diagnostics}
  <aside class="diagnostics panel" aria-label={t('diagnostics')}>
    <div class="panelbar">
      <strong>{t('diagnostics')}</strong>
      <button onclick={() => void workspace.run('diagnostics')}
        >{t('close')}</button
      >
    </div>
    <p>
      {#await identity}VisualSubForge …{:then value}{value
          ? 'VisualSubForge ' + value
          : t('buildUnavailable')}{/await}
    </p>
    <label>
      {t('decode')}
      <select
        bind:value={hardware}
        aria-describedby={hardware ? 'decoder-fallback' : undefined}
      >
        <option value={true}>{t('hardware')}</option>
        <option value={false}>{t('software')}</option>
      </select>
    </label>
    {#if hardware}<p id="decoder-fallback">{t('fallback')}</p>{/if}
    <p>
      {t('decoder', { name: status.hardwareDecoder || t('none') })} ·
      {t('drops', {
        decoder: status.decoderDrops ?? '—',
        output: status.outputDrops ?? '—',
      })} ·
      {t('swaps', {
        value: status.swapCounterAvailable
          ? status.renderedFrames
          : t('unavailable'),
      })} ·
      {t('session', { id: status.session })} ·
      {t('clock', { mode: t(status.queuedAudioClock ? 'queued' : 'legacy') })}
    </p>
    {#if status.loaded}
      {#if media.colorWarning}<p>{media.colorWarning}</p>{/if}
      <p>
        {t('cursor', { seconds: media.editCursorSeconds.toFixed(3) })} ·
        {t('transport', { state: t(status.runState) })} ·
        {media.displayedFrameSeconds === null
          ? t('noFrame')
          : t('frame', { seconds: media.displayedFrameSeconds.toFixed(6) })}
      </p>
    {/if}
    <p>
      {t('stream', { index: timeline.wave?.audioStreamIndex ?? '—' })} ·
      {t('origin', { seconds: timeline.wave?.containerOriginSeconds ?? '—' })}
    </p>
    {#if timeline.failure}
      <p>
        {interfaceText().t(timeline.failure.key, { ns: 'waveform' })}
        {timeline.failure.detail}
      </p>
    {/if}
  </aside>
{/if}

<style>
  .diagnostics {
    background: var(--surface-panel);
    overflow-wrap: anywhere;
    position: absolute;
    right: 12px;
    top: 52px;
    width: min(520px, 90%);
    border: 1px solid var(--line-strong);
    box-shadow: var(--shadow-pop);
    z-index: 5;
    padding: 10px;
    max-height: calc(100dvh - 64px);
    overflow: auto;
  }
  .diagnostics label {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 10px;
  }
  @media (max-width: 799px), (max-height: 609px) {
    .diagnostics {
      position: fixed;
      top: 12px;
      max-height: calc(100dvh - 24px);
    }
  }
  #decoder-fallback {
    margin: 4px 0;
    color: var(--text-muted);
  }
  .diagnostics select {
    min-width: 0;
    max-width: 100%;
  }
  .panelbar {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
    min-height: 32px;
    padding: 4px 8px;
    background: var(--surface-raised);
    flex-shrink: 0;
  }
  .panelbar strong {
    font-size: 12px;
  }
  .panelbar button {
    padding: 1px 8px;
    max-width: 100%;
    white-space: normal;
  }
</style>
