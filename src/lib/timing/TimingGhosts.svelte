<script lang="ts">
  import type { TimingGhost } from './review-preview';
  let {
    ghosts,
    start,
    span,
  }: { ghosts: TimingGhost[]; start: number; span: number } = $props();
</script>

<div class="ghosts" aria-hidden="true">
  {#each ghosts as ghost (ghost.id)}
    {#if span > 0 && ghost.endMs / 1000 >= start && ghost.startMs / 1000 <= start + span}
      {const left = $derived(
        Math.max(0, ((ghost.startMs / 1000 - start) / span) * 100),
      )}
      {const right = $derived(
        Math.min(100, ((ghost.endMs / 1000 - start) / span) * 100),
      )}
      <div
        class={['ghost', { updating: ghost.updating }]}
        data-preview-cue={ghost.id}
        style:left={`${left}%`}
        style:width={`${Math.max(0, right - left)}%`}
      ></div>
    {/if}
  {/each}
</div>

<style>
  .ghosts {
    position: absolute;
    inset: 20px 0 3px;
    pointer-events: none;
    overflow: hidden;
  }
  .updating {
    opacity: 0.55;
  }
  .ghost {
    position: absolute;
    top: 2px;
    bottom: 2px;
    min-width: 1px;
    border: 1px dashed var(--text-muted);
    box-shadow: 0 0 0 1px var(--surface-timeline);
    box-sizing: border-box;
  }
</style>
