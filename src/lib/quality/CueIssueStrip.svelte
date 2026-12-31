<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import type { QualityRule } from '../client';
  import type { CueFixes } from './cue-fixes.svelte';
  import { settled } from '../ui/settled.svelte';

  import Chip from '../ui/Chip.svelte';
  import type { QualitySession } from './quality-session.svelte';
  import { cueIssueLabel, sceneCoverage } from './quality-display';
  const t = $derived(interfaceText().getFixedT(null, 'issues'));
  import {
    fixSummary,
    issueDetail,
    issueKey,
    reviewLabel,
  } from './cue-issue-detail';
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
  let selected = $state('');
  const issues = $derived.by(() => {
    if (projection?.offset !== 0) return [];
    const occurrences: Record<string, number> = {};
    return projection.issues.slice(0, 3).map((issue) => {
      const key = issueKey(issue);
      const occurrence = occurrences[key] ?? 0;
      occurrences[key] = occurrence + 1;
      return {
        ...issue,
        key: JSON.stringify([
          quality.displayedList?.key.generation,
          cueId,
          key,
          occurrence,
        ]),
      };
    });
  });
  const current = $derived(
    issues.find((issue) => issue.key === selected) ?? issues[0],
  );
  // Adopt the fallback too, so a resolved issue cannot steal selection later.
  // Paged explanations temporarily replace the strip's first page.
  $effect(() => {
    if (!projection?.offset) selected = current?.key ?? '';
  });
  const detail = $derived(current ? issueDetail(current, interfaceText()) : '');
  const plan = $derived(fixes.plan);
  const summary = $derived(
    plan?.fixed ? fixSummary(plan, interfaceText()) : '',
  );
  const fixLabel = $derived(plan ? t('issueFix', { count: plan.fixed }) : '');
  const fixReason = $derived(fixes.retrying ? t('checkingFixes') : fixes.error);
  const canApply = $derived(fresh && fixes.canApply);
  const checking = settled(() => fixes.preparing);
  function explain(event: MouseEvent & { currentTarget: HTMLButtonElement }) {
    event.currentTarget.focus({ preventScroll: true });
    onexplanations();
  }
  function label(rule: QualityRule) {
    return rule === 'line_length'
      ? t('longLine')
      : cueIssueLabel(rule, interfaceText());
  }
</script>

<div
  class="issue-strip"
  aria-label={t('selected')}
  aria-busy={updating.showUpdating}
>
  <div class="chips">
    {#each issues as issue (issue.key)}
      <span
        class={[
          'issue',
          {
            error: issue.findings.some(
              (finding) => finding.severity === 'violation',
            ),
          },
        ]}
        title={label(issue.rule)}
      >
        <Chip
          active={issue === current}
          {disabled}
          onclick={() => (selected = issue.key)}
        >
          {label(issue.rule)}
        </Chip>
      </span>
    {/each}
    {#if projection && projection.count > 3}
      <button
        {disabled}
        onclick={explain}
        aria-label={t('showAll', { total: projection.count })}
      >
        +{projection.count - 3}
      </button>
    {:else if !issues.length}
      <span>
        {cueId === null
          ? t('select')
          : quality.error
            ? t('unavailable')
            : projection
              ? pendingScenes
                ? t('noneKnown')
                : t('none')
              : quality.paused
                ? t('paused')
                : t('checking')}
      </span>
    {/if}
    <div class="coverage">
      {#if projection && pendingScenes}<span
          class="pending"
          title={sceneCoverage(
            quality.displayedList?.sceneCoverage,
            quality.displayedList?.sceneSnapshot,
            interfaceText(),
          )}
        >
          {t('scenePending')}
        </span>{/if}
      <span class="spacer"></span>
      {#if projection?.count}<button
          class="explain"
          {disabled}
          onclick={explain}
        >
          {t('allDetails')}
        </button>{/if}
    </div>
  </div>
  <div class="detail">
    <span title={detail}>{detail}</span>
  </div>
  <div class="actions">
    {#if current}<button
        disabled={disabled || updating.showUpdating}
        onclick={() => fresh && current && onreview(current.rule)}
      >
        {reviewLabel(current.rule, interfaceText())}
      </button>{/if}
    <div class="plan">
      {#if summary && plan}
        <span id="cue-fix-summary" title={summary}>{summary}</span>
        <button
          disabled={disabled || updating.showUpdating || fixes.accepting}
          aria-disabled={!canApply || disabled}
          aria-describedby="cue-fix-summary"
          onclick={() => canApply && onfix()}
          title={canApply
            ? `${summary}. ${interfaceText().t('findings:apply')}`
            : t('wait')}
        >
          {fixLabel}
        </button>
      {:else if fixReason}<span
          id="cue-fix-error"
          class="fix-reason"
          title={fixes.detail || fixReason}
        >
          {fixReason}
        </span>{#if !fixes.waitingForReview}<button
            disabled={disabled || updating.showUpdating}
            onclick={() => fresh && fixes.retry()}
            aria-disabled={fixes.retrying}
            aria-busy={fixes.retrying}
            aria-describedby="cue-fix-error"
            title={fixReason}
          >
            {t('retry')}
          </button>{/if}
      {:else if checking.showUpdating}<span>{t('checkingFixes')}</span>
      {:else if plan && projection?.count}<span>{t('manual')}</span>
      {/if}
    </div>
  </div>
</div>

<style>
  .issue-strip[aria-busy='true'] {
    opacity: 0.65;
  }
  .coverage {
    display: contents;
  }
  .spacer {
    flex: 1;
  }
  .issue-strip {
    flex: none;
    min-width: 0;
    min-height: 64px;
    font-size: 11px;
  }
  .chips,
  .actions,
  .plan,
  .detail {
    display: flex;
    align-items: center;
    gap: 5px;
    min-height: 20px;
    white-space: nowrap;
  }
  .chips {
    height: 28px;
  }
  .detail {
    color: var(--text-muted);
  }
  .issue {
    min-width: 0;
  }
  .issue :global(button) {
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    vertical-align: middle;
  }
  .plan {
    flex: 1;
    min-width: 0;
    text-align: right;
  }
  .actions {
    gap: 12px;
  }
  .detail span,
  .plan span {
    flex: 1;
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .plan span {
    line-height: 1.15;
  }
  .error :global(button) {
    border-color: var(--err);
  }
  button {
    min-height: 18px;
    line-height: 1.15;
    padding: 0 6px;
    font-size: 10px;
    flex-shrink: 0;
    border-radius: 12px;
  }
  /* The editor places its optional meters in the empty upper right cell. */
  @container (min-width: 68rem) {
    .issue-strip {
      grid-area: 1 / 1 / 2 / -1;
      display: grid;
      grid-template-columns: var(--quality-columns);
      column-gap: 12px;
      min-height: 48px;
    }
    .chips {
      height: 28px;
    }
    .detail {
      grid-row: 2;
    }
    .actions {
      grid-area: 2 / 2;
    }
  }
  /* Reserve two lines even while a narrow editor waits for its plan. */
  @container (max-width: 33rem) {
    .issue-strip {
      min-height: 68px;
    }
    .detail,
    .actions,
    .plan {
      min-height: 22px;
    }
    .detail span,
    .plan span {
      white-space: normal;
      font-size: 10px;
      line-height: 1.15;
      display: -webkit-box;
      -webkit-box-orient: vertical;
      -webkit-line-clamp: 2;
      line-clamp: 2;
      height: 2lh;
      text-wrap: balance;
    }
    .chips {
      font-size: 10px;
      gap: 3px;
    }
    .issue :global(button),
    button {
      padding-inline: 4px;
    }
    .actions {
      gap: 5px;
    }
  }
  @container (max-width: 26rem) {
    .chips {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr)) auto;
      /* The status and explanation action share a reserved second row,
         including when a fourth issue fills the last column above. */
      grid-template-rows: 28px 42px;
      height: 73px;
    }
    /* Use spare columns for a long final label without shifting earlier buttons. */
    .issue:first-child:has(+ .coverage) {
      grid-column: 1 / -2;
    }
    .issue:nth-child(2):has(+ .coverage) {
      grid-column: 2 / -2;
    }
    .coverage {
      grid-area: 2 / 1 / 3 / -1;
      display: flex;
      align-items: center;
      gap: 4px;
    }
    .coverage .pending,
    .coverage .explain {
      min-width: 0;
      line-height: 1.1;
      white-space: normal;
      text-wrap: balance;
      overflow-wrap: anywhere;
    }
    .coverage .explain {
      flex-shrink: 1;
    }
    .actions {
      display: grid;
      /* Keep the timing delta visible even with two long action labels. */
      grid-template-columns: repeat(2, minmax(0, 1fr));
      grid-template-rows: 42px 40px;
      gap: 0 5px;
    }
    .actions > button {
      grid-area: 1 / 1;
      justify-self: start;
    }
    .plan {
      display: contents;
    }
    .plan button {
      grid-area: 1 / 2;
      justify-self: end;
    }
    .plan span {
      grid-area: 2 / 1 / 3 / -1;
    }
    .actions button {
      white-space: normal;
      text-wrap: balance;
      overflow-wrap: anywhere;
    }
    button {
      max-width: 100%;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  }
  button[aria-disabled='true']:not(:disabled) {
    opacity: 1;
    cursor: default;
    color: var(--text-muted);
  }
</style>
