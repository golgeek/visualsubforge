<script lang="ts">
  import { onMount } from 'svelte';
  import type { ProjectReferenceIssue } from '../client';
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
  bind:this={dialog}
  aria-labelledby="project-reference-title"
  oncancel={(event) => {
    event.preventDefault();
    onchoose('cancel');
  }}
>
  <h2 id="project-reference-title">
    {issue.media
      ? 'Resolve project media'
      : issue.reviewOriginal
        ? 'Review original unavailable or changed'
        : issue.canReload
          ? 'Reference file changed'
          : 'Reference file unavailable'}
  </h2>
  <p>{issue.path}</p>
  <p class="error">{issue.message}</p>
  {#if issue.media}<p>
      Saved cuts require a new scan when the media identity changes.
    </p>{/if}
  <p>Your current subtitles and cue draft are still open.</p>
  <div class="actions">
    <button bind:this={cancel} onclick={() => onchoose('cancel')}
      >Cancel Open</button
    >
    <button onclick={() => onchoose('choose')}
      >{issue.media ? 'Choose Media…' : 'Choose Reference…'}</button
    >
    {#if issue.media}<button onclick={() => onchoose('skip')}
        >Open Without Media</button
      >{/if}
    {#if issue.canReload}<button onclick={() => onchoose('reload')}
        >{issue.media
          ? 'Use This Media'
          : issue.reviewOriginal
            ? 'End Review'
            : 'Reload Changed Reference'}</button
      >{/if}
  </div>
</dialog>

<style>
  dialog {
    color: var(--text);
    background: var(--surface-panel);
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    padding: 20px;
    width: min(520px, calc(100vw - 24px));
    max-height: calc(100dvh - 24px);
    overflow: auto;
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  h2 {
    margin-top: 0;
  }
  p {
    overflow-wrap: anywhere;
  }
  .error {
    color: var(--err);
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    justify-content: flex-end;
  }
</style>
