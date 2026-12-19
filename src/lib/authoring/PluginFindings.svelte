<script lang="ts">
  import type { Snippet } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  let {
    offset,
    shown,
    total,
    disabled = false,
    onpage,
    children,
  }: {
    offset: number;
    shown: number;
    total: number;
    disabled?: boolean;
    onpage: (offset: number) => void;
    children: Snippet;
  } = $props();

  const t = $derived(interfaceText().getFixedT(null, 'plugins'));
  let pager = $state<HTMLDivElement>();
  let rows = $state<HTMLDivElement>();
  let pagerHeight = $state(0);
  let pageSpace = $state(0);
  function turnPage(delta: number) {
    const dialog = pager?.closest('dialog');
    if (dialog && pager && rows) {
      // A short last page must not force the dialog to scroll back. If the
      // pager is pinned, bring the first new row back below the controls.
      const bottom = pager.getBoundingClientRect().bottom;
      pageSpace = Math.max(0, dialog.getBoundingClientRect().bottom - bottom);
      dialog.scrollTop += Math.min(
        0,
        rows.getBoundingClientRect().top - bottom,
      );
    }
    onpage(offset + delta);
  }
</script>

<div>
  {#if total > 50}
    <div
      class="toolbar pager"
      bind:this={pager}
      bind:offsetHeight={pagerHeight}
    >
      <button disabled={disabled || offset === 0} onclick={() => turnPage(-50)}
        >{t('previousFindings')}</button
      >
      <span
        >{t('page', {
          first: offset + 1,
          last: offset + shown,
          total,
        })}</span
      >
      <button
        disabled={disabled || offset + 50 >= total}
        onclick={() => turnPage(50)}>{t('nextFindings')}</button
      >
    </div>
  {/if}
  <div
    class="rows"
    bind:this={rows}
    style:--pager-height={(total > 50 ? pagerHeight : 0) + 'px'}
    style:min-height={total > 50 ? pageSpace + 'px' : undefined}
  >
    {@render children()}
  </div>
</div>

<style>
  .pager {
    display: grid;
    align-items: center;
    gap: 8px;
    margin: 10px 0;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
    grid-template-columns: minmax(0, 1fr) 12em minmax(0, 1fr);
    text-align: center;
    position: sticky;
    top: -18px;
    padding: 8px 0;
    background: var(--surface-panel);
  }

  button {
    height: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .rows :global(li),
  .rows :global(li button) {
    scroll-margin-top: var(--pager-height);
  }
  @media (max-width: 800px) {
    .pager {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .pager span {
      grid-area: 1 / 1 / 2 / -1;
    }
  }
</style>
