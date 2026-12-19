<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import { type PluginBatch, checkerLabel } from './plugin-batch.svelte';

  let {
    batch,
    subtitles,
    oncue,
  }: {
    batch: PluginBatch;
    subtitles: DocumentSession;
    oncue: ((id: number) => void) | undefined;
  } = $props();

  const t = $derived(interfaceText().getFixedT(null, 'plugins'));
  let pager = $state<HTMLDivElement>();
  let rows = $state<HTMLUListElement>();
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
    offset += delta;
  }

  let checker = $state(-1);
  let selected = $state(false);
  let offset = $state(0);
  const numbers = $derived(
    new Map(subtitles.snapshot.cues.map((cue, i) => [cue.id, i + 1])),
  );
  const matches = $derived(
    checker < 0 && !selected
      ? batch.findings
      : batch.findings.filter(
          (f) =>
            (checker < 0 || f.checker === checker) &&
            (!selected || subtitles.selectedIds.has(Number(f.cueId))),
        ),
  );
  const failures = $derived(batch.reports.filter((r) => r.error));
  const names = $derived(
    batch.reports.map((r) => `${r.number}. ${r.name || checkerLabel(r.path)}`),
  );
</script>

{#if batch.running}
  <p role="status">
    {batch.cancelled ? t('cancellingChecks') : batch.progress}
  </p>
{:else if !batch.current()}
  <p role="alert">{t('inputsChanged')}</p>
{:else if batch.error}
  <p role="alert">{t('incompleteChecks', { error: batch.error })}</p>
{:else if batch.cancelled}
  <p role="status">{t('cancelledChecks')}</p>
{:else}
  <section aria-label={t('combined')}>
    {#if failures.length || batch.truncated}
      <div role="alert">
        <strong>{t('incomplete')}</strong>
        {#each failures as report (report.path)}
          <div>{report.path} · {report.error}</div>
        {/each}
        {#if batch.truncated}
          <div>
            {t('truncated', { count: batch.findings.length })}
          </div>
        {/if}
      </div>
    {/if}
    <div class="toolbar">
      <h3>{t('findings', { total: matches.length })}</h3>
      <select
        aria-label={t('filter')}
        title={batch.reports[checker]?.path}
        bind:value={checker}
        onchange={() => (offset = 0)}
      >
        <option value={-1}>{t('allCheckers')}</option>
        {#each batch.reports as report, i (report.path)}
          <option value={i} title={report.path}
            >{names[i]} · {report.error
              ? t('phase_failed')
              : report.findingsTotal}</option
          >
        {/each}
      </select>
      <label
        ><input
          type="checkbox"
          bind:checked={selected}
          onchange={() => (offset = 0)}
        />
        {t('selectedOnly')}</label
      >
    </div>
    <p class="note">
      {#if batch.reports[0]}{t(`coverage_${batch.reports[0].sceneCoverage}`)}.
      {/if}
      {t('returnToEditor')}
      {#if checker < 0 ? batch.reports.some((report) => report.approximateTextWidth) : batch.reports[checker]?.approximateTextWidth}
        {t('approximate')}
      {/if}
    </p>
    {#if matches.length}
      {#if matches.length > 50}
        <div
          class="toolbar pager"
          bind:this={pager}
          bind:offsetHeight={pagerHeight}
        >
          <button disabled={offset === 0} onclick={() => turnPage(-50)}
            >{t('previousFindings')}</button
          >
          <span
            >{t('page', {
              first: offset + 1,
              last: Math.min(offset + 50, matches.length),
              total: matches.length,
            })}</span
          >
          <button
            disabled={offset + 50 >= matches.length}
            onclick={() => turnPage(50)}>{t('nextFindings')}</button
          >
        </div>
      {/if}
      <ul
        bind:this={rows}
        style:--pager-height={(matches.length > 50 ? pagerHeight : 0) + 'px'}
        style:min-height={matches.length > 50 ? pageSpace + 'px' : undefined}
      >
        {#each matches.slice(offset, offset + 50) as row, index (index)}
          {@const id = Number(row.cueId)}
          <li>
            <button
              disabled={!oncue}
              onclick={() => {
                if (batch.current()) oncue?.(id);
              }}>{t('cue', { number: numbers.get(id) })}</button
            >
            <span title={batch.reports[row.checker]?.path}
              >{names[row.checker]}</span
            >
            <span>{row.message}</span>
          </li>
        {/each}
      </ul>
    {:else}
      <p>{t('emptyFilter')}</p>
    {/if}
  </section>
{/if}

<style>
  section {
    margin-top: 16px;
  }
  [role='alert'] {
    border-left: 3px solid var(--warn);
    padding: 8px 12px;
    background: var(--warn-soft);
  }
  .toolbar {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.4fr) minmax(0, 1.4fr);
    align-items: center;
    gap: 8px;
    font-variant-numeric: tabular-nums;
    overflow-wrap: anywhere;
    margin: 10px 0;
  }
  .pager {
    grid-template-columns: minmax(0, 1fr) 12em minmax(0, 1fr);
    text-align: center;
    position: sticky;
    top: -18px;
    padding: 8px 0;
    background: var(--surface-panel);
  }
  h3 {
    margin: 0;
    font-size: 16px;
  }
  select {
    min-width: 0;
    width: 100%;
  }
  button {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  label {
    display: flex;
    align-items: center;
    gap: 6px;
  }
  input {
    flex-shrink: 0;
  }
  .pager button {
    height: 100%;
  }
  ul {
    margin: 0;
    padding: 0;
  }
  li,
  li button {
    scroll-margin-top: var(--pager-height);
  }
  li {
    display: grid;
    align-items: baseline;
    grid-template-columns: 11em minmax(0, 25%) minmax(0, 1fr);
    gap: 10px;
    padding: 6px 0;
    border-top: 1px solid var(--line-strong);
  }
  @media (max-width: 800px) {
    .toolbar {
      grid-template-columns: minmax(0, 1fr);
    }
    .pager {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    .pager span {
      grid-area: 1 / 1 / 2 / -1;
    }
    li {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
      gap: 6px;
    }
    li span:last-child {
      grid-column: 1 / -1;
    }
  }
  li span,
  p,
  [role='alert'] {
    overflow-wrap: anywhere;
  }
  .note {
    font-size: 12px;
    color: var(--text-muted);
  }
</style>
