<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { formatDateTime } from '../ui/date-format';
  import type { Recovery } from './recovery.svelte';
  import type { Workspace } from '../workspace/workspace.svelte';
  const t = $derived(interfaceText().getFixedT(null, 'recovery'));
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

  // Discard replaces the focused button. Move focus to the safe choice and
  // follow it if a resized window pushes the confirmation below the fold.
  function focusCancel(button: HTMLButtonElement) {
    button.focus();
    const reveal = () => {
      if (document.activeElement === button)
        button.scrollIntoView({ block: 'nearest' });
    };
    window.addEventListener('resize', reveal);
    return { destroy: () => window.removeEventListener('resize', reveal) };
  }
</script>

{#if recovery.status.entries.length || recovery.status.error}
  <aside class="recovery" aria-label={t('label')}>
    <h2>{t('title')}</h2>
    {#if recovery.status.error}<p role="alert">
        {t('error', { error: recovery.status.error })}
      </p>{/if}
    {#if recovery.status.entries.length}<p>
        {t('explanation')}
      </p>{/if}
    {#each recovery.status.entries as entry (entry.id)}
      {@const label =
        entry.sourcePath?.split(/[\\/]/).pop() ??
        (entry.suggestedName
          ? entry.videoFilename
            ? t('fromVideo', {
                name: entry.suggestedName,
                video: entry.videoFilename,
              })
            : entry.suggestedName
          : entry.error
            ? entry.id
            : t('untitled'))}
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
          onclick={() => void onchoose(entry.id, true)}>{t('recover')}</button
        >
        {#if recovery.discardId === entry.id}
          <div class="confirmation">
            <span>{t('question')}</span>
            <button
              disabled={blocked}
              onclick={() => void onchoose(entry.id, false)}
              >{t('confirm')}</button
            >
            <button
              disabled={blocked}
              use:focusCancel
              onclick={() => (recovery.discardId = null)}>{t('cancel')}</button
            >
          </div>
        {:else}
          <button
            disabled={blocked}
            onclick={() => (recovery.discardId = entry.id)}
            >{t('discard')}</button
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
  .recovery button {
    white-space: normal;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .recovery h2 {
    margin: 0 0 8px;
    overflow-wrap: anywhere;
  }
  @media (max-height: 450px) {
    .recovery {
      padding: 8px;
    }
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
    flex: 1 1 9rem;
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
  .confirmation span {
    flex-basis: 100%;
    overflow-wrap: anywhere;
  }
  @media (max-width: 500px) {
    .identity {
      flex-basis: 100%;
    }
  }
  .confirmation {
    flex-basis: 100%;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
</style>
