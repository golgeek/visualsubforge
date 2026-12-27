<script lang="ts">
  import type { IssueProposal } from '../client';
  import { interfaceText } from '../i18n/interface.svelte';
  import { formatTime } from '../timeline/timeline';
  let {
    proposal,
    numbers,
    onnavigate,
  }: {
    proposal: IssueProposal;
    numbers: ReadonlyMap<string, number>;
    onnavigate: (id: string, origin: HTMLButtonElement) => void;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'findings'));
  const time = (ms: number) =>
    formatTime(ms).replace(',', interfaceText().language === 'fr' ? ',' : '.');
  const limit = 20;
  let page = $state(0);
  const start = $derived(
    Math.max(
      0,
      Math.min(page, Math.ceil(proposal.changes.length / limit) - 1),
    ) * limit,
  );
</script>

<div class="proposal">
  {#if proposal.unit}
    {#if proposal.unit.partial}<strong
        >{interfaceText().t('repair:partial')}</strong
      >{/if}
    {#if proposal.unit.tradeOff}<strong
        >{interfaceText().t('repair:trade')}</strong
      >{/if}
    {#each proposal.unit.effectsText as effect, index (index)}<span
        class:warning={effect.warning}>{effect.text}</span
      >{/each}
  {/if}
  {#each proposal.changes.slice(start, start + limit) as change (change.cueId)}
    {@const { cueId, before, after } = change}
    <div class="diff">
      <button
        data-nav-key={'preview-' + proposal.id + '-' + cueId}
        onclick={(e) => onnavigate(cueId, e.currentTarget)}
        >{interfaceText().t('repair:goTo', {
          number: numbers.get(cueId) ?? cueId,
        })}</button
      >
      {#if before.startMs !== after.startMs}<span
          >{interfaceText().t('editor:start')}
          {time(before.startMs)} → {time(after.startMs)}</span
        >{/if}
      {#if before.endMs !== after.endMs}<span
          >{interfaceText().t('editor:end')}
          {time(before.endMs)} → {time(after.endMs)}</span
        >{/if}
      {#if before.text !== after.text}
        <del><b>{t('before')}</b> {before.text}</del><ins
          ><b>{t('after')}</b> {after.text}</ins
        >
      {/if}
    </div>
  {/each}
  {#if proposal.changes.length > limit}
    <button disabled={!start} onclick={() => page--}>{t('prevPage')}</button>
    {t('previewPage', {
      first: start + 1,
      last: Math.min(start + limit, proposal.changes.length),
      total: proposal.changes.length,
    })}
    <button
      disabled={start + limit >= proposal.changes.length}
      onclick={() => page++}>{t('nextPage')}</button
    >
  {/if}
</div>

<style>
  .proposal {
    flex: 1 0 100%;
    min-width: 0;
    position: relative;
    z-index: 1;
    line-height: 1.45;
    overflow-wrap: anywhere;
  }
  .proposal > span + span::before {
    content: ' · ';
  }
  .warning,
  strong {
    color: var(--warn);
  }
  .diff {
    display: grid;
    justify-items: start;
    padding: 4px;
    gap: 3px;
    background: var(--surface-field);
    font-variant-numeric: tabular-nums;
  }
  ins,
  del {
    white-space: pre-wrap;
    text-decoration: none;
  }
  del {
    color: var(--text-muted);
  }
  ins {
    color: var(--accent-text);
  }
  button {
    padding: 2px 4px;
    font-size: inherit;
    white-space: normal;
  }
</style>
