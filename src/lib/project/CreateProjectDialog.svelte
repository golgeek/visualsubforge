<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { errorMessage } from '../ui/error-message';
  import { hasProjectExtension } from '../start/file-kinds';
  import { onMount, untrack } from 'svelte';
  import { chooseFile, type SaveProjectRequest } from '../client';
  import type { CreateChoice, CreateProjectPrompt } from './create-project';
  let {
    prompt,
    onclose,
  }: { prompt: CreateProjectPrompt; onclose: (choice: CreateChoice) => void } =
    $props();
  const t = $derived(interfaceText().getFixedT(null, 'project'));
  const submitKeys = ['create', 'retryProject', 'createWithoutScenes'] as const;
  let feedback = $state<HTMLParagraphElement>();
  $effect(() => {
    if (error) feedback?.scrollIntoView({ block: 'nearest' });
  });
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
      error = errorMessage(failure);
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
        error = t('changedOnCreate');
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
      error = errorMessage(failure);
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
  <h2 id="create-project-title">{t('create')}</h2>
  <form onsubmit={submit}>
    <div class="fields">
      <p class="intro">
        {t('intro')}
        {#if companion !== null || prompt.reference}{t('together')}{/if}
      </p>
      <fieldset disabled={busy}>
        <label
          >{t('name')}
          <span class="filename">
            <input
              aria-label={t('name')}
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
          <label for="project-folder">{t('folder')}</label>
          <div class="folder">
            <input
              id="project-folder"
              name="folder"
              bind:value={folder}
              required
            />
            <button type="button" onclick={chooseFolder}>{t('choose')}</button>
          </div>
        </div>
        {#if saved}<p role="status">{t('companionSaved', { path: saved })}</p>
        {:else if companion !== null}<label
            >{t('companion')}<input
              name="companionName"
              bind:value={companion}
              oninput={() => (customCompanion = true)}
              required
            /></label
          >
        {:else if prompt.reference}<p class="reference">
            {prompt.writesSubtitles ? t('updates') : t('existing')}
            <strong>{prompt.reference}</strong>
          </p>{/if}
      </fieldset>
      {#if error}<p bind:this={feedback} role="alert">{error}</p>{/if}
    </div>
    <fieldset
      class="actions"
      class:pair={!prompt.allowStandalone}
      disabled={busy}
    >
      {#if prompt.allowStandalone}
        <button
          type="button"
          class="standalone"
          class:unavailable={saved || omitMarkersFor}
          disabled={!!saved || !!omitMarkersFor}
          data-variant="quiet"
          title={t('onlyHelp')}
          onclick={() => onclose('standalone')}
          >{t(companion !== null ? 'onlyAs' : 'only')}</button
        >
      {/if}
      <button class="cancel" type="button" onclick={() => onclose('cancel')}
        >{saved ? t('dismiss') : interfaceText().t('workspace:cancel')}</button
      >
      <button type="submit" data-variant="primary">
        <span
          >{t(
            omitMarkersFor
              ? 'createWithoutScenes'
              : saved
                ? 'retryProject'
                : 'create',
          )}</span
        >
        {#each submitKeys as key (key)}
          <span class="measure" aria-hidden="true" data-label={t(key)}></span>
        {/each}
      </button>
    </fieldset>
  </form>
</dialog>

<style>
  dialog {
    width: min(496px, calc(100vw - 32px));
    height: min(36em, calc(100dvh - 24px));
    container-type: inline-size;
    overflow: auto;
    padding: clamp(10px, 4dvh, 20px);
    border: 1px solid var(--line-strong);
    border-radius: 8px;
    color: var(--text);
    background: var(--surface-panel);
  }
  /* Status and validation messages scroll independently of the decision buttons. */
  dialog[open],
  form {
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  form {
    flex: 1;
  }
  .fields {
    flex: 1;
    overflow: auto;
    min-height: 3em;
    padding: 4px;
    padding-inline-end: 8px;
  }
  button {
    max-width: 100%;
    min-width: 0;
    white-space: normal;
    overflow-wrap: anywhere;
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
  .folder {
    display: flex;
    gap: 8px;
  }
  .folder input {
    flex: 1;
    min-width: 0;
  }
  .actions {
    flex: none;
    grid-template-columns: minmax(0, 1fr) minmax(0, 0.65fr) minmax(0, 1fr);
    gap: 6px;
    padding-top: 8px;
    margin-top: 6px;
    border-top: 1px solid var(--line);
  }
  .actions.pair {
    grid-template-columns: minmax(0, 1fr) minmax(0, 1.6fr);
  }
  .pair .cancel {
    grid-column: 1;
  }
  /* Size the shared row against every possible localized submit label. */
  button[type='submit'] {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    align-items: center;
  }
  button[type='submit'] span {
    grid-area: 1/1;
  }
  .measure::before {
    visibility: hidden;
    content: attr(data-label);
  }
  .cancel {
    grid-column: 2;
  }
  /* Removing the standalone choice must not move Cancel or Retry. */
  .unavailable {
    visibility: hidden;
  }
  .actions button {
    padding-inline: 6px;
  }
  @container (max-width: 30em) {
    .actions {
      grid-template-columns: minmax(0, 1fr) minmax(0, 1.6fr);
    }
    .standalone {
      grid-column: 1/-1;
      padding-block: 2px;
    }
    .cancel {
      grid-column: 1;
    }
  }
  /* Leave room for expanded warnings above the fixed decision row. */
  @media (max-height: 340px) {
    dialog {
      height: calc(100dvh - 12px);
      max-height: calc(100dvh - 12px);
      padding-block: 6px;
    }
    .actions {
      padding-top: 4px;
      margin-top: 2px;
    }
  }
  p {
    margin: 0;
    overflow-wrap: anywhere;
  }
  [role='alert'] {
    margin-top: 8px;
    color: var(--err);
  }
</style>
