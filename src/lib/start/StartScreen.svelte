<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import RecentList from './RecentList.svelte';
  import type { RecentWork } from './recent-work.svelte';
  import {
    actionDescription,
    shortcutLabel,
  } from '../workspace/action-registry';
  import type { RecentEntry, ShortcutPreferences } from '../client';
  import RecoveryCard from '../document/RecoveryCard.svelte';
  import type { Recovery } from '../document/recovery.svelte';
  import type { Workspace } from '../workspace/workspace.svelte';
  const t = $derived(interfaceText().getFixedT(null, 'start'));
  let {
    workspace,
    shortcuts,
    recovery,
    onopen,
    onnew,
    onimport,
    recent,
    onrecent,
  }: {
    workspace: Workspace;
    shortcuts: ShortcutPreferences;
    recovery: Recovery;
    onopen: () => Promise<void>;
    onnew: () => Promise<void>;
    onimport: () => Promise<void>;
    recent: RecentWork;
    onrecent: (entry: RecentEntry) => Promise<void>;
  } = $props();
  // Keep the initiating button focused during a delayed picker response.
  // aria-disabled does not suppress clicks, so guard both entry points here.
  function open() {
    if (workspace.canAct) void onopen();
  }
  const shortcut = $derived(
    shortcutLabel(
      actionDescription('commandPalette', shortcuts).shortcut,
      navigator.platform.startsWith('Mac'),
    ),
  );
</script>

<section class="start-screen" aria-label={t('title')}>
  <div class="welcome">
    <h1>{t('title')}</h1>
    <p class="lead">
      {t('lead')}
    </p>
    <button
      class="drop"
      aria-disabled={!workspace.canAct}
      aria-describedby={workspace.pickerError ? 'picker-feedback' : undefined}
      onclick={open}
    >
      <strong>{t(workspace.dropFailed ? 'pickFile' : 'drop')}</strong>
      <span>
        MP4, MKV, MOV · SRT, ASS, SSA, VTT, STL · .vsfproject · VisualSubSync
        .vssprj
      </span>
      <span>
        {workspace.dropFailed
          ? interfaceText().t('workspace:dropFailed')
          : t('choose')}
      </span>
    </button>
    <p class="open-hint">
      {#if workspace.pickerError}
        <span id="picker-feedback" title={workspace.errorDetail || undefined}>
          {workspace.pickerError}
        </span>
      {:else if workspace.menuFailed}
        <span class="menu-feedback" title={workspace.errorDetail || undefined}>
          {shortcut ? t('menuShortcut', { shortcut }) : workspace.error}
        </span>
      {:else if shortcut}
        {t('commands', { shortcut })}
      {/if}
    </p>
    <div class="actions">
      <button
        data-variant="primary"
        aria-disabled={!workspace.canAct}
        aria-describedby={workspace.pickerError ? 'picker-feedback' : undefined}
        onclick={open}
      >
        {t('open')}
      </button>
      <button disabled={!workspace.canAct} onclick={() => void onnew()}>
        {t('new')}
      </button>
      <button disabled={!workspace.canAct} onclick={() => void onimport()}>
        {t('import')}
      </button>
    </div>
  </div>
  <aside class="start-side">
    <RecentList {recent} disabled={!workspace.canAct} onopen={onrecent} />
    <RecoveryCard {recovery} {workspace} />
  </aside>
</section>

<style>
  .start-screen {
    display: grid;
    grid-template-columns: minmax(0, 1.3fr) minmax(280px, 1fr);
    gap: 40px;
    align-content: safe center;
    overflow-wrap: anywhere;
    padding: clamp(24px, 5vw, 72px);
    z-index: 2;
    overflow: auto;
  }
  h1,
  .drop strong {
    text-wrap: balance;
  }
  h1 {
    font-size: 32px;
    margin: 0 0 16px;
  }
  .lead {
    color: var(--text-muted);
    font-size: 16px;
    line-height: 1.6;
    max-width: 44ch;
  }
  .drop {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    white-space: normal;
    width: 100%;
    min-height: 200px;
    scroll-margin-bottom: 4em;
    padding: 24px;
    gap: 14px;
    border: 2px dashed var(--line-strong);
    border-radius: var(--radius-lg);
    background: var(--surface-panel);
  }
  .drop strong,
  .drop span {
    max-width: 100%;
    overflow-wrap: anywhere;
    text-align: center;
  }
  .drop strong {
    font-size: 18px;
  }
  .drop span {
    color: var(--text-muted);
  }
  /* The footer can be below the recent list. Use the existing hint position
     between the two Open buttons, reserving room for a wrapped response. */
  .open-hint {
    /* A fallback font for some scripts can increase normal line height. */
    line-height: 1.5;
    min-height: 2lh;
    margin-top: 8px;
  }
  #picker-feedback,
  .menu-feedback {
    color: var(--err);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 20px;
  }
  .actions button {
    max-width: 100%;
    white-space: normal;
  }
  .start-side {
    display: flex;
    flex-direction: column;
    gap: 24px;
  }
  @media (max-width: 799px) {
    .start-side:has(:global(.recovery)) {
      grid-row: 1;
    }
    .start-side > :global(.recovery) {
      order: -1;
    }
    .start-screen {
      grid-template-columns: minmax(0, 1fr);
      align-content: start;
      gap: 24px;
    }
  }
</style>
