<script lang="ts">
  import { recordedProfileName } from '../quality/profile-text';
  import { interfaceText } from '../i18n/interface.svelte';
  import { formatDateTime } from '../ui/date-format';
  import type { RecentWork } from './recent-work.svelte';
  import type { RecentEntry } from '../client';
  const t = $derived(interfaceText().getFixedT(null, 'start'));
  const sceneText = $derived(interfaceText().getFixedT(null, 'scenes'));
  let {
    recent,
    disabled,
    onopen,
  }: {
    recent: RecentWork;
    disabled: boolean;
    onopen: (entry: RecentEntry) => Promise<void>;
  } = $props();
  const name = (path: string) => path.split(/[\\/]/).pop() || path;
</script>

<section class="recent" aria-label={t('recent')}>
  <h2>{t('recent')}</h2>
  {#if recent.error}<p role="alert">{recent.error}</p>
    <button disabled={recent.loading} onclick={() => void recent.load()}
      >{t('reload')}</button
    >{/if}
  {#if recent.loading}<p>{t('loading')}</p>{/if}
  {#if !recent.entries.length && !recent.loading && !recent.error}<p>
      {t('empty')}
    </p>{/if}
  <ul>
    {#each recent.entries as entry (`${entry.kind}:${entry.path}`)}
      <li>
        <button
          class="open"
          disabled={disabled || recent.removing}
          title={entry.path}
          onclick={() => void onopen(entry)}
        >
          <strong>{name(entry.path)}</strong>
          <span
            >{t(entry.kind)}{entry.mediaPath
              ? ` · ${name(entry.mediaPath)}`
              : ''}</span
          >
          <small
            >{t('lastUsed', { date: formatDateTime(entry.usedAtMs) })}</small
          >
          {#if entry.summary}
            <span
              >{t('cues', { count: entry.summary.cues })} · {t('issues', {
                count: entry.summary.issues,
              })}</span
            >
            <small
              title={t('details', {
                source: entry.summary.sourceSha256,
                profile: entry.summary.profileHash,
              })}
            >
              {t('lastChecked', {
                date: formatDateTime(entry.summary.checkedAtMs),
              })} · {recordedProfileName(
                entry.summary.profileName,
                entry.summary.profileHash,
                interfaceText(),
              )}{entry.summary.complete ? '' : ' · ' + t('partial')}{entry
                .summary.sceneSnapshot
                ? ' · ' + sceneText(entry.summary.sceneSnapshot.coverage)
                : ''}
            </small>
          {:else}<small>{t('unavailable')}</small>{/if}
        </button>
        <button
          class="forget"
          aria-label={t('forget', { filename: name(entry.path) })}
          disabled={disabled || recent.removing}
          onclick={() => void recent.forget(entry)}>{t('remove')}</button
        >
      </li>
    {/each}
  </ul>
  {#if recent.entries.length}<p class="hint">
      {t('hint')}
    </p>{/if}
</section>

<style>
  .recent {
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    padding: 16px;
    background: var(--surface-panel);
    max-height: 380px;
    overflow-wrap: anywhere;
    overflow: auto;
  }
  h2 {
    margin: 0 0 12px;
    font-size: 16px;
  }
  p,
  small {
    color: var(--text-muted);
  }
  ul {
    list-style: none;
    margin: 0;
    padding: 0;
  }
  li {
    display: flex;
    gap: 8px;
    align-items: center;
    border-top: 1px solid var(--line);
    padding: 8px 0;
  }
  .open {
    display: flex;
    flex: 1;
    min-width: 0;
    flex-direction: column;
    gap: 4px;
    align-items: start;
    text-align: left;
    white-space: normal;
    background: transparent;
    border-color: transparent;
  }
  .open strong,
  .open span,
  small {
    overflow-wrap: anywhere;
  }
  .open span {
    color: var(--text-muted);
  }
  button:not(.open) {
    max-width: 100%;
    white-space: normal;
  }
  .forget {
    font-size: var(--font-size-xs);
  }
  .hint {
    font-size: var(--font-size-xs);
    margin-bottom: 0;
    line-height: 1.5;
  }
</style>
