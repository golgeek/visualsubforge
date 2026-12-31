<script lang="ts">
  import type { Snippet } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  let {
    kind = 'findings',
    offset,
    shown,
    total,
    disabled = false,
    onpage,
    children,
  }: {
    kind?: 'findings' | 'changes' | 'text';
    offset: number;
    shown: number;
    total: number;
    disabled?: boolean;
    onpage: (offset: number) => void;
    children: Snippet;
  } = $props();

  const t = $derived(interfaceText().getFixedT(null, 'plugins'));
  const labels = {
    findings: ['previousFindings', 'nextFindings'],
    changes: ['previousChanges', 'nextChanges'],
    text: ['firstChunk', 'nextChunk'],
  } as const;
  const text = $derived(kind === 'text');
  const paged = $derived(text || total > 50);
  let pager = $state<HTMLDivElement>();
  let rows = $state<HTMLDivElement>();
  let pagerHeight = $state(0);
  let pageSpace = $state(0);
  function turnPage(start: number) {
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
    onpage(start);
  }
</script>

<div>
  {#if paged}
    <div
      class={['toolbar pager', { changes: kind === 'changes' }]}
      bind:this={pager}
      bind:offsetHeight={pagerHeight}
    >
      <button
        disabled={disabled || offset === 0}
        onclick={() => turnPage(text ? 0 : Math.max(0, offset - 50))}
      >
        {t(labels[kind][0])}
      </button>
      <span>
        {t(text ? 'byteRange' : 'page', {
          first: offset + 1,
          last: offset + shown,
          total,
        })}
      </span>
      <button
        disabled={disabled || offset + shown >= total}
        onclick={() => turnPage(offset + shown)}
      >
        {t(labels[kind][1])}
      </button>
    </div>
  {/if}
  <div
    class="rows"
    bind:this={rows}
    style:--pager-height={(paged ? pagerHeight : 0) + 'px'}
    style:min-height={paged ? pageSpace + 'px' : undefined}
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
  /* The compact preview already pins the accept/cancel header. */
  :global(dialog.compact) .pager {
    position: static;
  }
  /* On short screens a pinned toolbar can obscure the Before / After labels. */
  @media (max-height: 450px) {
    .pager.changes {
      position: static;
    }
  }
  /* A wrapped sticky pager must leave the centered first result visible
     even when the browser ignores its scroll margin. */
  @media (max-height: 450px) and (max-width: 800px) {
    .pager {
      padding-block: 1px;
      row-gap: 2px;
    }
  }
  .rows :global(li),
  .rows :global(button),
  .rows :global(article),
  .rows :global(pre) {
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
