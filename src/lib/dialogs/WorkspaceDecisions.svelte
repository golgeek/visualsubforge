<script lang="ts">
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
      'review' | 'markers'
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
    subtitleDecision.payload === 'markers' ||
      subtitleDecision.payload === 'review' ||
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
  <p>
    {subtitleDecision.payload === 'review'
      ? doc.review?.hasDiscussion
        ? 'Continuing removes the current review, including its discussion and export history. Save a project to keep it.'
        : 'Continuing removes the current review. Save a project to keep its original and comparison options.'
      : subtitleDecision.payload === 'markers'
        ? 'Save your added and removed scene changes in a project.'
        : doc.projectRulesDirty
          ? 'Save the edited rules with this project.'
          : doc.review?.dirty
            ? 'Save the review original and comparison options in a project.'
            : projectDirty
              ? 'Save your subtitle changes and the translation reference and offset in a project.'
              : 'Your current document or cue draft has changes.'}
  </p>
  {#if subtitleDecision.payload === 'markers' && !mediaLoaded}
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
      disabled={subtitleDecision.payload === 'markers' && !mediaLoaded}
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
