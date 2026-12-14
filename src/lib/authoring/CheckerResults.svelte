<script lang="ts">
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
  <p role="status">{batch.cancelled ? 'Cancelling checks…' : batch.progress}</p>
{:else if !batch.current()}
  <p role="alert">Checker inputs changed. Run again.</p>
{:else if batch.error}
  <p role="alert">Checks incomplete. {batch.error}</p>
{:else if batch.cancelled}
  <p role="status">Checks cancelled. No subtitles changed.</p>
{:else}
  <section aria-label="Combined findings">
    {#if failures.length || batch.truncated}
      <div role="alert">
        <strong>Incomplete results</strong>
        {#each failures as report (report.path)}
          <div>{report.path} · {report.error}</div>
        {/each}
        {#if batch.truncated}
          <div>
            Only the first {batch.findings.length} findings fit. Check fewer cues
            or plugins to see the rest.
          </div>
        {/if}
      </div>
    {/if}
    <div class="toolbar">
      <h3>Findings ({matches.length})</h3>
      <select
        aria-label="Filter by checker"
        bind:value={checker}
        onchange={() => (offset = 0)}
      >
        <option value={-1}>All checkers</option>
        {#each batch.reports as report, i (report.path)}
          <option value={i} title={report.path}
            >{names[i]} · {report.error
              ? 'Failed'
              : report.findingsTotal}</option
          >
        {/each}
      </select>
      <label
        ><input
          type="checkbox"
          bind:checked={selected}
          onchange={() => (offset = 0)}
        /> Selected cues only</label
      >
    </div>
    <p class="note">
      Scene coverage · {batch.reports[0]?.sceneCoverage}. Choose a cue to return
      to the editor.
      {#if checker < 0 ? batch.reports.some((report) => report.approximateTextWidth) : batch.reports[checker]?.approximateTextWidth}
        Pixel widths are estimates.
      {/if}
    </p>
    {#if matches.length}
      {#if matches.length > 50}
        <div class="toolbar pager">
          <button disabled={offset === 0} onclick={() => (offset -= 50)}
            >Previous findings</button
          >
          <span
            >{offset + 1}–{Math.min(offset + 50, matches.length)} of {matches.length}</span
          >
          <button
            disabled={offset + 50 >= matches.length}
            onclick={() => (offset += 50)}>Next findings</button
          >
        </div>
      {/if}
      <ul>
        {#each matches.slice(offset, offset + 50) as row, index (index)}
          {@const id = Number(row.cueId)}
          <li>
            <button
              disabled={!oncue}
              onclick={() => {
                if (batch.current()) oncue?.(id);
              }}>Cue {numbers.get(id)}</button
            >
            <span title={batch.reports[row.checker]?.path}
              >{names[row.checker]}</span
            >
            <span>{row.message}</span>
          </li>
        {/each}
      </ul>
    {:else}
      <p>No findings to show for this filter.</p>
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
    display: flex;
    align-items: center;
    gap: 12px;
    flex-wrap: wrap;
    margin: 10px 0;
  }
  .pager {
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
    max-width: min(100%, 22rem);
  }
  ul {
    margin: 0;
    padding: 0;
  }
  li {
    display: grid;
    align-items: baseline;
    grid-template-columns: auto minmax(0, 25%) minmax(0, 1fr);
    gap: 10px;
    padding: 6px 0;
    border-top: 1px solid var(--line-strong);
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
