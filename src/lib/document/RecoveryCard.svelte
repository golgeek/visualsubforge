<script lang="ts">
  import { formatDateTime } from '../ui/date-format';
  import type { Recovery } from './recovery.svelte';
  import type { Workspace } from '../workspace/workspace.svelte';
  let {
    recovery,
    workspace,
    disabled,
    onchoose = (id, copy) => recovery.choose(id, copy),
  }: {
    recovery: Recovery;
    workspace: Workspace;
    disabled?: boolean;
    onchoose?: (id: string, copy: boolean) => Promise<void>;
  } = $props();
  const blocked = $derived(disabled ?? (workspace.busy || !workspace.ready));
</script>

{#if recovery.status.entries.length || recovery.status.error}
  <aside class="recovery" aria-label="Subtitle recovery">
    <h2>Unsaved work recovered</h2>
    {#if recovery.status.error}<p role="alert">
        Recovery: {recovery.status.error}
      </p>{/if}
    {#if recovery.status.entries.length}<p>
        Recovery snapshots are available. Recover opens an unsaved copy;
        originals stay unchanged.
      </p>{/if}
    {#each recovery.status.entries as entry (entry.id)}
      {@const label =
        entry.sourcePath?.split(/[\\/]/).pop() ??
        (entry.suggestedName
          ? entry.suggestedName +
            (entry.videoFilename ? ' from ' + entry.videoFilename : '')
          : entry.error
            ? entry.id
            : 'Untitled subtitles')}
      <div class="recovery-row">
        <div class="identity" title={entry.sourcePath ?? label}>
          <span class="label">{label}</span>
          {#if entry.capturedMs !== null}
            <time>{formatDateTime(entry.capturedMs)}</time>
          {/if}
          {#if entry.error}<span>{entry.error}</span>{/if}
        </div>
        <button
          disabled={blocked || !!entry.error}
          data-recovery-source={entry.sourcePath}
          onclick={() => void onchoose(entry.id, true)}>Recover</button
        >
        {#if recovery.discardId === entry.id}
          <div class="confirmation">
            <span>Discard this recovery snapshot?</span>
            <button
              disabled={blocked}
              onclick={() => void onchoose(entry.id, false)}
              >Confirm discard</button
            >
            <button
              disabled={blocked}
              onclick={() => (recovery.discardId = null)}>Cancel</button
            >
          </div>
        {:else}
          <button
            disabled={blocked}
            onclick={() => (recovery.discardId = entry.id)}>Discard…</button
          >
        {/if}
      </div>
    {/each}
  </aside>
{/if}

<style>
  .recovery {
    position: relative;
    z-index: 2;
    max-height: 360px;
    overflow: auto;
    padding: 16px;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-lg);
    background: var(--surface-panel);
  }
  .recovery p {
    margin: 4px 0;
  }
  .recovery-row {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 3px 0;
    flex-wrap: wrap;
  }
  .identity {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
  .identity > * {
    display: block;
  }
  .label {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .confirmation {
    flex-basis: 100%;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
</style>
