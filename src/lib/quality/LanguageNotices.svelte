<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { onDestroy } from 'svelte';
  import { getLanguageNotices, type LanguageNotices } from '../client';
  const t = $derived(interfaceText().getFixedT(null, 'profiles'));
  let notices = $state.raw<LanguageNotices | null>(null);
  let error = $state('');
  let pending = $state(false);
  let alive = true;
  onDestroy(() => {
    alive = false;
  });
  async function load() {
    if (pending || notices) return;
    pending = true;
    error = '';
    try {
      const value = await getLanguageNotices();
      if (alive) notices = value;
    } catch (e) {
      if (alive) error = String(e);
    } finally {
      if (alive) pending = false;
    }
  }
</script>

<details>
  <summary>{t('sources')}</summary>
  <p>{t('versions')}</p>
  <p>{t('limitations')}</p>
  <button
    type="button"
    aria-disabled={pending || !!notices}
    aria-busy={pending}
    onclick={() => void load()}>{t('read')}</button
  >
  {#if error}<p role="alert">{error}</p>{/if}
  {#if notices}
    {#each [[t('englishNotice'), notices.english], [t('frenchNotice'), notices.french], ['Mozilla Public License 2.0', notices.mpl], [t('hashes'), notices.sources]] as [title, text] (title)}
      <details>
        <summary>{title}</summary>
        <pre>{text}</pre>
      </details>
    {/each}
  {/if}
</details>

<style>
  button {
    white-space: normal;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  summary {
    cursor: pointer;
    margin-block: 8px;
  }
  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: 260px;
    overflow: auto;
    font-size: 11px;
  }
</style>
