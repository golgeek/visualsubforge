<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import type { WindowChrome } from './window-chrome.svelte';
  import type { ActionGroup } from './action-registry';
  const groups: ActionGroup[] = [
    'File',
    'Edit',
    'Cue',
    'View',
    'Playback',
    'Review',
    'Help',
  ];
  import type { Workspace } from './workspace.svelte';
  import type { MediaSession } from '../media/media-session.svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import type { ProjectWorkflow } from '../project/project-workflow.svelte';
  const t = $derived(interfaceText().getFixedT(null, 'workspace'));
  let {
    workspace,
    chrome,
    ongroup,
    media,
    subtitles,
    projects,
    nativeMenus,
    diagnostics,
    showScenes = $bindable(),
    sceneState,
    onrecovery,
    recoveryAvailable = false,
    issueCount = null,
    onissues,
    onchanges,
  }: {
    workspace: Workspace;
    chrome?: WindowChrome;
    ongroup?: (group: ActionGroup) => void;
    media: MediaSession;
    subtitles: DocumentSession;
    projects: Pick<ProjectWorkflow, 'path'>;
    nativeMenus: boolean;
    diagnostics: boolean;
    showScenes: boolean;
    onrecovery?: () => void;
    recoveryAvailable?: boolean;
    issueCount?: number | null;
    onissues?: () => void;
    onchanges?: () => void;
    sceneState: { pending: boolean; running: boolean };
  } = $props();
  const menu = $derived(interfaceText().getFixedT(null, 'menus'));
  const doc = $derived(subtitles.snapshot);
  const status = $derived(media.status);
  const documentName = $derived(
    doc.path?.split(/[\\/]/).pop() ??
      doc.extractedFrom?.suggested_name ??
      (doc.loaded ? interfaceText().t('recovery:untitled') : t('noSubtitles')),
  );
  const displayName = $derived(
    documentName + (doc.dirty || subtitles.dirty ? ' •' : ''),
  );
  const filename = $derived(
    doc.requiresSaveAs ? t('saveAs', { name: displayName }) : displayName,
  );
  const comparisonFile = $derived(doc.review?.path?.split(/[\\/]/).pop());
</script>

<header
  class="toolbar"
  class:mac-overlay={chrome?.overlay && chrome.platform === 'macos'}
>
  <strong>{chrome?.menus ? 'VSF' : 'VisualSubForge'}</strong>
  {#if chrome?.menus}
    <nav aria-label={menu('application')}>
      {#each groups as group (group)}
        <button
          disabled={!workspace.canAct}
          aria-haspopup="dialog"
          onclick={() => ongroup?.(group)}>{menu(group)}</button
        >
      {/each}
    </nav>
  {/if}
  {#if recoveryAvailable}<button
      disabled={!workspace.canAct}
      onclick={onrecovery}>{interfaceText().t('recovery:action')}</button
    >{/if}
  {#if doc.loaded}<button disabled={!workspace.canAct} onclick={onissues}
      >{issueCount === null
        ? t('issuesPending')
        : interfaceText().t('start:issues', { count: issueCount })}</button
    >{/if}
  {#if !nativeMenus}
    <button
      disabled={workspace.busy || !workspace.ready}
      onclick={() => void workspace.run('openProject')}
      >{t('openProject')}</button
    >
    <button
      disabled={!workspace.canAct}
      onclick={() => void workspace.run('importLegacyProject')}
      >{t('importProject')}</button
    >
    <button
      disabled={workspace.busy ||
        !workspace.ready ||
        (!projects.path && !status.loaded && !doc.loaded)}
      title={projects.path ?? t('saveProjectHint')}
      onclick={() => void workspace.run('saveProject')}
      >{t('saveProject')}</button
    >
    <button
      disabled={workspace.busy || !workspace.ready || !status.available}
      onclick={() => void workspace.run('openMedia')}>{t('openMedia')}</button
    >
    <button
      disabled={workspace.busy || !workspace.ready}
      onclick={() => void workspace.run('openSubtitles')}
      >{t('openSubtitles')}</button
    >
    <button
      disabled={workspace.busy || !doc.loaded}
      onclick={() => void workspace.run('save')}>{t('save')}</button
    >
  {/if}
  {#if comparisonFile}
    <button onclick={onchanges}>
      {doc.review?.round
        ? t('compareRound', { file: comparisonFile, round: doc.review.round })
        : t('compare', { file: comparisonFile })}
    </button>
  {/if}
  {#if chrome?.overlay}
    <button
      class="filename drag-region"
      class:save-as={doc.requiresSaveAs}
      data-window-drag
      aria-label={t('move')}
      title={t('drag', { name: doc.path ?? filename })}
      onmousedown={(event) => void chrome?.drag(event)}
      ondblclick={() => void chrome?.maximize()}>{filename}</button
    >
  {:else}
    <span
      class="filename"
      class:save-as={doc.requiresSaveAs}
      title={doc.path ?? filename}>{filename}</span
    >
  {/if}
  {#if chrome?.custom}
    <div class="captions" aria-label={t('controls')}>
      <button aria-label={t('minimize')} onclick={() => void chrome?.minimize()}
        >—</button
      >
      <button aria-label={t('maximize')} onclick={() => void chrome?.maximize()}
        >□</button
      >
      <button
        aria-label={t('close')}
        disabled={!workspace.canAct}
        onclick={() => void workspace.run('quit')}>×</button
      >
    </div>
  {/if}
  {#if !nativeMenus}
    <button
      class="quiet"
      onclick={() => void workspace.run('diagnostics')}
      aria-pressed={diagnostics}>{t('diagnostics')}</button
    >
    <button
      disabled={!workspace.canAct}
      onclick={() => void workspace.run('settings')}
      >{interfaceText().t('actions:settings')}</button
    >
    <button
      disabled={workspace.busy ||
        workspace.confirming ||
        !workspace.ready ||
        !status.loaded ||
        !doc.cues.length}
      onclick={() => void workspace.run('resync')}>{t('resync')}</button
    >
    <button
      disabled={!status.loaded ||
        workspace.busy ||
        workspace.confirming ||
        sceneState.pending}
      onclick={() =>
        void workspace.run(
          sceneState.running ? 'cancelSceneScan' : 'scanScenes',
        )}>{t(sceneState.running ? 'cancelScan' : 'scan')}</button
    >
    <label
      ><input type="checkbox" bind:checked={showScenes} />
      {t('showScenes')}</label
    >
  {/if}
</header>

<style>
  .toolbar {
    min-width: 0;
    flex-wrap: wrap;
    overflow-wrap: anywhere;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 12px;
    background: var(--surface-panel);
    z-index: 2;
    border-bottom: 1px solid var(--line);
  }
  .toolbar button:not(.filename) {
    white-space: normal;
    max-width: 100%;
  }
  .mac-overlay {
    padding-left: 88px;
  }
  nav,
  .captions {
    display: flex;
    gap: 2px;
    flex-shrink: 0;
  }
  nav {
    flex-wrap: wrap;
    max-width: 100%;
  }
  nav button {
    background: transparent;
    border-color: transparent;
    padding: 4px 5px;
  }
  .captions button {
    width: 32px;
    padding: 4px;
  }
  .drag-region {
    min-width: 40px;
    text-align: left;
    background: transparent;
    border-color: transparent;
    cursor: move;
    color: var(--text-muted);
  }
  .toolbar strong {
    margin-right: 8px;
  }
  .quiet {
    background: transparent;
  }
  @media (max-width: 799px), (max-height: 609px) {
    .toolbar {
      min-height: 48px;
      padding: 8px;
    }
    .mac-overlay {
      padding-left: 88px;
    }
    .toolbar strong {
      flex-basis: 100%;
    }
  }
  .filename {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1 1 9rem;
    min-width: 0;
    color: var(--text-muted);
  }
  @media (max-width: 799px), (max-height: 609px) {
    .filename {
      flex-basis: 100%;
    }
    .filename:has(+ .captions) {
      flex-basis: 9rem;
    }
    .captions {
      margin-left: auto;
    }
  }
  .filename.save-as {
    flex-basis: auto;
    max-width: 100%;
  }
</style>
