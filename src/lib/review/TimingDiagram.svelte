<script lang="ts">
  import type { ReviewChange, ReviewReply } from '../client';
  import { interfaceText } from '../i18n/interface.svelte';
  import { formatTime } from '../timeline/timeline';
  let {
    change,
    cuts,
  }: {
    change: ReviewChange;
    cuts: NonNullable<ReviewReply['sceneWindows']>[number] | undefined;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'changes'));
  const sides = ['original', 'revised'] as const;
  const cues = $derived([...change.original, ...change.revised]);
  const start = (group: typeof cues) =>
    Math.min(...group.map((q) => q.start_ms));
  const end = (group: typeof cues) => Math.max(...group.map((q) => q.end_ms));
  const first = $derived(start(cues));
  const length = $derived(Math.max(1, end(cues) - first));
  const pos = (ms: number) => (100 * (ms - first)) / length;
  const signed = (ms: number) => (ms >= 0 ? '+' : '') + ms + ' ms';
  let open = $state(false);
</script>

<details bind:open>
  <summary>{t('diagram')}</summary>
  {#if open}
    {#each sides as side (side)}
      <strong>{t(side)}</strong>
      {#each change[side] as cue (cue.source_index)}
        <span>{formatTime(cue.start_ms)} → {formatTime(cue.end_ms)}</span>
        <div class="track" aria-hidden="true">
          <i
            style:left={pos(cue.start_ms) + '%'}
            style:width={pos(cue.end_ms) - pos(cue.start_ms) + '%'}
          ></i>
          {#each cuts?.markers ?? [] as cut (cut.ms)}
            <b style:left={pos(cut.ms) + '%'}></b>
          {/each}
        </div>
      {:else}
        <div>{t(side === 'original' ? 'missing' : 'removed')}</div>
      {/each}
    {/each}
    {#if change.original.length && change.revised.length}
      <div>
        {t('in', {
          delta: signed(start(change.revised) - start(change.original)),
        })} · {t('out', {
          delta: signed(end(change.revised) - end(change.original)),
        })}
      </div>
    {/if}
    {#each cuts?.markers ?? [] as cut (cut.ms)}
      <div>
        {t('cutAt', { time: formatTime(cut.ms) })} · {t(
          cut.original
            ? cut.revised
              ? 'bothSides'
              : 'originalOnly'
            : cut.revised
              ? 'revisedOnly'
              : 'neitherSide',
        )}
      </div>
    {:else}
      <div>{t('noCuts')}</div>
    {/each}
    {#if cuts && cuts.total > cuts.markers.length}
      <div>
        {t('cutLimit', { shown: cuts.markers.length, total: cuts.total })}
      </div>
    {/if}
  {/if}
</details>

<style>
  details {
    margin-block: 4px;
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
  }
  summary {
    cursor: pointer;
  }
  .track {
    position: relative;
    height: 12px;
    margin: 4px 2px 8px;
    background: var(--line);
  }
  i,
  b {
    position: absolute;
    inset-block: 0;
    min-width: 1px;
    background: var(--accent);
  }
  b {
    inset-block: -2px;
    border-left: 2px solid currentColor;
    box-shadow: -1px 0 var(--surface-raised);
  }
</style>
