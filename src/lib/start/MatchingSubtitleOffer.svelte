<script lang="ts">
  import type { MatchingSubtitles } from './matching-subtitles.svelte';
  let { matches, disabled }: { matches: MatchingSubtitles; disabled: boolean } =
    $props();
  const offer = $derived(matches.visible);
  const name = (path: string) => path.split(/[\\/]/).pop() || path;
  let selected = $derived(offer?.paths[0] ?? '');
</script>

{#if offer}
  <div class="matches">
    {#if offer.paths.length > 1}
      <span role="status">{offer.paths.length} matching subtitles</span>
      <select
        aria-label="Matching subtitles"
        bind:value={selected}
        {disabled}
        title={selected}
      >
        {#each offer.paths as path (path)}
          <option value={path}>{name(path)}</option>
        {/each}
      </select>
    {/if}
    <button
      class="open"
      {disabled}
      title={selected}
      onclick={() => void matches.choose(selected)}
      >{offer.paths.length === 1 ? `Open ${name(selected)}` : 'Open'}</button
    >
    <button
      data-variant="quiet"
      {disabled}
      aria-label="Dismiss matching subtitles"
      onclick={() => matches.dismiss()}>Dismiss</button
    >
  </div>
{/if}

<style>
  .matches {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
  }
  span {
    color: var(--text-muted);
  }
  select,
  .open {
    min-width: 0;
    max-width: 32ch;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .open {
    max-width: 50ch;
  }
</style>
