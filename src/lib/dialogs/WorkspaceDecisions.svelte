<script lang="ts">
  import type { UnsavedScope } from '../document/unsaved-changes';
  import type { DocumentSession } from '../document/document-session.svelte';
  import type { WorkspaceDecision } from './workspace-decision.svelte';
  import type { ProjectReferenceIssue } from '../client';
  let {
    mediaLoaded,
    subtitles,
    subtitleDecision,
    projectExitDecision,
    projectReferenceDecision,
    confirmation = $bindable(),
  }: {
    mediaLoaded: boolean;
    subtitles: DocumentSession;
    subtitleDecision: WorkspaceDecision<
      'save' | 'discard' | 'cancel',
      UnsavedScope
    >;
    projectExitDecision: WorkspaceDecision<ProjectExitChoice, string>;
    projectReferenceDecision: WorkspaceDecision<
      'cancel' | 'choose' | 'reload' | 'skip',
      ProjectReferenceIssue
    >;
    confirmation: HTMLDialogElement | undefined;
  } = $props();
  import ProjectSaveFailureDialog, {
    type ProjectExitChoice,
  } from '../project/ProjectSaveFailureDialog.svelte';
  import ProjectReferenceDialog from '../project/ProjectReferenceDialog.svelte';
  const projectDirty = $derived(
    subtitleDecision.payload?.markers ||
      subtitleDecision.payload?.review ||
      subtitles.snapshot.projectRulesDirty ||
      subtitles.snapshot.translation?.dirty ||
      subtitles.snapshot.review?.dirty,
  );
  const doc = $derived(subtitles.snapshot);
</script>

<dialog
  bind:this={confirmation}
  oncancel={(e) => {
    e.preventDefault();
    subtitleDecision.answer('cancel');
  }}
  aria-label={projectDirty
    ? 'Unsaved project changes'
    : 'Unsaved subtitle changes'}
>
  <h2>
    {projectDirty ? 'Save project changes?' : 'Save subtitle changes?'}
  </h2>
  {#if !subtitleDecision.payload?.mediaOnly && (doc.dirty || subtitles.dirty)}
    <p>Discard will lose unsaved subtitle or cue-draft changes.</p>
  {/if}
  {#if subtitleDecision.payload?.markers}
    <p>Discard will lose your added and removed scene changes.</p>
  {/if}
  {#if doc.projectRulesDirty}
    <p>Discard will lose the edited project rules.</p>
  {/if}
  {#if !subtitleDecision.payload?.mediaOnly && doc.translation?.dirty}
    <p>
      Discard will lose unsaved changes to the translation reference and offset.
    </p>
  {/if}
  {#if !subtitleDecision.payload?.mediaOnly && (doc.review?.dirty || subtitleDecision.payload?.review)}
    <p>
      Continuing removes the current review original and comparison options{doc
        .review?.hasDiscussion
        ? ', including its discussion and export history'
        : ''}.
    </p>
  {/if}
  {#if subtitleDecision.payload?.markers && !mediaLoaded}
    <p>
      Playback failed. Scene changes cannot be saved while the media is
      unavailable.
    </p>
  {/if}
  <div class="dialog-actions">
    <button onclick={() => subtitleDecision.answer('cancel')}>Cancel</button
    ><button onclick={() => subtitleDecision.answer('discard')}
      >Discard changes</button
    ><button
      disabled={subtitleDecision.payload?.markers && !mediaLoaded}
      onclick={() => subtitleDecision.answer('save')}
      >{projectDirty ? 'Save project' : 'Save changes'}</button
    >
  </div>
</dialog>
{#if projectExitDecision.payload !== null}
  <ProjectSaveFailureDialog
    error={projectExitDecision.payload}
    onchoose={(choice) => void projectExitDecision.answer(choice)}
  />
{/if}
{#if projectReferenceDecision.payload !== null}
  <ProjectReferenceDialog
    issue={projectReferenceDecision.payload}
    onchoose={(choice) => void projectReferenceDecision.answer(choice)}
  />
{/if}

<style>
  dialog {
    color: var(--text);
    background: var(--surface-raised);
    border: 1px solid var(--accent);
    border-radius: 8px;
    max-width: 440px;
    padding: 24px;
  }

  dialog::backdrop {
    background: var(--scrim);
  }

  .dialog-actions {
    display: flex;
    gap: 8px;
    justify-content: flex-end;
  }

  h2 {
    margin-top: 0;
    font-size: 18px;
  }
</style>
