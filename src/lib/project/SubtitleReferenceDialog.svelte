<script lang="ts">
  import './reference-dialog.css';
  import { interfaceText } from '../i18n/interface.svelte';
  import { onMount } from 'svelte';
  import type {
    ReferenceChoice,
    ReferencePrompt,
  } from './project-workflow.svelte';
  const t = $derived(interfaceText().getFixedT(null, 'project'));
  let {
    prompt,
    onchoose,
  }: { prompt: ReferencePrompt; onchoose: (choice: ReferenceChoice) => void } =
    $props();
  let dialog: HTMLDialogElement;
  let cancel: HTMLButtonElement;
  const saving = $derived(prompt.action === 'save' || prompt.action === 'quit');
  const question = $derived.by(() => {
    switch (prompt.action) {
      case 'open':
        return t('open', { path: prompt.to ?? '' });
      case 'close':
        return t('close');
      case 'recover':
        return t('recover');
      case 'extract':
        return t('extract');
      case 'review':
        return t('review', { path: prompt.to ?? '' });
      case 'compare':
        return t('compare', { path: prompt.to ?? '' });
      default:
        return prompt.to ? t('update', { path: prompt.to }) : t('remove');
    }
  });
  onMount(() => {
    dialog.showModal();
    cancel.focus();
  });
</script>

<dialog
  class="project-reference"
  bind:this={dialog}
  aria-label={prompt.omitMarkers ? t('videoChanged') : t('subtitles')}
  oncancel={(e) => {
    e.preventDefault();
    onchoose('cancel');
  }}
>
  <section>
    {#if prompt.savedSubtitles}
      <p>{t('saved', { path: prompt.savedSubtitles })}</p>
    {/if}
    {#if prompt.writesSubtitles !== undefined}
      <h2>
        {prompt.writesSubtitles ? t('saveBothTitle') : t('saveCopyTitle')}
      </h2>
      <p><strong>{t('project')}</strong><br />{prompt.project}</p>
      <p>
        <strong
          >{prompt.writesSubtitles ? t('alsoSaves') : t('usesExisting')}</strong
        ><br />{prompt.to}
      </p>
      {#if prompt.sharesSubtitle}
        <p>
          {t('shared')}
        </p>
      {:else if prompt.from && prompt.from !== prompt.to}
        <p>
          {t(prompt.copy ? 'replaceCopy' : 'replaceProject', {
            path: prompt.from,
          })}
        </p>
      {/if}
    {:else if prompt.omitMarkers}
      <h2>{t('videoChanged')}</h2>
      <p>
        {t('omitMarkers', { project: prompt.project })}
      </p>
      {#if prompt.action === 'quit'}
        <p>{t('leaveSaved')}</p>
      {/if}
    {:else}
      <h2>
        {saving ? t('updateTitle') : t('changeTitle')}
      </h2>
      <p>
        {prompt.from
          ? t('uses', { project: prompt.project, path: prompt.from })
          : t('noReference', { project: prompt.project })}
        {question}
      </p>
      {#if prompt.differentMedia}<p>
          {t('detachMedia', { path: prompt.differentMedia })}
        </p>
      {:else if !prompt.canKeep}<p>
          {t('detachOnly')}
        </p>
      {:else if !saving}<p>
          {t('confirmLater')}
        </p>{/if}
    {/if}
  </section>
  <div class="actions">
    <button bind:this={cancel} onclick={() => onchoose('cancel')}
      >{interfaceText().t('workspace:cancel')}</button
    >
    {#if prompt.canKeep}<button onclick={() => onchoose('keep')}
        >{prompt.writesSubtitles !== undefined
          ? prompt.writesSubtitles
            ? t('saveBoth')
            : t('saveCopy')
          : prompt.omitMarkers
            ? t('saveWithoutScenes')
            : saving
              ? t('updateProject')
              : t('useInProject')}</button
      >{/if}
    {#if !saving}<button onclick={() => onchoose('detach')}
        >{prompt.action === 'close'
          ? t('closeWithout')
          : t('openWithout')}</button
      >
    {:else if prompt.action === 'quit'}<button onclick={() => onchoose('quit')}
        >{t('quitWithoutUpdate')}</button
      >{/if}
  </div>
</dialog>
