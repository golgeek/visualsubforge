<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { diagnosticDetail } from '../ui/error-message';
  import { onDestroy } from 'svelte';
  import { getLanguageNotices, type LanguageNotices } from '../client';
  const t = $derived(interfaceText().getFixedT(null, 'profiles'));
  let notices = $state.raw<LanguageNotices | null>(null);
  let failed = $state(false);
  let detail = $state('');
  let pending = $state(false);
  let alive = true;
  onDestroy(() => {
    alive = false;
  });
  async function load() {
    if (pending || notices) return;
    pending = true;
    failed = false;
    detail = '';
    try {
      const value = await getLanguageNotices();
      if (alive) notices = value;
    } catch (e) {
      if (alive) {
        failed = true;
        detail = diagnosticDetail(e);
      }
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
    aria-describedby={failed ? 'notices-error' : undefined}
    onclick={(event) => {
      event.currentTarget.focus({ preventScroll: true });
      void load();
    }}
  >
    {t('read')}
  </button>
  {#if !notices}
    <div class="notice-result">
      {#if failed}
        <p id="notices-error" role="alert" title={detail || undefined}>
          {t('readFailed')}
        </p>
      {/if}
    </div>
  {/if}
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
  .notice-result {
    min-block-size: 2lh;
    margin-top: 4px;
  }
  .notice-result p {
    margin: 0;
    color: var(--err);
    overflow-wrap: anywhere;
  }
  button {
    /* Keep room for feedback when keyboard navigation scrolls to the button. */
    scroll-margin-block-end: calc(2lh + 4px);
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
