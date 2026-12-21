<script module lang="ts">
  export type ProjectSaveFailure = {
    error: string;
    savedSubtitles?: string;
    project?: string;
  };
  export type ProjectExitChoice = 'retry' | 'saveAs' | 'cancel' | 'quit';
</script>

<script lang="ts">
  import './reference-dialog.css';
  import { interfaceText } from '../i18n/interface.svelte';
  import { onMount } from 'svelte';
  const t = $derived(interfaceText().getFixedT(null, 'project'));
  let {
    failure,
    onchoose,
  }: {
    failure: ProjectSaveFailure;
    onchoose: (choice: ProjectExitChoice) => void;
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
  aria-labelledby="project-save-failure-title"
  oncancel={(event) => {
    event.preventDefault();
    onchoose('cancel');
  }}
>
  <section>
    <h2 id="project-save-failure-title">{t('failure')}</h2>
    {#if failure.savedSubtitles}
      <p>
        {t('partial', {
          path: failure.savedSubtitles,
          project: failure.project ?? '',
        })}
      </p>
    {/if}
    <p class="error">{failure.error}</p>
    {#if !failure.savedSubtitles}
      <p>
        {t('quitFailure')}
      </p>
    {/if}
  </section>
  <div class="actions">
    <button bind:this={cancel} onclick={() => onchoose('cancel')}
      >{failure.savedSubtitles ? t('dismiss') : t('cancelQuit')}</button
    >
    <button onclick={() => onchoose('retry')}
      >{failure.savedSubtitles ? t('retryProject') : t('retry')}</button
    >
    {#if !failure.savedSubtitles}
      <button onclick={() => onchoose('saveAs')}
        >{interfaceText().t('actions:saveProjectAs')}</button
      >
      <button onclick={() => onchoose('quit')}>{t('quitWithoutSaving')}</button>
    {/if}
  </div>
</dialog>

<style>
  /* The WebKit overlay scrollbar can cover the last letters of a long path. */
  section {
    padding-inline-end: 8px;
  }
  .error {
    color: var(--err);
  }
  .actions {
    justify-content: flex-end;
  }
</style>
