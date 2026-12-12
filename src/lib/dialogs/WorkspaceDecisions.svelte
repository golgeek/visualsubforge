<script lang="ts">
  import type {
    UnsavedChoice,
    UnsavedScope,
  } from '../document/unsaved-changes';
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
    subtitleDecision: WorkspaceDecision<UnsavedChoice, UnsavedScope>;
    projectExitDecision: WorkspaceDecision<
      ProjectExitChoice,
      ProjectSaveFailure
    >;
    projectReferenceDecision: WorkspaceDecision<
      'cancel' | 'choose' | 'reload' | 'skip',
      ProjectReferenceIssue
    >;
    confirmation: HTMLDialogElement | undefined;
  } = $props();
  import ProjectSaveFailureDialog, {
    type ProjectExitChoice,
    type ProjectSaveFailure,
  } from '../project/ProjectSaveFailureDialog.svelte';
  import ProjectReferenceDialog from '../project/ProjectReferenceDialog.svelte';
  const unsentOnly = $derived(subtitleDecision.payload?.unsentOnly);
  const projectDirty = $derived(
    subtitleDecision.payload?.markers ||
      subtitleDecision.payload?.review ||
      subtitles.snapshot.projectRulesDirty ||
      subtitles.snapshot.translation?.dirty ||
      subtitles.snapshot.review?.dirty,
  );
  const doc = $derived(subtitles.snapshot);
  const saveSubtitlesOnly = $derived(
    subtitleDecision.payload?.markers &&
      !mediaLoaded &&
      !subtitleDecision.payload.mediaOnly &&
      doc.loaded &&
      (doc.dirty || subtitles.dirty),
  );
</script>

<dialog
  bind:this={confirmation}
  oncancel={(e) => {
    e.preventDefault();
    subtitleDecision.answer('cancel');
  }}
  aria-label={unsentOnly
    ? 'Unsent review comments'
    : projectDirty
      ? 'Unsaved project changes'
      : 'Unsaved subtitle changes'}
>
  <h2>
    {unsentOnly
      ? 'Discard unsent comments?'
      : projectDirty
        ? 'Save project changes?'
        : 'Save subtitle changes?'}
  </h2>
  {#if subtitleDecision.payload?.unsent}
    <p>
      Continuing discards {subtitleDecision.payload.unsent}
      {subtitleDecision.payload.unsent === 1
        ? 'unsent review comment'
        : 'unsent review comments'}, even if you save. Cancel to post or copy
      the text in Changes.
    </p>
  {/if}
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
    {#if saveSubtitlesOnly}
      <p>
        Save subtitles to keep your subtitle edits and leave the workspace open.
        Scene changes will still need a decision.
      </p>
    {/if}
  {/if}
  <div class="dialog-actions">
    <button onclick={() => subtitleDecision.answer('cancel')}>Cancel</button
    ><button onclick={() => subtitleDecision.answer('discard')}
      >{unsentOnly ? 'Discard comments' : 'Discard changes'}</button
    >
    {#if saveSubtitlesOnly}
      <button onclick={() => subtitleDecision.answer('saveSubtitles')}
        >Save subtitles</button
      >
    {:else if !unsentOnly}<button
        disabled={subtitleDecision.payload?.markers && !mediaLoaded}
        onclick={() => subtitleDecision.answer('save')}
        >{projectDirty ? 'Save project' : 'Save changes'}</button
      >{/if}
  </div>
</dialog>
{#if projectExitDecision.payload !== null}
  <ProjectSaveFailureDialog
    failure={projectExitDecision.payload}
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
