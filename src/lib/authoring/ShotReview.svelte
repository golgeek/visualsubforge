<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { placementFrame, type MediaStatus } from '../client';
  import type { Snippet } from 'svelte';
  let {
    status,
    settled,
    cuts,
    start,
    end,
    onseek,
    overlay,
    aspect = 16 / 9,
  }: {
    status: MediaStatus;
    settled: number | null;
    cuts: readonly number[];
    start: number;
    end: number;
    onseek: (seconds: number) => Promise<boolean>;
    overlay?: Snippet<[number]>;
    aspect?: number;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'styles'));
  let failed = $state('');
  let videoAspect = $state<number | null>(null);
  let error = $state(false);
  let pending = $state(false);
  const clock = $derived(settled === null ? null : Math.round(settled * 1000));
  const frame = $derived(
    status.loaded &&
      status.videoStream !== null &&
      status.paused &&
      clock !== null &&
      !status.seeking
      ? placementFrame(status.session, clock)
      : null,
  );
  const ratio = $derived(
    frame && frame !== failed ? (videoAspect ?? aspect) : aspect,
  );
  const step = $derived(
    Math.max(1, Math.ceil(1000 / (status.nominalFrameRate || 25))),
  );
  const last = $derived(Math.max(start, end - step));
  const visibleCuts = $derived(
    cuts.filter((c) => c * 1000 > start && c * 1000 < end),
  );
  async function sample(ms: number) {
    if (pending) return;
    pending = true;
    error = false;
    try {
      error = !(await onseek(ms / 1000));
    } catch {
      error = true;
    } finally {
      pending = false;
    }
  }
</script>

<section aria-label={t('shotReview')}>
  <div class="samples">
    {#each [start, Math.floor((start + last) / 2), last] as when, i (i)}
      <button
        disabled={!status.loaded || pending}
        onclick={() => void sample(when)}
      >
        {[t('shotFirst'), t('shotMiddle'), t('shotLast')][i]} · {when} ms
      </button>
    {/each}
    {#if visibleCuts.length}
      <select
        aria-label={t('shotCuts')}
        disabled={pending || !status.loaded}
        onchange={(event) => {
          const ms = Number(event.currentTarget.value);
          event.currentTarget.value = '';
          void sample(ms);
        }}
      >
        <option value="" selected disabled>{t('shotCuts')}</option>
        {#each visibleCuts as point, i (i)}
          {const cut = $derived(Math.round(point * 1000))}
          <option value={Math.max(start, cut - step)}>−1 · {cut} ms</option>
          <option value={cut}>{cut} ms</option>
        {/each}
      </select>
    {/if}
  </div>
  <div class="picture">
    {#if frame && frame !== failed}
      {#key frame}<img
          src={frame}
          alt={t('placeImage')}
          onload={(e) => {
            const img = e.currentTarget;
            if (img instanceof HTMLImageElement && img.naturalHeight)
              videoAspect = img.naturalWidth / img.naturalHeight;
          }}
          onerror={() => (failed = frame ?? '')}
        />{/key}
    {:else}<span>{t('placeCanvas')}</span>{/if}
    {#if overlay}
      <div
        class="content"
        style:width={Math.min(100, (ratio / (16 / 9)) * 100) + '%'}
        style:height={Math.min(100, (16 / 9 / ratio) * 100) + '%'}
      >
        {@render overlay(clock ?? start)}
      </div>
    {/if}
  </div>
  <small>{error ? t('shotError') : t('shotCheck')} · {clock ?? '—'} ms</small>
</section>

<style>
  section {
    min-width: 0;
  }
  .samples {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-block: 6px;
  }
  button,
  select {
    min-width: 0;
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .picture {
    position: relative;
    display: grid;
    place-items: center;
    aspect-ratio: 16/9;
    background: #080e15;
    color: #ccd5df;
    border: 1px solid var(--line);
    border-radius: 5px;
    overflow: hidden;
  }
  .content {
    position: absolute;
    overflow: hidden;
    container-type: size;
  }
  img {
    position: absolute;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }
  small {
    display: block;
    color: var(--text-muted);
    font-variant-numeric: tabular-nums;
  }
</style>
