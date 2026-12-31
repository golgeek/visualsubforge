<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import type { MediaSession } from '../media/media-session.svelte';
  let { media }: { media: MediaSession } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'fonts'));
  const status = $derived(media.status);
  const notices = $derived(
    status.previewFontsOmitted
      ? [t('playingWithoutFonts'), ...status.subtitleFontDiagnostics]
      : status.subtitleFontDiagnostics,
  );
</script>

{#if notices.length > 0}
  <details class="shortcut-help" aria-label={t('notices')}>
    <summary>
      {t('noticeCount', {
        count: notices.length,
      })}
    </summary>
    {#if status.subtitleFontDiagnostics.length}<p>{t('explanation')}</p>{/if}
    <ul>
      {#each notices as message, index (index)}<li>
          {message}
        </li>{/each}
    </ul>
  </details>
{/if}

<style>
  .shortcut-help {
    position: relative;
    z-index: 2;
    padding: 4px 12px;
    background: var(--surface-panel);
    font-size: 12px;
    max-height: 120px;
    scroll-padding-block: 4px;
    overflow: auto;
    overflow-wrap: anywhere;
    scrollbar-gutter: stable;
    font-variant-numeric: tabular-nums;
  }
  .shortcut-help summary {
    cursor: pointer;
  }
  .shortcut-help p {
    margin: 5px 0;
    line-height: 1.5;
  }
</style>
