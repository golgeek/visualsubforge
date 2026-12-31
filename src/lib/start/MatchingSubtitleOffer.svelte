<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import type { MatchingSubtitles } from './matching-subtitles.svelte';
  let { matches, disabled }: { matches: MatchingSubtitles; disabled: boolean } =
    $props();
  const t = $derived(interfaceText().getFixedT(null, 'start'));
  const offer = $derived(matches.visible);
  const name = (path: string) => path.split(/[\\/]/).pop() || path;
  let selected = $derived(offer?.paths[0] ?? '');
</script>

{#if offer}
  <div class="matches">
    {#if offer.paths.length > 1}
      <span role="status">{t('matches', { count: offer.paths.length })}</span>
      <select
        aria-label={t('matchList')}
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
    >
      {offer.paths.length === 1
        ? t('openMatch', { filename: name(selected) })
        : t('openSelected')}
    </button>
    <button
      data-variant="quiet"
      {disabled}
      aria-label={t('dismissMatches')}
      onclick={() => matches.dismiss()}
    >
      {interfaceText().t('workspace:dismiss')}
    </button>
  </div>
{/if}

<style>
  .matches {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
    max-width: 100%;
  }
  span {
    color: var(--text-muted);
    overflow-wrap: anywhere;
  }
  select,
  .open {
    min-width: 0;
    max-width: min(100%, 32ch);
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .open {
    max-width: min(100%, 50ch);
  }
</style>
