<script lang="ts">
  import { hasProjectExtension } from '../start/file-kinds';
  import { onMount, untrack } from 'svelte';
  import { chooseFile, type SaveProjectRequest } from '../client';
  import type { CreateChoice, CreateProjectPrompt } from './create-project';
  let {
    prompt,
    onclose,
  }: { prompt: CreateProjectPrompt; onclose: (choice: CreateChoice) => void } =
    $props();
  const initial = untrack(() => prompt);
  let projectName = $state(initial.projectName);
  let folder = $state(initial.folder);
  let companion = $state(initial.companionName);
  let customCompanion = $state(false);
  let saved = $state<string | null>(null);
  let error = $state('');
  let busy = $state(false);
  let dialog: HTMLDialogElement;
  let nameField: HTMLInputElement;
  onMount(() => {
    dialog.showModal();
    nameField.focus();
    nameField.select();
  });
  async function chooseFolder() {
    busy = true;
    try {
      folder = (await chooseFile('projectFolder', folder || null)) ?? folder;
    } catch (failure) {
      error = String(failure);
    } finally {
      busy = false;
    }
  }
  let omitMarkersFor = $state<SaveProjectRequest['omitMarkersFor']>();
  async function submit(event: SubmitEvent) {
    event.preventDefault();
    if (busy) return;
    busy = true;
    error = '';
    try {
      const result = await prompt.submit(
        {
          projectName: hasProjectExtension(projectName)
            ? projectName
            : projectName + '.vsfproject',
          folder,
          companionName: saved ? null : companion,
        },
        omitMarkersFor,
      );
      if (result.kind === 'markerMediaChanged') {
        omitMarkersFor = result.identity;
        error =
          'Video content changed. Creating this project without its scene changes leaves those corrections unsaved in this workspace.';
        return;
      }
      if (result.kind === 'created') {
        onclose('created');
        return;
      }
      if (result.kind === 'subtitleSavedProjectFailed')
        saved = result.subtitlePath;
      error = result.error;
    } catch (failure) {
      error = String(failure);
    } finally {
      busy = false;
    }
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="create-project-title"
  oncancel={(event) => {
    event.preventDefault();
    if (!busy) onclose('cancel');
  }}
>
  <h2 id="create-project-title">Create Project</h2>
  <p class="intro">
    Reopen your .vsfproject to pick up where you left off, including scene
    changes and posted review comments.
    {#if companion !== null || prompt.reference}Save will update the project and
      any edited subtitles together.{/if}
  </p>
  <form onsubmit={submit}>
    <fieldset disabled={busy}>
      <label
        >Project name
        <span class="filename">
          <input
            aria-label="Project name"
            name="projectName"
            bind:this={nameField}
            bind:value={projectName}
            required
            oninput={(event) => {
              if (companion !== null && !customCompanion)
                companion =
                  event.currentTarget.value.replace(/\.vsfproject$/i, '') +
                  prompt.suffix;
            }}
          />
          {#if !hasProjectExtension(projectName)}<span>.vsfproject</span>{/if}
        </span>
      </label>
      <div class="destination">
        <label for="project-folder">Destination folder</label>
        <div class="folder">
          <input
            id="project-folder"
            name="folder"
            bind:value={folder}
            required
          />
          <button type="button" onclick={chooseFolder}>Choose…</button>
        </div>
      </div>
      {#if saved}<p role="status">Subtitle saved to {saved}</p>
      {:else if companion !== null}<label
          >Subtitle filename<input
            name="companionName"
            bind:value={companion}
            oninput={() => (customCompanion = true)}
            required
          /></label
        >
      {:else if prompt.reference}<p class="reference">
          {prompt.writesSubtitles
            ? 'Updates the subtitles at'
            : 'Uses the existing subtitles at'}
          <strong>{prompt.reference}</strong>
        </p>{/if}
      {#if error}<p role="alert">{error}</p>{/if}
      <div class="actions">
        {#if prompt.allowStandalone && !saved && !omitMarkersFor}
          <button
            type="button"
            class="standalone"
            data-variant="quiet"
            title="Skip the project for this file. Save will keep updating the subtitles until you close them."
            onclick={() => onclose('standalone')}
            >Save subtitles only{companion !== null ? '…' : ''}</button
          >
        {/if}
        <button type="button" onclick={() => onclose('cancel')}
          >{saved ? 'Close' : 'Cancel'}</button
        >
        <button type="submit" data-variant="primary"
          >{omitMarkersFor
            ? 'Create without scene changes'
            : saved
              ? 'Retry project'
              : 'Create Project'}</button
        >
      </div>
    </fieldset>
  </form>
</dialog>

<style>
  dialog {
    width: min(496px, calc(100vw - 32px));
    max-height: calc(100dvh - 32px);
    overflow: auto;
    padding: 20px;
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    color: var(--text);
    background: var(--surface-panel);
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  h2 {
    margin: 0 0 6px;
  }
  .intro {
    margin-bottom: 20px;
    color: var(--text-muted);
    line-height: 1.5;
  }
  .filename {
    display: flex;
    align-items: center;
    gap: 6px;
    color: var(--text-muted);
  }
  .filename input {
    flex: 1;
    color: var(--text);
  }
  input,
  label,
  .destination,
  .filename {
    min-width: 0;
  }
  input {
    padding: 8px;
  }
  .reference {
    padding: 10px 12px;
    border-radius: var(--radius-sm);
    background: var(--surface-raised);
    color: var(--text-muted);
  }
  .reference strong {
    display: block;
    margin-top: 4px;
    font-weight: 500;
    color: var(--text);
  }
  .standalone {
    margin-right: auto;
  }
  fieldset {
    display: grid;
    gap: 14px;
    min-width: 0;
    padding: 0;
    margin: 0;
    border: 0;
  }
  label,
  .destination {
    display: grid;
    gap: 4px;
  }
  .folder,
  .actions {
    display: flex;
    gap: 8px;
  }
  .folder input {
    flex: 1;
    min-width: 0;
  }
  .actions {
    justify-content: flex-end;
    flex-wrap: wrap;
    padding-top: 14px;
    border-top: 1px solid var(--line);
  }
  p {
    margin: 0;
    overflow-wrap: anywhere;
  }
  [role='alert'] {
    color: var(--err);
  }
</style>
