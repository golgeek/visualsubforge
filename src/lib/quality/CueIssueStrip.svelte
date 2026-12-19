<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import type { QualityRule } from '../client';
  import type { CueFixes } from './cue-fixes.svelte';
  import { settled } from '../ui/settled.svelte';
  import Chip from '../ui/Chip.svelte';
  import type { QualitySession } from './quality-session.svelte';
  import { cueIssueLabel, qualityText, sceneCoverage } from './quality-display';
  const t = $derived(interfaceText().getFixedT(null, 'issues'));
  let {
    quality,
    fixes,
    cueId,
    disabled,
    onexplanations,
    onfix,
    onreview,
  }: {
    quality: QualitySession;
    fixes: CueFixes;
    onfix: () => void;
    onreview: (rule: QualityRule) => void;
    cueId: number | null;
    disabled: boolean;
    onexplanations: () => void;
  } = $props();
  const projection = $derived(
    quality.displayedList?.selectedIssues?.cueId === String(cueId)
      ? quality.displayedList.selectedIssues
      : null,
  );
  const pendingScenes = $derived(
    (quality.displayedList?.scenePendingCues ?? 0) > 0,
  );
  const fresh = $derived(
    !quality.stale &&
      quality.view?.phase === 'ready' &&
      quality.view.selectedIssues === projection,
  );
  const updating = settled(
    () =>
      quality.refreshStarted &&
      !fresh &&
      !!projection &&
      (!quality.retainingIndex || quality.checkingCue(cueId)),
  );
  let selected = $state(0);
  let identity = '';
  $effect(() => {
    const next = JSON.stringify([quality.displayedList?.key.generation, cueId]);
    if (next !== identity) {
      identity = next;
      selected = 0;
    }
  });
  const issues = $derived(
    projection?.offset === 0 ? projection.issues.slice(0, 3) : [],
  );
  const current = $derived(issues[selected]);
  const explanations = $derived(
    projection?.issues
      .flatMap((issue) =>
        issue.findings.map((finding) => qualityText(finding.explanation)),
      )
      .join(' · ') ?? '',
  );
  function explain(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    event.currentTarget.focus({ preventScroll: true });
    onexplanations();
  }
</script>

<div
  class="issue-strip"
  aria-label={t('selected')}
  aria-busy={updating.showUpdating}
>
  <div class="chips">
    {#each issues as issue, index (index)}
      <span
        class:error={issue.findings.some(
          (finding) => finding.severity === 'violation',
        )}
      >
        <Chip
          active={selected === index}
          {disabled}
          onclick={() => (selected = index)}
          >{issue.rule === 'line_length'
            ? t('longLine')
            : cueIssueLabel(issue.rule, interfaceText())}</Chip
        >
      </span>
    {/each}
    {#if projection && projection.count > 3}
      <button
        {disabled}
        onclick={explain}
        aria-label={t('showAll', { total: projection.count })}
        >+{projection.count - 3}</button
      >
    {:else if !issues.length}
      <span
        >{cueId === null
          ? t('select')
          : quality.error
            ? t('unavailable')
            : projection
              ? pendingScenes
                ? t('noneKnown')
                : t('none')
              : quality.paused
                ? t('paused')
                : t('checking')}</span
      >
    {/if}
    {#if projection && pendingScenes}<span
        title={sceneCoverage(
          quality.displayedList?.sceneCoverage,
          quality.displayedList?.sceneSnapshot,
          interfaceText(),
        )}>{t('scenePending')}</span
      >{/if}
    <span class="spacer"></span>
    {#if fixes.count}<button
        disabled={disabled || updating.showUpdating || fixes.accepting}
        onclick={() => fresh && onfix()}
        title={t('fixHelp')}
        >{t(fixes.view?.provisional ? 'provisional' : 'fix', {
          total: fixes.count,
        })}</button
      >
    {:else if fixes.error}<span class="fix-reason" title={fixes.error}
        >{fixes.error}</span
      >{#if !fixes.waitingForReview}<button
          disabled={disabled || updating.showUpdating}
          onclick={() => fresh && fixes.retry()}
          title={fixes.error}>{t('retry')}</button
        >{/if}
    {:else if fixes.preparing}<span>{t('checkingFixes')}</span>
    {:else if projection?.count}<span title={t('manualHelp')}
        >{t('manual')}</span
      >{/if}
  </div>
  <div class="detail" title={explanations}>
    <span>{explanations || '\u00a0'}</span>
    {#if projection?.count}<button {disabled} onclick={explain}
        >{t('allDetails')}</button
      >{/if}
    {#if current}<button
        disabled={disabled || updating.showUpdating}
        onclick={() => fresh && current && onreview(current.rule)}
        >{current.rule === 'scene_start' || current.rule === 'scene_end'
          ? t('snap')
          : t('review')}</button
      >{/if}
  </div>
</div>

<style>
  .issue-strip[aria-busy='true'] {
    opacity: 0.65;
  }
  .fix-reason {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .spacer {
    flex: 1;
  }
  .issue-strip {
    flex: none;
    min-width: 0;
    min-height: 44px;
    font-size: 11px;
  }
  .chips {
    display: flex;
    align-items: center;
    gap: 5px;
    min-height: 24px;
    flex-wrap: wrap;
  }
  .detail {
    display: flex;
    gap: 8px;
    align-items: center;
    min-height: 20px;
    flex-wrap: wrap;
    line-height: 20px;
    white-space: nowrap;
    color: var(--text-muted);
  }
  .detail span {
    flex: 1 0 4rem;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .detail button {
    /* Keep a single line inside the reserved row while findings load.
       Resizing the waveform cancels a held timing gesture. */
    line-height: 1.3;
    min-height: 18px;
    padding: 0 6px;
    font-size: 10px;
    flex-shrink: 0;
  }
  .chips :global(button),
  .detail button {
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .chips > span {
    min-width: 0;
  }
  .error :global(button) {
    border-color: var(--err);
  }
  button {
    padding: 1px 8px;
    border-radius: 12px;
  }
</style>
