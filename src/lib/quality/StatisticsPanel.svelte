<script lang="ts">
  import { expectedText, explanationText, manualText } from './finding-text';
  import { profileName, profileLimitations } from './profile-text';
  import OlderSceneScan from '../timeline/OlderSceneScan.svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import { sceneCoverage, rating } from './quality-display';
  import { onMount, untrack } from 'svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import { StatisticsSession } from './statistics-session.svelte';
  import { statisticsSelection } from './statistics-scope';
  const text = $derived(interfaceText());
  const t = $derived(text.getFixedT(null, 'statistics'));
  const format = $derived(
    new Intl.NumberFormat(text.language, { maximumFractionDigits: 3 }),
  );
  const percentage = $derived(
    new Intl.NumberFormat(text.language, {
      style: 'percent',
      maximumFractionDigits: 3,
    }),
  );
  let {
    subtitles,
    mediaSession,
    context,
    onclose,
    onnavigate,
    scopeIds = () => null,
    enabled = () => true,
  }: {
    scopeIds?: () => number[] | null;
    enabled?: () => boolean;
    subtitles: DocumentSession;
    mediaSession: () => number;
    context: () => string;
    onclose: () => void;
    onnavigate: (id: string, origin: HTMLButtonElement) => void;
  } = $props();
  const input = $derived({
    ...statisticsSelection(subtitles.snapshot.cues, scopeIds(), text),
    key: JSON.stringify(scopeIds()),
  });
  const session = untrack(
    () =>
      new StatisticsSession(
        subtitles,
        mediaSession,
        context,
        () => input,
        undefined,
        () => enabled(),
      ),
  );
  const view = $derived(session.view);
  const summary = $derived(
    session.current && view?.phase === 'ready' ? view.summary : null,
  );
  const metrics = $derived(
    summary
      ? ([
          ['duration', summary.durationMs],
          ['cps', summary.cps],
          ['rs', summary.rs],
          ['lines', summary.lineCount],
          ['longest', summary.longestLine],
          ['gap', summary.gapsMs],
        ] as const)
      : [],
  );
  const unavailable = $derived(
    summary
      ? ([
          ['cps', summary.unavailableCps],
          ['rs', summary.unavailableRs],
        ] as const)
      : [],
  );
  const number = (n: number | null | undefined) =>
    n == null ? text.t('measurements:unavailable') : format.format(n);
  let pages = $state<HTMLElement>();
  function focusPages() {
    if (!pages) return;
    pages.scrollIntoView({ block: 'start' });
    pages
      .querySelector<HTMLButtonElement>('button:enabled')
      ?.focus({ preventScroll: true });
  }
  function navigate(id: string, origin: HTMLButtonElement) {
    if (summary && !session.pending) onnavigate(id, origin);
  }
  onMount(() => () => session.dispose());
</script>

<section class="statistics" aria-labelledby="statistics-title">
  <header>
    <h2 id="statistics-title">{t('title')}</h2>
    <button onclick={onclose}>{text.t('timing:close')}</button>
  </header>
  <div class="recovery">
    {#if session.error || view?.phase === 'stale' || view?.phase === 'failed'}
      <button
        class="retry"
        disabled={!session.canStart && !session.pending}
        aria-disabled={session.pending || undefined}
        aria-describedby={session.error ? 'statistics-error' : undefined}
        onclick={() => void session.start()}
      >
        {t('retry')}
      </button>
    {/if}
    {#if input.error || session.error}<p
        id="statistics-error"
        role="alert"
        title={input.error ? undefined : session.detail || undefined}
      >
        {input.error || session.error}
      </p>{/if}
  </div>
  <p>{t('intro')}</p>
  {#if subtitles.dirty}<p class="notice">{t('dirty')}</p>{/if}
  {#if !session.error || summary}
    <p role="status">
      {#if summary}
        {t('included', { count: summary.includedCues })} · {t('issues', {
          count: summary.findingsCount,
        })}
      {:else}
        {t(
          session.pending || view?.phase === 'preparing'
            ? 'calculating'
            : view?.phase === 'cancelling'
              ? 'cancelling'
              : view?.phase === 'cancelled'
                ? 'cancelled'
                : view?.phase === 'stale'
                  ? 'stale'
                  : view?.phase === 'failed'
                    ? 'failed'
                    : view && !session.current
                      ? 'changed'
                      : 'empty',
        )}
      {/if}
    </p>
  {/if}
  {#if summary}
    <p>
      <strong>{profileName(summary.profile, text)}</strong>
      <span class="revision">
        · {t('revision', { value: summary.profile.revision })}
      </span>
    </p>
    <p class="notice">
      {sceneCoverage(summary.sceneCoverage, view?.sceneSnapshot, text)}
      <OlderSceneScan />
    </p>
    {#if summary.languageCoverage.enabled}
      {const coverage = $derived(summary.languageCoverage)}
      <p class="notice">
        {t('language')} · {text.t('findings:checked', {
          count: coverage.checkedWords,
        })} ·
        {text.t('findings:skipped', {
          words: text.t('findings:word', { count: coverage.skippedWords }),
          cues: text.t('start:cues', { count: coverage.skippedCues }),
        })}
        {#if coverage.personalized}
          · {text.t('findings:personal')}{/if}
      </p>
    {/if}
    {#if !summary.complete}<p class="notice">{t('partial')}</p>{/if}
    <div class="counts" role="group" aria-label={t('population')}>
      <span>{t('total', { value: number(summary.totalCues) })}</span>
      <span>{t('scope', { value: number(summary.scopeCues) })}</span>
      <span>{t('outside', { value: number(summary.outsideScopeCues) })}</span>
      <span>{t('excluded', { value: number(summary.excludedCues) })}</span>
      <strong>{t('used', { value: number(summary.includedCues) })}</strong>
      <span>{t('emptyText', { value: number(summary.emptyTextCues) })}</span>
    </div>
    <table aria-label={t('metrics')}>
      <thead>
        <tr>
          <th>{t('metric')}</th><th>{t('minimum')}</th><th>{t('maximum')}</th>
        </tr>
      </thead>
      <tbody>
        {#each metrics as [key, value] (key)}
          <tr>
            <th scope="row">
              {t(key)}
              <span>{t('samples', { value: number(value.count) })}</span>
              <span>{t('mean', { value: number(value.mean) })}</span>
            </th>
            {#each ['minimum', 'maximum'] as edge (edge)}
              {const cue = $derived(
                edge === 'minimum' ? value.minimum : value.maximum,
              )}
              <td>
                {#if cue}
                  <button
                    disabled={session.pending}
                    data-nav-key={key + '-' + edge + '-' + cue.cueId}
                    onclick={(event) =>
                      navigate(cue.cueId, event.currentTarget)}
                    title={t('go', { number: cue.cueIndex + 1 })}
                  >
                    {t('link', {
                      value: number(cue.value),
                      number: cue.cueIndex + 1,
                    })}
                  </button>
                {:else}{number(null)}{/if}
              </td>
            {/each}
          </tr>
        {/each}
      </tbody>
    </table>
    <p>{t('means')}</p>
    {#each unavailable as [key, counts] (key)}
      <p>
        {t('unavailable', {
          metric: t(key),
          total: number(counts.total),
          empty: number(counts.emptyText),
          invalid: number(counts.invalidDuration),
          allowance: number(counts.readingAllowance),
        })}
      </p>
    {/each}
    <h3>{t('distribution')}</h3>
    <p>
      {t('denominator', {
        cues: text.t('start:cues', { count: summary.rs.count }),
      })}
    </p>
    <table aria-label={t('distribution')}>
      <thead>
        <tr>
          <th>{t('category')}</th><th>{t('cues')}</th><th>{t('percent')}</th>
        </tr>
      </thead>
      <tbody>
        {#each summary.ratings as bucket (bucket.rating)}
          <tr>
            <th scope="row">{rating(bucket.rating, text)}</th><td>
              {number(bucket.count)}
            </td>
            <td>
              {bucket.percentage === null
                ? number(null)
                : percentage.format(bucket.percentage / 100)}
            </td>
          </tr>
        {/each}
      </tbody>
    </table>
    <h3>{t('gaps')}</h3>
    <p>
      {t('neighbors', {
        included: number(summary.gapsMs.count),
        excluded: number(summary.excludedNeighborPairs),
      })}
    </p>
    <p>
      {t('intervals', {
        negative: number(summary.negativeGaps),
        touching: number(summary.touchingGaps),
        positive: number(summary.positiveGaps),
      })}
    </p>
    <p>
      <strong>
        {t('overlap', {
          pairs: number(summary.overlappingPairs),
          cues: number(summary.overlappingCues),
        })}
      </strong>. {t('overlapHelp')}
    </p>
    <details>
      <summary>{t('coverage')}</summary>
      <p>{t('help')}</p>
      <ul>
        {#each profileLimitations(summary.profile, text) as limitation, index (index)}<li>
            {limitation}
          </li>{/each}
      </ul>
    </details>
    <h3>{t('outliers')}</h3>
    <p>
      {t('issues', { count: summary.findingsCount })} · {t('violations', {
        count: summary.violations,
      })} ·
      {t('advisories', { count: summary.advisories })} · {t('affected', {
        count: summary.affectedCues,
      })}. {t('selection')}
    </p>
    <div class="rule-counts">
      {#each summary.rules as rule (rule.rule)}
        <span>
          {t('rule', {
            name: text.t(`issues:${rule.rule}`),
            value: number(rule.count),
          })}
        </span>
      {/each}
    </div>
    {#if !summary.findingsCount}<p>{t('noFindings')}</p>{/if}
    {#if view && summary.findingsCount > 100}
      <nav bind:this={pages} aria-label={t('pages')}>
        <button
          disabled={!view.offset}
          aria-disabled={session.pending || undefined}
          onclick={() =>
            !session.pending && session.page(Math.max(0, view.offset - 100))}
          aria-label={t('previous')}
          title={t('previous')}
        >
          <span>{t('previous')}</span>
        </button>
        <span class="page-status" aria-live="polite">
          <span
            class={{ hidden: session.pageFailure !== null }}
            aria-hidden={session.pageFailure !== null}
          >
            {text.t('findings:page', {
              first: view.offset + 1,
              last: view.offset + view.findings.length,
              total: summary.findingsCount,
            })}
          </span>
          <span
            class={['page-error', { hidden: session.pageFailure === null }]}
            aria-hidden={session.pageFailure === null}
            title={session.pageFailure || undefined}
          >
            {t('pageFailed')}
          </span>
        </span>
        <button
          disabled={view.offset + view.findings.length >= summary.findingsCount}
          aria-disabled={session.pending || undefined}
          onclick={() => !session.pending && session.page(view.offset + 100)}
          aria-label={t('next')}
          title={t('next')}
        >
          <span>{t('next')}</span>
        </button>
      </nav>
    {/if}
    <div
      class="findings"
      role="group"
      aria-busy={session.pending}
      aria-label={t('list')}
    >
      {#each view?.findings ?? [] as finding, index (`${view?.id}/${view?.offset}/${index}`)}
        {const key = $derived(finding.cueId + '-' + finding.rule + '-' + index)}
        <div class="finding">
          <button
            disabled={session.pending}
            data-nav-key={'stats-cueId-' + key}
            onclick={(event) => navigate(finding.cueId, event.currentTarget)}
          >
            {text.t('findings:cue', {
              number: finding.cueIndex + 1,
              rule: text.t(`issues:${finding.rule}`),
            })}
          </button>
          <span>
            {text.t(`findings:level_${finding.severity}`)} · {number(
              finding.measured,
            )} · {expectedText(finding, text)}
          </span>
          {#if finding.relatedCueId}
            <button
              disabled={session.pending}
              data-nav-key={'stats-relatedCueId-' + key}
              onclick={(event) =>
                navigate(finding.relatedCueId!, event.currentTarget)}
            >
              {t('related')}
            </button>
          {/if}
          <small>{explanationText(finding, text)}</small>
          {#if finding.language?.manualReason}<small>
              {manualText(finding, text)}
            </small>{/if}
        </div>
      {/each}
    </div>
    {#if summary.findingsCount > 100}
      <button onclick={focusPages}>{t('back')}</button>
    {/if}
  {/if}
</section>

<style>
  details ul {
    padding-inline-start: 1.4em;
  }
  details li + li {
    margin-block-start: 0.4em;
  }
  .revision {
    display: inline-block;
    max-width: 100%;
  }
  .statistics {
    overflow-wrap: anywhere;
    box-sizing: border-box;
    color: var(--text);
    background: var(--surface-panel);
    padding: 10px;
    font-size: 12px;
    line-height: 1.5;
  }
  header,
  .counts,
  nav,
  .rule-counts {
    display: flex;
    align-items: center;
    gap: 10px 16px;
    flex-wrap: wrap;
  }
  header {
    justify-content: space-between;
  }
  h2 {
    margin: 0;
  }
  .notice {
    padding: 8px;
    background: var(--surface-raised);
    border: 1px solid var(--line-strong);
  }
  /* Reserve the same row for the page range and any failed read. */
  .page-status {
    display: grid;
    min-width: 0;
  }
  .page-status > span {
    grid-area: 1/1;
    align-self: center;
  }
  .page-status .hidden {
    visibility: hidden;
  }
  /* Keep Retry and its reason together when the dock is short. Align
     their tops so scrolling to the focused button also reveals the error. */
  .recovery {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: 4px 10px;
  }
  .recovery:not(:empty) {
    margin-top: 6px;
  }
  #statistics-error {
    flex: 1 1 210px;
    line-height: 1.2;
    margin: 0;
  }
  .page-error,
  [role='alert'] {
    color: var(--err);
  }
  .counts {
    padding-block: 8px;
  }
  table {
    table-layout: fixed;
    width: 100%;
    border-collapse: collapse;
  }
  th,
  td {
    text-align: start;
    padding: 5px 3px;
    border-bottom: 1px solid var(--line);
  }
  th {
    font-weight: 600;
  }
  .finding {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 6px;
    padding-block: 7px;
    border-top: 1px solid var(--line);
  }
  .finding small {
    flex-basis: 100%;
    color: var(--text-muted);
  }
  .findings {
    margin-block: 10px;
  }
  /* Keep the scroll range while the keyed rows are replaced. Otherwise
     WebKit scrolls the focused pager down when the old page disappears. */
  nav + .findings {
    min-height: calc(100% - 4em);
  }
  nav {
    margin-block: 10px;
    display: grid;
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 4px;
    text-align: center;
    font-variant-numeric: tabular-nums;
  }
  button {
    min-width: 0;
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  th span {
    display: block;
    font-weight: 400;
  }
  th:first-child {
    width: 34%;
  }
  td button {
    width: 100%;
    padding-inline: 2px;
    text-wrap: balance;
  }
  table:last-of-type th:nth-child(2) {
    width: 24%;
  }
  @container (max-width: 500px) {
    nav {
      grid-template-columns: 36px minmax(0, 1fr) 36px;
      min-height: 2lh;
    }
    nav button span {
      display: none;
    }
    nav button:first-child::before {
      content: '‹';
    }
    nav button:last-child::before {
      content: '›';
    }
    nav button {
      padding: 2px;
      font-size: 18px;
    }
  }
</style>
