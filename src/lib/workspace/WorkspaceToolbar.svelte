<script lang="ts">
  import { MediaQuery } from 'svelte/reactivity';
  import { countLabel } from '../ui/count-label';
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
    markersDirty = false,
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
    projects: Pick<ProjectWorkflow, 'path' | 'referenceChanged'>;
    nativeMenus: boolean;
    diagnostics: boolean;
    showScenes: boolean;
    onrecovery?: () => void;
    recoveryAvailable?: boolean;
    issueCount?: number | null;
    onissues?: () => void;
    onchanges?: () => void;
    markersDirty?: boolean;
    sceneState: { pending: boolean; running: boolean };
  } = $props();
  const compactSave = new MediaQuery('(max-width: 1060px)');
  const doc = $derived(subtitles.snapshot);
  const status = $derived(media.status);
  const draftDirty = $derived(subtitles.dirty);
  const subtitleState = $derived(
    !doc.loaded
      ? ''
      : doc.requiresSaveAs
        ? 'Save As required'
        : draftDirty || doc.dirty
          ? 'Unsaved'
          : 'Saved',
  );
  const changes = $derived(
    [
      doc.projectRulesDirty && 'rules',
      doc.review?.dirty && 'review',
      (doc.translation?.dirty || projects.referenceChanged) && 'reference',
      markersDirty && 'scenes',
    ]
      .filter(Boolean)
      .join(', '),
  );
  const projectState = $derived(
    changes ? 'Unsaved ' + changes : projects.path ? 'Saved' : 'No project',
  );
  const writesSubtitles = $derived(
    doc.loaded && (draftDirty || doc.dirty || doc.requiresSaveAs),
  );
  const projectAction = $derived(
    !projects.path
      ? 'Create project…'
      : writesSubtitles
        ? 'Save both'
        : 'Save project',
  );
  const projectTitle = $derived(
    !projects.path
      ? 'Create a .vsfproject to keep file references, completed scans and manual scene changes'
      : writesSubtitles
        ? `Save ${doc.requiresSaveAs ? 'subtitles to a new destination' : doc.path} and ${projects.path}`
        : `Save only ${projects.path}`,
  );
</script>

<header
  class="toolbar"
  class:mac-overlay={chrome?.overlay && chrome.platform === 'macos'}
>
  <strong>{chrome?.menus ? 'VSF' : 'VisualSubForge'}</strong>
  {#if chrome?.menus}
    <nav aria-label="Application menus">
      {#each groups as group (group)}
        <button
          disabled={!workspace.canAct}
          aria-haspopup="dialog"
          onclick={() => ongroup?.(group)}>{group}</button
        >
      {/each}
    </nav>
  {/if}
  {#if recoveryAvailable}<button
      disabled={!workspace.canAct}
      onclick={onrecovery}>Recovery</button
    >{/if}
  {#if doc.loaded}<button disabled={!workspace.canAct} onclick={onissues}
      >{countLabel(issueCount ?? '—', 'issue')}</button
    >{/if}
  {#if !nativeMenus}
    <button
      disabled={workspace.busy || !workspace.ready}
      onclick={() => void workspace.run('openProject')}>Open Project</button
    >
    <button
      disabled={!workspace.canAct}
      onclick={() => void workspace.run('importLegacyProject')}
      >Import VisualSubSync Project</button
    >
    <button
      disabled={workspace.busy || !workspace.ready || !status.available}
      onclick={() => void workspace.run('openMedia')}>Open Media</button
    >
    <button
      disabled={workspace.busy || !workspace.ready}
      onclick={() => void workspace.run('openSubtitles')}>Open Subtitles</button
    >
  {/if}
  {#if doc.review?.path}<button class="comparison" onclick={onchanges}
      >compared with {doc.review.path
        .split(/[\\/]/)
        .pop()}{#if doc.review.round}
        · round {doc.review.round}{/if}</button
    >{/if}
  {#snippet filename()}
    <span class="document-line">
      <span class="name"
        >{doc.path?.split(/[\\/]/).pop() ??
          doc.extractedFrom?.suggested_name ??
          (doc.loaded ? 'Untitled subtitles' : 'No subtitles')}</span
      >
      {#if subtitleState}<span
          class:dirty={doc.dirty || draftDirty || doc.requiresSaveAs}
        >
          · {subtitleState}</span
        >{/if}
    </span>
    {#if doc.loaded || status.loaded || projects.path}
      <span
        class="project-state"
        class:dirty={!!changes}
        title={`${projects.path ?? 'Project'} · ${projectState}`}
      >
        {projects.path || changes ? 'Project · ' : ''}{projectState}
      </span>
    {/if}
  {/snippet}
  {#if chrome?.overlay}
    <button
      class="filename drag-region"
      data-window-drag
      aria-label="Move window"
      title={`${doc.path ?? 'VisualSubForge'} · Drag to move; double-click to maximize or restore`}
      onmousedown={(event) => void chrome?.drag(event)}
      ondblclick={() => void chrome?.maximize()}>{@render filename()}</button
    >
  {:else}
    <span class="filename" title={doc.path ?? ''}>{@render filename()}</span>
  {/if}
  {#if doc.loaded || status.loaded || projects.path}
    <div class="save-actions">
      {#if !compactSave.current}
        <button
          disabled={!workspace.canAct || !doc.loaded}
          onclick={() => void workspace.run('save')}>Save subtitles</button
        >
        <button
          class="project-action"
          disabled={!workspace.canAct}
          title={projectTitle}
          onclick={() => void workspace.run('saveProject')}
          >{projectAction}</button
        >
      {/if}
      <select
        aria-label={compactSave.current ? 'Save' : 'Save as'}
        disabled={!workspace.canAct}
        onchange={(event) => {
          const select = event.currentTarget;
          const action = select.value;
          select.selectedIndex = 0;
          if (
            action === 'save' ||
            action === 'saveProject' ||
            action === 'saveAs' ||
            action === 'saveProjectAs'
          )
            void workspace.run(action);
        }}
      >
        <option value="" disabled selected
          >{compactSave.current ? 'Save…' : 'Save as'}</option
        >
        {#if compactSave.current}
          <option value="save" disabled={!doc.loaded}>Save subtitles</option>
          <option value="saveProject">{projectAction}</option>
        {/if}
        <option value="saveAs" disabled={!doc.loaded}>Save Subtitles As…</option
        >
        <option value="saveProjectAs" disabled={!projects.path}
          >Save Project As…</option
        >
      </select>
    </div>
  {/if}
  {#if chrome?.custom}
    <div class="captions" aria-label="Window controls">
      <button
        aria-label="Minimize window"
        onclick={() => void chrome?.minimize()}>—</button
      >
      <button
        aria-label="Maximize or restore window"
        onclick={() => void chrome?.maximize()}>□</button
      >
      <button
        aria-label="Close window"
        disabled={!workspace.canAct}
        onclick={() => void workspace.run('quit')}>×</button
      >
    </div>
  {/if}
  {#if !nativeMenus}
    <button
      class="quiet"
      onclick={() => void workspace.run('diagnostics')}
      aria-pressed={diagnostics}>Diagnostics</button
    >
    <button
      disabled={!workspace.canAct}
      onclick={() => void workspace.run('settings')}>Settings…</button
    >
    <button
      disabled={workspace.busy ||
        workspace.confirming ||
        !workspace.ready ||
        !status.loaded ||
        !doc.cues.length}
      onclick={() => void workspace.run('resync')}
      >Resynchronize subtitles…</button
    >
    <button
      disabled={!status.loaded ||
        workspace.busy ||
        workspace.confirming ||
        sceneState.pending}
      onclick={() =>
        void workspace.run(
          sceneState.running ? 'cancelSceneScan' : 'scanScenes',
        )}
      >{sceneState.running ? 'Cancel scene scan' : 'Scan scene changes'}</button
    >
    <label
      ><input type="checkbox" bind:checked={showScenes} /> Show scene changes</label
    >
  {/if}
</header>

<style>
  .toolbar {
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 0 12px;
    background: var(--surface-panel);
    z-index: 2;
    border-bottom: 1px solid var(--line);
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
      flex-wrap: wrap;
      min-height: 48px;
      padding: 8px;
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
      flex-basis: 100%;
    }
  }
  .save-actions {
    display: flex;
    align-items: center;
    gap: 4px;
    flex-shrink: 0;
  }
  .project-action {
    width: 126px;
  }
  .save-actions select {
    width: 88px;
  }
  .document-line {
    display: flex;
  }
  .comparison,
  .name,
  .project-state {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .name {
    color: var(--text);
    min-width: 0;
  }
  .document-line > span + span {
    margin-left: 3px;
    flex-shrink: 0;
  }
  .comparison {
    max-width: 15vw;
  }
  .dirty {
    color: var(--warn);
  }
  .filename {
    font-size: 12px;
    line-height: 16px;
    padding-block: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    flex: 1;
    min-width: 0;
    color: var(--text-muted);
  }
  @media (max-width: 799px), (max-height: 609px) {
    .filename {
      flex-basis: 100%;
    }
  }
  @media (min-width: 800px) and (max-width: 1180px) {
    .toolbar {
      gap: 4px;
      padding-inline: 6px;
    }
    .mac-overlay {
      padding-left: 88px;
    }
    nav button {
      padding-inline: 3px;
    }
    .save-actions button {
      padding-inline: 5px;
      font-size: 12px;
    }
    .project-action {
      width: 108px;
    }
    .comparison {
      max-width: 8vw;
    }
  }
</style>
