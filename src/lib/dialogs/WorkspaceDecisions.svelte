<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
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
  const t = $derived(interfaceText().getFixedT(null, 'workspace'));
  const unsentOnly = $derived(subtitleDecision.payload?.unsentOnly);
  const projectDirty = $derived(
    subtitleDecision.payload?.studio ||
      subtitleDecision.payload?.release ||
      subtitleDecision.payload?.markers ||
      subtitleDecision.payload?.review ||
      subtitles.snapshot.projectRulesDirty ||
      subtitles.snapshot.groupsDirty ||
      subtitles.snapshot.translation?.dirty ||
      subtitles.snapshot.review?.dirty,
  );
  const doc = $derived(subtitles.snapshot);
  const saveSubtitlesOnly = $derived(
    subtitleDecision.payload?.markers &&
      !subtitleDecision.payload.bindsStudioText &&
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
  aria-label={t(
    unsentOnly
      ? 'unsentLabel'
      : projectDirty
        ? 'projectLabel'
        : 'subtitleLabel',
  )}
>
  <h2>
    {t(
      unsentOnly
        ? 'unsentTitle'
        : projectDirty
          ? 'projectTitle'
          : 'subtitleTitle',
    )}
  </h2>
  <section>
    {#if subtitleDecision.payload?.unsent}
      <p>{t('unsentWarning', { count: subtitleDecision.payload.unsent })}</p>
    {/if}
    {#if !subtitleDecision.payload?.mediaOnly && (doc.dirty || subtitles.dirty)}
      <p>{t('discardSubtitleWarning')}</p>
    {/if}
    {#if subtitleDecision.payload?.markers}
      <p>{t('discardMarkersWarning')}</p>
    {/if}
    {#if subtitleDecision.payload?.release}<p>
        {t('discardRecipeWarning')}
      </p>{/if}
    {#if subtitleDecision.payload?.studio}<p>
        {interfaceText().t('project:discardStudio')}
      </p>{/if}
    {#if doc.projectRulesDirty}
      <p>{t('discardRulesWarning')}</p>
    {/if}
    {#if !subtitleDecision.payload?.mediaOnly && doc.groupsDirty}<p>
        {t('discardGroupsWarning')}
      </p>{/if}
    {#if !subtitleDecision.payload?.mediaOnly && doc.translation?.dirty}
      <p>{t('discardTranslationWarning')}</p>
    {/if}
    {#if !subtitleDecision.payload?.mediaOnly && (doc.review?.dirty || subtitleDecision.payload?.review)}
      <p>
        {t(doc.review?.hasDiscussion ? 'removeDiscussion' : 'removeReview')}
      </p>
    {/if}
    {#if subtitleDecision.payload?.markers && !mediaLoaded}
      <p>{t('sceneSaveUnavailable')}</p>
      {#if saveSubtitlesOnly}
        <p>{t('keepWorkspace')}</p>
      {/if}
    {/if}
  </section>
  <div class="dialog-actions">
    <button onclick={() => subtitleDecision.answer('cancel')}>
      {t('cancel')}
    </button>
    <button onclick={() => subtitleDecision.answer('discard')}>
      {t(unsentOnly ? 'discardComments' : 'discardChanges')}
    </button>
    {#if saveSubtitlesOnly}
      <button onclick={() => subtitleDecision.answer('saveSubtitles')}>
        {t('saveSubtitleEdits')}
      </button>
    {:else if !unsentOnly}
      <button
        disabled={subtitleDecision.payload?.markers && !mediaLoaded}
        onclick={() => subtitleDecision.answer('save')}
      >
        {t(projectDirty ? 'saveProjectEdits' : 'saveChanges')}
      </button>
    {/if}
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
    background: var(--surface-raised);
    border: 1px solid var(--accent);
    border-radius: 8px;
    width: min(500px, calc(100vw - 24px));
    max-height: calc(100dvh - 24px);
    padding: clamp(10px, 3dvh, 22px);
    overflow-wrap: anywhere;
    container-type: inline-size;
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
    gap: 12px;
  }
  h2 {
    margin: 0;
    font-size: 1.32em;
  }
  section {
    min-height: 2.5em;
    overflow: auto;
  }
  p {
    margin: 0;
  }
  p + p {
    margin-top: 0.75em;
  }
  .dialog-actions {
    display: grid;
    grid-template-columns: minmax(8em, 1fr) repeat(2, minmax(0, 2fr));
    gap: 8px;
    flex: none;
  }
  .dialog-actions:has(button:nth-child(2):last-child) {
    grid-template-columns: minmax(8em, 1fr) minmax(0, 2fr);
  }
  button {
    white-space: normal;
  }
  @container (max-width: 30em) {
    .dialog-actions:has(button:nth-child(3)) {
      grid-template-columns: minmax(8em, 1fr) minmax(0, 2fr);
    }
    button:nth-child(3) {
      grid-column: 1/-1;
    }
  }
</style>
