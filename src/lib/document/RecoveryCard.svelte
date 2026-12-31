<script lang="ts">
  import { fromAction } from 'svelte/attachments';
  import { tick } from 'svelte';
  import { recoveryMessage } from './recovery-text';
  import { interfaceDateTime, interfaceText } from '../i18n/interface.svelte';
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
  const available = $derived(
    recovery.status.entries.some((entry) => !entry.error),
  );
  const blocked = $derived(disabled ?? (workspace.busy || !workspace.ready));

  // Discard replaces the focused button. Move focus to the safe choice.
  function focusCancel(button: HTMLButtonElement) {
    button.focus();
  }
  async function discard(id: string, button: HTMLButtonElement) {
    const confirmation = button.parentElement;
    await onchoose(id, false);
    await tick();
    // The pending operation disables the buttons and may drop focus.
    if (
      recovery.discardError &&
      confirmation?.isConnected &&
      (document.activeElement === document.body ||
        confirmation.contains(document.activeElement))
    ) {
      const cancel =
        confirmation.querySelector<HTMLButtonElement>('button:last-child');
      // A visible button can still leave the error above the viewport.
      // Keep Cancel reachable even if the whole prompt cannot fit.
      cancel?.focus({ preventScroll: true });
      confirmation.scrollIntoView({ block: 'nearest' });
      cancel?.scrollIntoView({ block: 'nearest' });
    }
  }

  // A larger font can wrap a diagnostic and push an already focused action
  // below the fold without a window resize or a new focus event.
  function followFocus(list: HTMLElement) {
    const reveal = () => {
      const button = document.activeElement;
      if (button instanceof HTMLButtonElement && list.contains(button))
        button.scrollIntoView({ block: 'nearest' });
    };
    const observer = new ResizeObserver(reveal);
    observer.observe(list);
    window.addEventListener('resize', reveal);
    return {
      destroy() {
        observer.disconnect();
        window.removeEventListener('resize', reveal);
      },
    };
  }
</script>

{#if recovery.status.entries.length || recovery.warning}
  <aside class="recovery" aria-label={t('label')}>
    <h2>{t(available ? 'title' : 'label')}</h2>
    {#if recovery.warning}<p role="alert">
        {recovery.warning}
      </p>{/if}
    {#if available}<p>
        {t('explanation')}
      </p>{/if}
    <div {@attach fromAction(followFocus)}>
      {#each recovery.status.entries as entry (entry.id)}
        {const label = $derived(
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
                : t('untitled')),
        )}
        <div class="recovery-row">
          <div class="identity" title={entry.sourcePath ?? label}>
            <span class="label">{label}</span>
            {#if entry.capturedMs !== null}
              <time>{interfaceDateTime(entry.capturedMs)}</time>
            {/if}
            {#if entry.error}<span>
                {recoveryMessage(entry.error, interfaceText())}
              </span>{/if}
          </div>
          <button
            disabled={blocked || !!entry.error}
            data-recovery-source={entry.sourcePath}
            onclick={() => void onchoose(entry.id, true)}
          >
            {t('recover')}
          </button>
          {#if recovery.discardId === entry.id}
            <div class="confirmation">
              {#if recovery.discardError}
                <span class="failure">{recovery.discardError}</span>
              {/if}
              <span>{t('question')}</span>
              <button
                disabled={blocked}
                onclick={(event) => void discard(entry.id, event.currentTarget)}
              >
                {t('confirm')}
              </button>
              <button
                disabled={blocked}
                {@attach focusCancel}
                onclick={() => recovery.confirmDiscard(null)}
              >
                {t('cancel')}
              </button>
            </div>
          {:else}
            <button
              disabled={blocked}
              onclick={() => recovery.confirmDiscard(entry.id)}
            >
              {t('discard')}
            </button>
          {/if}
        </div>
      {/each}
    </div>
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
    scroll-margin-block: 8px;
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
    overflow-wrap: anywhere;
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
  .failure {
    color: var(--err);
  }
  @media (max-width: 500px) {
    .identity {
      flex-basis: 100%;
    }
  }
  .confirmation {
    scroll-margin-block: 12px;
    flex-basis: 100%;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 8px;
  }
</style>
