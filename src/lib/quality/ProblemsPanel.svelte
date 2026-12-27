<script lang="ts">
  import {
    findingSummary,
    expectedText,
    explanationText,
    manualText,
  } from './finding-text';
  import { profileName, profileLimitations } from './profile-text';
  import type { visualsubforge_language_tools_WordFailure as WordFailure } from '../generated/ipc';
  import { diagnosticDetail } from '../ui/error-message';
  import { interfaceText } from '../i18n/interface.svelte';
  import OlderSceneScan from '../timeline/OlderSceneScan.svelte';
  import { onMount, tick } from 'svelte';
  import { fixSummary } from './cue-issue-detail';
  import type { CueFixes } from './cue-fixes.svelte';
  import { settled } from '../ui/settled.svelte';
  import type { QualitySession } from './quality-session.svelte';
  import type { QualityRequest } from '../client';
  import {
    changeLanguageWords,
    type LanguageWordChange,
    type TextOperation,
    type QualityView,
  } from '../client';
  import { qualityRules, timingFamily, sceneCoverage } from './quality-display';
  const t = $derived(interfaceText().getFixedT(null, 'findings'));
  let {
    session,
    selected = null,
    fixes,
    onfixcue,
    onreviewcue,
    blockFix = false,
    onfixtiming,
    ongroups,
    groupConflict = false,
    documentLoaded = true,
    disabled,
    onnavigate,
    onlanguage,
  }: {
    session: QualitySession;
    selected?: number | null;
    fixes?: CueFixes;
    onfixcue?: () => void;
    onreviewcue?: (rule: Finding['rule'], cueId: number) => void;
    blockFix?: boolean;
    onfixtiming?: () => void;
    ongroups?: (id?: number) => void;
    groupConflict?: boolean;
    documentLoaded?: boolean;
    disabled: boolean;
    onnavigate: (id: string, origin: HTMLButtonElement) => void;
    onlanguage: (operation: TextOperation) => void;
  } = $props();
  const view = $derived(session.displayedList ?? session.view);
  const limitations = $derived(
    view ? profileLimitations(view.profile, interfaceText()) : [],
  );
  const summary = $derived(
    view?.profileHash ? t('findings', { count: view.findingsCount }) : '',
  );
  const counts = $derived.by(() => {
    if (!view?.profileHash) return '';
    const result =
      session.rule || session.severity
        ? t('match', { count: view.filteredCount }) +
          ' · ' +
          interfaceText().t('start:cues', { count: view.filteredCues })
        : t('affected', { count: view.affectedCues });
    return view.scenePendingCues > 0
      ? result + ' · ' + t('pending', { count: view.scenePendingCues })
      : result;
  });
  const updating = settled(() => session.listStale);
  let findings: HTMLDivElement;
  let detailsOpen = $state(false);
  let details = $state<HTMLDetailsElement>();
  type Finding = QualityView['findings'][number];
  function findingKey(f: Finding) {
    return JSON.stringify([
      f.cueId,
      f.rule,
      f.relatedCueId,
      f.language?.start,
      f.language?.end,
    ]);
  }
  const findingRows = $derived.by(() => {
    const occurrences: Record<string, number> = {};
    return (view?.findings ?? []).map((finding) => {
      const identity = findingKey(finding);
      const occurrence = occurrences[identity] ?? 0;
      occurrences[identity] = occurrence + 1;
      return { finding, key: identity + '/' + occurrence };
    });
  });
  let followed = $state<{
    key: string;
    cueIndex: number;
    generation: number;
  } | null>(null);
  function inspect(finding: Finding, key: string, button: HTMLButtonElement) {
    if (!view) return;
    followed = {
      key,
      cueIndex: finding.cueIndex,
      generation: view.key.generation,
    };
    onnavigate(finding.cueId, button);
  }
  onMount(() => {
    const stop = () => {
      session.followRequest = null;
    };
    document.addEventListener('pointerdown', stop, true);
    document.addEventListener('keydown', stop, true);
    return () => {
      stop();
      document.removeEventListener('pointerdown', stop, true);
      document.removeEventListener('keydown', stop, true);
    };
  });
  $effect(() => {
    const request = session.followRequest;
    if (!request) return;
    if (
      blockFix ||
      selected !== request.selectedCue ||
      session.rule !== request.rule ||
      session.severity !== request.severity ||
      !findings?.getClientRects().length ||
      (view &&
        (view.key.generation !== request.generation ||
          view.key.revision > request.revision))
    ) {
      session.followRequest = null;
      return;
    }
    if (
      !usable ||
      session.stale ||
      !view ||
      view.key.revision !== request.revision ||
      (view.offset !== session.offset && session.offset < view.filteredCount)
    )
      return;
    const page = Math.floor(view.offset / 100);
    const finalPage = Math.max(0, Math.ceil(view.filteredCount / 100) - 1);
    const retained =
      followed?.generation === request.generation &&
      followed.cueIndex === request.cueIndex
        ? findingRows.findIndex((row) => row.key === followed?.key)
        : -1;
    let target;
    if (request.takeFirst) target = findingRows[0];
    else if (retained >= 0) {
      target = findingRows[retained + 1];
      if (!target) {
        // Continue the exact inspected finding's order across the page edge.
        const nextPage = page < finalPage ? page + 1 : 0;
        if (nextPage !== page) {
          session.followRequest = { ...request, takeFirst: true };
          session.offset = nextPage * 100;
          return;
        }
        target = findingRows[0];
      }
    } else {
      // The checker publishes findings in file order. Find the first page
      // whose last cue reaches the origin, including when the old finding
      // disappeared or the review was opened directly from a later cue.
      target = findingRows.find(
        (row) => row.finding.cueIndex >= request.cueIndex,
      );
      let first = request.firstPage;
      let last = Math.min(request.lastPage ?? finalPage, finalPage);
      if (!target && page < last) first = page + 1;
      else if (target === findingRows[0] && page > first) last = page;
      else first = last = page;
      const nextPage = Math.floor((first + last) / 2);
      if (nextPage !== page) {
        session.followRequest = {
          ...request,
          firstPage: first,
          lastPage: last,
        };
        session.offset = nextPage * 100;
        return;
      }
      if (!target && page > 0) {
        session.followRequest = { ...request, takeFirst: true };
        session.offset = 0;
        return;
      }
      target ??= findingRows[0];
    }
    session.followRequest = null;
    if (!target) return;
    const button = findings.querySelector<HTMLButtonElement>(
      `button[data-nav-key="${CSS.escape('issue-' + target.key)}"]`,
    );
    if (button) {
      button.scrollIntoView({ block: 'nearest' });
      inspect(target.finding, target.key, button);
    }
  });
  $effect.pre(() => {
    // Read old row geometry immediately before publishing the replacement page.
    const page = view;
    if (!page || !findings) return;
    const scroll = findings;
    if (scroll.scrollTop === 0) return;
    // A successful filter with no rows has no old cue to anchor to.
    if (!page.filteredCount && scroll.querySelector('.finding')) {
      scroll.scrollTop = 0;
      return;
    }
    const bounds = scroll.getBoundingClientRect();
    const rows = () =>
      Array.from(findings.querySelectorAll<HTMLElement>('.finding'));
    const visible = rows().filter((row) => {
      const box = row.getBoundingClientRect();
      return box.top < bounds.bottom && box.bottom > bounds.top;
    });
    const anchor =
      visible.find((row) => row.dataset.key === followed?.key) ?? visible[0];
    if (!anchor) return;
    const offset = anchor.getBoundingClientRect().top - bounds.top;
    const index = Number(anchor.dataset.index);
    let current = true;
    void tick().then(() => {
      if (!current || !scroll.isConnected) return;
      const list = rows();
      const next =
        list.find((row) => row.dataset.key === anchor.dataset.key) ??
        list.reduce<HTMLElement | undefined>((nearest, row) => {
          if (!nearest) return row;
          const distance = Number(row.dataset.index) - index;
          const best = Number(nearest.dataset.index) - index;
          return Math.abs(distance) < Math.abs(best) ||
            (Math.abs(distance) === Math.abs(best) && distance >= 0 && best < 0)
            ? row
            : nearest;
        }, undefined);
      if (next)
        scroll.scrollTop +=
          next.getBoundingClientRect().top -
          scroll.getBoundingClientRect().top -
          offset;
    });
    return () => {
      current = false;
    };
  });
  const usable = $derived(
    view === session.view &&
      !!view?.profileHash &&
      !session.listStale &&
      !disabled,
  );
  let wordPending = $state(false);
  let wordError = $state<{
    key: QualityView['key'];
    message: string;
    detail: string;
  } | null>(null);
  const wordAlert = $derived(
    !session.error &&
      wordError &&
      wordError.key.epoch === view?.key.epoch &&
      wordError.key.generation === view.key.generation &&
      wordError.key.revision === view.key.revision
      ? wordError
      : null,
  );
  const error = $derived(session.error || wordAlert?.message);
  const detail = $derived(wordAlert?.detail || session.detail);
  function wordFailure(cause: unknown) {
    switch ((cause as Partial<WordFailure> | null)?.kind) {
      case 'stale':
        return t('wordsStale');
      case 'notReady':
        return t('wordsNotReady');
      case 'invalidList':
        return t('wordsInvalid');
      case 'storage':
        return t('wordsStorage');
      default:
        return t('wordsUnavailable');
    }
  }
  async function wordChange(change: LanguageWordChange) {
    if (!view || !usable || wordPending) return;
    wordPending = true;
    wordError = null;
    const key = view.key;
    try {
      await changeLanguageWords(key.epoch, change);
      session.restart();
    } catch (e) {
      wordError = {
        key,
        message: wordFailure(e),
        detail: diagnosticDetail(e),
      };
    } finally {
      wordPending = false;
    }
  }
  function review(finding: QualityView['findings'][number]) {
    const d = finding.language;
    if (!usable || !d || d.manualReason) return;
    const target = {
      cueIndex: finding.cueIndex,
      start: d.start,
      end: d.end,
      original: d.word,
    };
    onlanguage(
      d.replacement === null
        ? { kind: 'languageSuggestions', ...target }
        : { kind: 'languageCorrection', ...target, replacement: d.replacement },
    );
  }
</script>

<section class="problems" aria-label={t('region')}>
  <header>
    <div
      class="status-slot"
      data-summary={summary || t('open')}
      data-failure={t('failed')}
    >
      {#if view?.languageCoverage?.enabled}
        <!-- Keep the largest translated retry message in the same grid cell
             so an unsuccessful dictionary write cannot push findings down. -->
        {#each [t('wordsStorage'), t('wordsStale'), t('wordsInvalid'), t('wordsNotReady'), t('wordsUnavailable')] as message, i (i)}
          <span aria-hidden="true" class="reserve">{message}</span>
        {/each}
      {/if}
      {#if error}<span
          role="alert"
          title={detail ? error + ' · ' + detail : error}>{error}</span
        >
      {:else}<span role="status"
          >{!documentLoaded
            ? t('open')
            : session.paused
              ? t('paused')
              : !view?.profileHash && session.view?.phase === 'checking'
                ? t('checking')
                : updating.showUpdating
                  ? t('updating')
                  : summary || t('waiting')}</span
        >
      {/if}
    </div>
    {#if ongroups && groupConflict}
      {@const name = interfaceText().t(
        groupConflict ? 'issues:conflict' : 'issues:timingGroups',
      )}
      <button
        onclick={() => ongroups()}
        disabled={disabled || blockFix || !documentLoaded}
        aria-label={name}
        title={name}
        class:warn={groupConflict}
      >
        <span>{interfaceText().t('issues:timingGroups')}</span>
        <svg aria-hidden="true" viewBox="0 0 20 20"
          ><path d="M1 4h11v4H1zM7 12h12v4H7z" /></svg
        >
      </button>
    {/if}
    {#if onfixtiming && view?.timingFindingsCount}<button
        disabled={!usable}
        data-review-timing
        title={t('timing')}
        aria-label={t('timing')}
        onclick={onfixtiming}
        ><span>{t('timing')}</span><svg aria-hidden="true" viewBox="0 0 20 20"
          ><circle cx="10" cy="10" r="8" /><path d="M10 5v5l4 2" /></svg
        ></button
      >{/if}
    <button
      onclick={() => {
        wordError = null;
        session.restart();
      }}
      aria-label={t('again')}
      title={t('again')}
      disabled={disabled || !documentLoaded}
      ><span>{t('again')}</span><svg aria-hidden="true" viewBox="0 0 20 20"
        ><path d="M17 8a7 7 0 1 0 0 5M17 2v6h-6" /></svg
      ></button
    >
    <button
      onclick={() => session.pause()}
      disabled={session.paused || disabled || !documentLoaded}
      aria-label={t('pause')}
      title={t('pause')}
      ><span>{t('pause')}</span><svg aria-hidden="true" viewBox="0 0 20 20"
        ><path stroke-width="3" d="M7 3v14M13 3v14" /></svg
      ></button
    >
  </header>
  <div class="filters">
    <label
      ><span>{t('rule')}</span>
      <select
        aria-label={t('filterRule')}
        title={session.rule
          ? interfaceText().t(`issues:${session.rule}`)
          : t('allRules')}
        value={session.rule ?? ''}
        onchange={(e) => {
          session.rule = (e.currentTarget.value ||
            null) as QualityRequest['rule'];
          session.offset = 0;
        }}
      >
        <option value="">{t('allRules')}</option
        >{#each qualityRules as rule (rule.id)}<option value={rule.id}
            >{interfaceText().t(`issues:${rule.id}`)}</option
          >{/each}
      </select></label
    >
    <label
      ><span>{t('severity')}</span>
      <select
        aria-label={t('filterSeverity')}
        title={t(session.severity ?? 'all')}
        value={session.severity ?? ''}
        onchange={(e) => {
          session.severity = (e.currentTarget.value ||
            null) as QualityRequest['severity'];
          session.offset = 0;
        }}
        ><option value="">{t('all')}</option><option value="violation"
          >{t('violation')}</option
        ><option value="advisory">{t('advisory')}</option></select
      ></label
    >
    <button
      disabled={!usable || session.stale || !view?.previousCue}
      data-nav-key="previousCue"
      onclick={(event) =>
        view?.previousCue && onnavigate(view.previousCue, event.currentTarget)}
      aria-label={t('previous', { shortcut: '⇧F4' })}
      title={t('previous', { shortcut: '⇧F4' })}
      ><span>{t('previous', { shortcut: '⇧F4' })}</span></button
    >
    <button
      disabled={!usable || session.stale || !view?.nextCue}
      data-nav-key="nextCue"
      onclick={(event) =>
        view?.nextCue && onnavigate(view.nextCue, event.currentTarget)}
      aria-label={t('next', { shortcut: 'F4' })}
      title={t('next', { shortcut: 'F4' })}
      ><span>{t('next', { shortcut: 'F4' })}</span></button
    >
  </div>
  {#if view?.profileHash}
    <div class="result-summary">
      <span title={counts}>{counts}</span>
      {#if limitations.length}
        <button
          title={limitations.join(' · ')}
          onclick={() => {
            if (!details) return;
            details.open = true;
            findings.scrollTop +=
              details.getBoundingClientRect().top -
              findings.getBoundingClientRect().top;
            details.querySelector('summary')?.focus({ preventScroll: true });
          }}>{t('partial')}</button
        >
      {/if}
    </div>
  {/if}
  <div class="findings" bind:this={findings} aria-busy={updating.showUpdating}>
    {#if view?.profileHash && !view.filteredCount}<p class="empty">
        {t(limitations.length ? 'partialEmpty' : 'empty')}
      </p>{/if}
    {#if view}<details bind:this={details} bind:open={detailsOpen}>
        <summary>{t('details')}</summary>
        {#if detailsOpen && (session.rule || session.severity || view.scenePendingCues)}
          <p class="policy">{counts}</p>
        {/if}
        <p class="policy">
          {profileName(view.profile, interfaceText())} · {t('withIssues', {
            count: view.affectedCues,
          })}
        </p>
        <p class="policy">
          {sceneCoverage(
            view.sceneCoverage,
            view.sceneSnapshot,
            interfaceText(),
          )}
          <OlderSceneScan />
        </p>
        {#if view.languageCoverage?.enabled}
          <p class="policy">
            {t(
              view.profile.languageTools?.dictionary === 'fr'
                ? 'french'
                : 'american',
            )} ·
            {t('checked', { count: view.languageCoverage.checkedWords })} ·
            {t('skipped', {
              words: t('word', { count: view.languageCoverage.skippedWords }),
              cues: interfaceText().t('start:cues', {
                count: view.languageCoverage.skippedCues,
              }),
            })}{view.languageCoverage.personalized
              ? ' · ' + t('personal')
              : ''}.
          </p>
          <button
            disabled={!usable}
            aria-disabled={!usable || wordPending}
            onclick={() => void wordChange({ kind: 'clearIgnored' })}
            >{t('clear')}</button
          >
        {/if}
        {#if limitations.length}<p>
            {t('limits')}
          </p>
          <ul>
            {#each limitations as text, index (index)}<li>
                {text}
              </li>{/each}
          </ul>
        {/if}
      </details>{/if}
    {#if view?.profileHash}
      {#each findingRows as { finding, key } (key)}
        <div
          class="finding"
          aria-busy={updating.showUpdating &&
            (session.checkingCue(Number(finding.cueId)) ||
              (finding.relatedCueId !== null &&
                session.checkingCue(Number(finding.relatedCueId))))}
          data-key={key}
          data-index={finding.cueIndex}
          aria-current={String(selected) === finding.cueId ? 'true' : undefined}
        >
          <button
            {disabled}
            class="primary"
            data-inspected={followed?.key === key &&
            followed.generation === view.key.generation &&
            String(selected) === finding.cueId
              ? ''
              : undefined}
            data-nav-key={'issue-' + key}
            onclick={(event) => inspect(finding, key, event.currentTarget)}
            >{t('cue', {
              number: finding.cueIndex + 1,
              rule: interfaceText().t(`issues:${finding.rule}`),
            })}</button
          >
          <span>{t(finding.severity)}</span>
          <small>{findingSummary(finding, interfaceText())}</small>
          <details class="evidence">
            <summary>{t('evidence')}</summary>
            <span
              >{t('measurement', {
                severity: t(`level_${finding.severity}`),
                value:
                  finding.measured === null
                    ? t('unavailable')
                    : finding.measured,
                expected: expectedText(finding, interfaceText()),
              })}</span
            >
            <p>{explanationText(finding, interfaceText())}</p>
          </details>
          {#if finding.rule === 'overlap' && ongroups}
            <button
              disabled={!usable || blockFix}
              onclick={() => ongroups(Number(finding.cueId))}
              >{interfaceText().t('issues:overlapGroups')}</button
            >
          {/if}
          {#if finding.relatedCueId}<button
              {disabled}
              data-nav-key={'related-' + key}
              onclick={(event) =>
                onnavigate(finding.relatedCueId!, event.currentTarget)}
              >{t('related')}</button
            >{/if}

          {#if followed?.key === key && followed.generation === view.key.generation && String(selected) === finding.cueId}
            {#if onreviewcue && timingFamily(finding.rule)}
              <button
                disabled={!usable || session.stale || blockFix}
                onclick={() =>
                  onreviewcue?.(finding.rule, Number(finding.cueId))}
                >{t('review')}</button
              >
            {/if}
            {#if fixes?.plan?.cueId === finding.cueId && onfixcue && fixes.count}
              <span>{fixSummary(fixes.plan, interfaceText())}</span>
              <button
                disabled={!usable ||
                  session.stale ||
                  !fixes.canApply ||
                  blockFix}
                title={fixSummary(fixes.plan, interfaceText()) +
                  '. ' +
                  t('apply')}
                onclick={onfixcue}>{t('fix', { count: fixes.count })}</button
              >
            {:else if fixes?.plan?.cueId === finding.cueId && !finding.language}
              <small>{t('manual')}</small>
            {/if}
          {/if}
          {#if finding.language}
            <span>{t('quoted', { word: finding.language.word })}</span>
            {#if finding.language.manualReason}<small
                >{manualText(finding, interfaceText())}</small
              >
            {:else}<button
                disabled={!usable || wordPending}
                onclick={() => review(finding)}
                >{finding.rule === 'spelling'
                  ? t('suggest')
                  : t('correction')}</button
              >{/if}
            {#if finding.rule === 'spelling'}
              <button
                disabled={!usable}
                aria-disabled={!usable || wordPending}
                onclick={() =>
                  void wordChange({
                    kind: 'ignore',
                    language: view.profile.languageTools?.dictionary ?? 'en-US',
                    word: finding.language!.word,
                  })}>{t('ignore')}</button
              >
              <button
                disabled={!usable}
                aria-disabled={!usable || wordPending}
                onclick={() =>
                  void wordChange({
                    kind: 'remember',
                    language: view.profile.languageTools?.dictionary ?? 'en-US',
                    word: finding.language!.word,
                  })}>{t('add')}</button
              >
            {/if}
          {/if}
        </div>
      {/each}
    {/if}
    {#if view && view.filteredCount > 100}<div class="paging">
        <button
          disabled={!usable || !view.offset}
          onclick={() => (session.offset = Math.max(0, view.offset - 100))}
          >{t('prevPage')}</button
        >
        <span
          >{t('page', {
            first: view.offset + 1,
            last: Math.min(view.offset + 100, view.filteredCount),
            total: view.filteredCount,
          })}</span
        >
        <button
          disabled={!usable || view.offset + 100 >= view.filteredCount}
          onclick={() => (session.offset = view.offset + 100)}
          >{t('nextPage')}</button
        >
      </div>{/if}
  </div>
</section>

<style>
  details ul {
    padding-inline-start: 1.4em;
  }
  details li + li {
    margin-block-start: 0.4em;
  }
  .problems {
    overflow-wrap: anywhere;
    display: flex;
    flex-direction: column;
    height: 100%;
    box-sizing: border-box;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
    padding: 1px 6px;
    border-left: 1px solid var(--line);
    background: var(--surface-raised);
    font-size: 12px;
  }
  header,
  .filters,
  .paging {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    flex: none;
    gap: 2px 4px;
  }

  .result-summary {
    display: flex;
    flex: none;
    align-items: baseline;
    gap: 8px;
    font-size: 11px;
  }
  .result-summary span {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .result-summary button {
    flex: none;
    border: 0;
    padding: 0;
    background: transparent;
    color: var(--text);
    font: inherit;
    text-decoration: underline;
  }

  .status-slot {
    flex: 1 1 0;
    position: relative;
    display: grid;
    min-width: 0;
  }
  .status-slot::after,
  .status-slot span,
  .status-slot::before {
    grid-area: 1 / 1;
  }
  .status-slot::after {
    content: attr(data-failure);
    visibility: hidden;
  }
  .status-slot .reserve {
    visibility: hidden;
  }
  .status-slot::before {
    content: attr(data-summary);
    visibility: hidden;
  }
  .empty {
    margin: 0;
  }
  .policy {
    margin: 6px 0;
    color: var(--text-muted);
  }
  details {
    margin-block: 0;
  }
  .findings {
    margin-top: 2px;
    flex: 1;
    min-height: 0;
    overflow: auto;
    overflow-anchor: none;
  }
  .finding {
    position: relative;
    isolation: isolate;
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 4px 8px;
    border-top: 1px solid var(--line);
    padding-block: 5px;
  }
  .primary::after {
    content: '';
    position: absolute;
    inset: 0;
  }
  .finding .evidence,
  .finding button:not(.primary) {
    position: relative;
    z-index: 1;
  }
  .finding[aria-busy='true'] {
    opacity: 0.6;
  }
  .finding[aria-current='true'] {
    background: var(--accent-soft);
  }
  .finding small {
    flex-basis: 100%;
    color: var(--text-muted);
  }
  header button,
  .filters button,
  .filters select {
    padding: 2px 4px;
    font-size: 11px;
  }
  .filters select {
    min-width: 0;
    width: 100%;
    /* WebKit's native field padding can consume most of a result row at
       larger text sizes. Keep the text size and bound the extra padding. */
    max-height: max(28px, 1.875em);
  }
  .filters label {
    flex: 1 1 100px;
    display: flex;
    align-items: center;
    gap: 3px;
    min-width: 0;
  }
  .filters [data-nav-key] span {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .filters [data-nav-key='previousCue']::before {
    content: '‹';
  }
  .filters [data-nav-key='nextCue']::before {
    content: '›';
  }
  .filters [data-nav-key] {
    min-width: 24px;
  }
  summary {
    cursor: pointer;
  }
  .status-slot [role='alert'] {
    position: absolute;
    inset: 0;
    overflow: auto;
    white-space: normal;
    text-overflow: clip;
  }
  [role='alert'] {
    color: var(--err);
  }
  button {
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  header button.warn {
    color: var(--accent);
  }
  header svg {
    display: none;
    fill: none;
    stroke: currentColor;
    stroke-width: 1.8;
    width: 16px;
    height: 16px;
  }
  @container (max-width: 660px) {
    header button svg {
      display: block;
    }
    header button span,
    .filters label span {
      display: none;
    }
    .filters label:first-child {
      flex-grow: 2;
    }
  }
</style>
