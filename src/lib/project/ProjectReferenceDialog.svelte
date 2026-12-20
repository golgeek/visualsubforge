<script lang="ts">
  import './reference-dialog.css';
  import { interfaceText } from '../i18n/interface.svelte';
  import { onMount } from 'svelte';
  import type { ProjectReferenceIssue } from '../client';
  const t = $derived(interfaceText().getFixedT(null, 'project'));
  let {
    issue,
    onchoose,
  }: {
    issue: ProjectReferenceIssue;
    onchoose: (choice: 'cancel' | 'choose' | 'reload' | 'skip') => void;
  } = $props();
  let dialog: HTMLDialogElement;
  let cancel: HTMLButtonElement;
  onMount(() => {
    dialog.showModal();
    cancel.focus();
  });
</script>

<dialog
  class="project-reference"
  bind:this={dialog}
  aria-labelledby="project-reference-title"
  aria-describedby="project-reference-error"
  oncancel={(event) => {
    event.preventDefault();
    onchoose('cancel');
  }}
>
  <section>
    <h2 id="project-reference-title">
      {issue.media
        ? t('resolveMedia')
        : issue.reviewOriginal
          ? t('reviewIssue')
          : issue.canReload
            ? t('changed')
            : t('missing')}
    </h2>
    <p id="project-reference-error" class="error" title={issue.detail}>
      {issue.message}
    </p>
    <p>{issue.path}</p>
    {#if issue.media}<p>
        {t('rescan')}
      </p>{/if}
    <p>{t('stillOpen')}</p>
  </section>
  <div class="actions">
    <button bind:this={cancel} onclick={() => onchoose('cancel')}
      >{t('cancelOpen')}</button
    >
    <button onclick={() => onchoose('choose')}
      >{issue.media ? t('chooseMedia') : t('chooseReference')}</button
    >
    {#if issue.media}<button onclick={() => onchoose('skip')}
        >{t('withoutMedia')}</button
      >{/if}
    {#if issue.canReload}<button onclick={() => onchoose('reload')}
        >{issue.media
          ? t('useMedia')
          : issue.reviewOriginal
            ? t('endReview')
            : t('reload')}</button
      >{/if}
  </div>
</dialog>

<style>
  .error {
    color: var(--err);
  }
  .actions {
    justify-content: flex-end;
  }
  /* A long path must not bury the warning above the choices. */
  @media (max-height: 360px) {
    h2,
    .error {
      line-height: 1.15;
      margin-bottom: 0.35em;
    }
    .project-reference .actions {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 5px;
    }
    .actions button {
      padding: 4px;
      line-height: 1.2;
    }
    .actions button:last-child:nth-child(odd) {
      grid-column: 1/-1;
    }
  }
</style>
