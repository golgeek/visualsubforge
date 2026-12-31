<script lang="ts">
  import { interfaceDateTime, interfaceText } from '../i18n/interface.svelte';
  import ReviewPrompt from './ReviewPrompt.svelte';
  import type { ExchangePrompt, ExchangeAnswer } from './review-session.svelte';
  let {
    prompt,
    onchoose,
  }: { prompt: ExchangePrompt; onchoose: (value: ExchangeAnswer) => void } =
    $props();
  const text = $derived(interfaceText());
  const t = $derived(text.getFixedT(null, 'exchange'));
  const number = $derived(new Intl.NumberFormat(text.language));
  const mismatch = $derived(
    prompt.kind === 'different' ? prompt.mismatch : null,
  );
  const disabledReason = $derived(
    mismatch
      ? t('mismatch', { working: mismatch.working, other: mismatch.other }) +
          (mismatch.canConvert
            ? ' ' + t('convert', { other: mismatch.other })
            : '')
      : undefined,
  );
  const progress = $derived(
    prompt.kind === 'different' ? null : prompt.progress,
  );
  const remaining = $derived(progress?.unchecked.length ?? 0);
  let uncheckedPage = $state(0);
  let includeReference = $state(false);
  let readable = $state(false);
  let exportName = $state('');
  const pageSize = 40;
</script>

<ReviewPrompt
  title={t(prompt.kind)}
  dismiss={t('cancel')}
  oncancel={() => onchoose('cancel')}
>
  {#if prompt.kind === 'different'}
    <p>
      {t('author', {
        author: prompt.author || t('unnamed'),
        date: interfaceDateTime(prompt.time),
      })}
    </p>
    {#if disabledReason}
      <p>{disabledReason}</p>
      <p>{t('openHelp')}</p>
    {:else}
      <p>{t('replaceHelp')}</p>
    {/if}
  {:else if progress}
    <div class={['progress', { complete: !remaining }]}>
      <strong>
        {t('checked', {
          count: progress.total,
          checked: number.format(progress.checked),
          total: number.format(progress.total),
        })}
      </strong>
      <progress
        aria-label={t('progress')}
        value={progress.checked}
        max={Math.max(1, progress.total)}
      ></progress>
    </div>
    {#if remaining}
      {#key uncheckedPage}
        <ul
          class={['unchecked', { paged: remaining > pageSize }]}
          aria-label={t('unchecked')}
        >
          {#each progress.unchecked.slice(uncheckedPage * pageSize, (uncheckedPage + 1) * pageSize) as row (row.key + '/' + row.occurrence)}
            <li>
              {t(row.kind === 'removed' ? 'removed' : 'row', {
                number: number.format(row.sourceIndex + 1),
              })} · {t(`kind_${row.kind}`)}
            </li>
          {/each}
        </ul>
      {/key}
      {#if remaining > pageSize}
        <div class="pages">
          <button disabled={!uncheckedPage} onclick={() => uncheckedPage--}>
            {t('previous')}
          </button>
          <button
            disabled={(uncheckedPage + 1) * pageSize >= remaining}
            onclick={() => uncheckedPage++}
          >
            {t('next')}
          </button>
        </div>
      {/if}
    {/if}
    {#if prompt.kind === 'report'}
      <label class="readable">
        <input type="checkbox" bind:checked={readable} />{t('readable')}
      </label>
      {#if prompt.hasReference}
        <label class="readable">
          <input type="checkbox" bind:checked={includeReference} />{t(
            'includeReference',
          )}
        </label>
      {/if}
    {/if}
    <div class="disclosure">
      <div class={{ concealed: readable }}>
        <p>
          {t(prompt.kind === 'report' ? 'reportIncludes' : 'includes')}
        </p>
        {#if prompt.dirty}<p>{t('dirty')}</p>{/if}
        {#if !prompt.author}
          <label class="name">
            {t('name')}
            {#if !readable}<input
                maxlength="100"
                bind:value={exportName}
              />{:else}<span></span>{/if}
          </label>
        {/if}
      </div>
      {#if prompt.kind === 'report'}<p class={{ concealed: !readable }}>
          {t('readableHelp')}
        </p>{/if}
    </div>
  {/if}

  {#snippet actions()}
    {#if prompt.kind === 'different'}
      {#if mismatch}
        <button onclick={() => onchoose('open')}>{t('open')}</button>
      {/if}
      <button
        disabled={!!mismatch}
        title={disabledReason}
        onclick={() => onchoose('theirs')}
      >
        {t('theirs')}
      </button>
      <button onclick={() => onchoose('mine')}>{t('mine')}</button>
    {:else}
      <button
        disabled={!readable && !(prompt.author || exportName.trim())}
        onclick={() =>
          onchoose({
            kind: readable ? 'readable' : 'export',
            author: prompt.author || exportName.trim(),
            ...(includeReference && { includeReference }),
          })}
      >
        {t(remaining ? 'anyway' : 'continue')}
      </button>
      {#if remaining}
        <button onclick={() => onchoose('review')}>
          {t('review', {
            count: remaining,
            total: number.format(remaining),
          })}
        </button>
      {/if}
    {/if}
  {/snippet}
</ReviewPrompt>

<style>
  .progress {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    font-variant-numeric: tabular-nums;
  }
  .complete {
    color: var(--ok);
  }
  progress {
    flex: 1;
    min-width: 64px;
    max-width: 120px;
    height: 6px;
    accent-color: var(--ok);
  }
  .unchecked {
    max-height: 8em;
    overflow: auto;
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    padding: 0;
    list-style: none;
  }
  .unchecked.paged {
    height: 8em;
  }
  li {
    padding: 4px 8px;
  }
  li + li {
    border-top: 1px solid var(--line);
  }
  .pages {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
  }
  .readable {
    display: flex;
    align-items: center;
    gap: 6px;
    margin-block-start: 1em;
  }
  .name {
    display: grid;
    gap: 4px;
  }
  .name input,
  .name span {
    min-width: 0;
    height: 2.4em;
  }
  /* Keep the checkbox and action rows still when switching report modes. */
  .disclosure {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .disclosure > * {
    grid-area: 1/1;
  }
  .concealed {
    visibility: hidden;
  }
</style>
