<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { getContext, onMount } from 'svelte';
  import { LiveFeedback } from '../authoring/live-feedback.svelte';
  const feedback = getContext<LiveFeedback | undefined>(LiveFeedback);
  import type { WorkspaceLayout } from '../layout/workspace-layout.svelte';
  import {
    availableColumn,
    mandatoryColumn,
    moveColumn,
    showColumn,
    type ColumnId,
  } from './cue-columns';
  const t = $derived(interfaceText().getFixedT(null, 'table'));
  let {
    layout,
    styled,
    review = false,
    onclose,
  }: {
    layout: WorkspaceLayout;
    styled: boolean;
    review?: boolean;
    onclose: () => Promise<void>;
  } = $props();
  let dialog: HTMLDialogElement;
  let dragged = $state<ColumnId | null>(null);
  const columns = $derived(
    layout.columns.items.filter((c) => availableColumn(c.id, styled, review)),
  );
  onMount(() => dialog.showModal());
  function move(id: ColumnId, target: ColumnId) {
    layout.setColumns(moveColumn(layout.columns, id, target));
  }
</script>

<dialog
  bind:this={dialog}
  aria-label={t('chooser')}
  oncancel={(e) => {
    e.preventDefault();
    void onclose();
  }}
>
  <h2>{t('columns')}</h2>
  <p>{t('saved')}</p>
  <ol>
    {#each columns as column, index (column.id)}
      {@const label = t(`col_${column.id}`)}
      <li
        draggable={column.id !== 'issue'}
        data-column={column.id}
        ondragstart={(e) => {
          dragged = column.id;
          e.dataTransfer?.setData('text/plain', column.id);
        }}
        ondragend={() => (dragged = null)}
        ondragover={(e) => {
          if (column.id !== 'issue') e.preventDefault();
        }}
        ondrop={(e) => {
          e.preventDefault();
          if (dragged) move(dragged, column.id);
          dragged = null;
        }}
      >
        <span aria-hidden="true">⠿</span>
        <label
          ><input
            type="checkbox"
            checked={column.visible ||
              (column.id === 'original' && layout.columns.originalPending)}
            disabled={mandatoryColumn(column.id)}
            onchange={(e) =>
              layout.setColumns(
                showColumn(layout.columns, column.id, e.currentTarget.checked),
              )}
          />{label}</label
        >
        <button
          aria-label={t('up', { label })}
          disabled={index < 2}
          onclick={() => move(column.id, columns[index - 1]!.id)}>↑</button
        >
        <button
          aria-label={t('down', { label })}
          disabled={column.id === 'issue' || index === columns.length - 1}
          onclick={() => move(column.id, columns[index + 1]!.id)}>↓</button
        >
      </li>
    {/each}
  </ol>
  {#if feedback?.columns?.items.length}
    <fieldset>
      <legend>{feedback.source} · VSS</legend>
      {#each feedback.columns.items as item (item.index)}
        <label
          ><input
            type="checkbox"
            aria-label={'Show VSS ' + item.label}
            checked={item.visible}
            onchange={(e) =>
              feedback.columns?.toggle(item.index, e.currentTarget.checked)}
          />{item.label}</label
        >
      {/each}
      <p>≈ Estimated widths. Review line breaks against the video.</p>
    </fieldset>
  {/if}
  <fieldset>
    <legend>{t('density')}</legend>
    {#each ['compact', 'comfortable'] as density (density)}<label
        ><input
          type="radio"
          name="density"
          value={density}
          checked={layout.columns.density === density}
          onchange={() =>
            layout.setColumns({
              ...layout.columns,
              density: density as 'compact' | 'comfortable',
            })}
        />{density === 'compact' ? t('compact') : t('comfortable')}</label
      >{/each}
  </fieldset>
  <p>{t('drag')}</p>
  <button onclick={() => void onclose()}>{t('done')}</button>
</dialog>

<style>
  dialog {
    width: min(440px, calc(100vw - 32px));
    max-height: calc(100vh - 32px);
    overflow: auto;
    padding: 18px;
    background: var(--surface-panel);
    color: var(--text);
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  h2 {
    margin: 0;
    font-size: 18px;
  }
  p {
    color: var(--text-muted);
    font-size: 12px;
  }
  ol {
    list-style: none;
    padding: 0;
    margin: 12px 0;
  }
  li {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 3px 4px;
  }
  li:hover {
    background: var(--surface-hover);
  }
  li > span {
    color: var(--text-muted);
    cursor: grab;
  }
  label {
    display: flex;
    align-items: center;
    gap: 7px;
  }
  li label {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  li button {
    padding: 0 7px;
  }
  fieldset {
    min-width: 0;
    overflow-wrap: anywhere;
    flex-wrap: wrap;
    display: flex;
    flex-wrap: wrap;
    min-width: 0;
    gap: 8px 14px;
    border: 1px solid var(--line);
    padding: 8px;
  }
  legend {
    color: var(--text-muted);
    font-size: 12px;
  }
</style>
