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
  import type { IssueReview } from './issue-review.svelte';
  import {
    alternativeNumbers,
    changedCueNumbers,
    checkerSources,
    selectionCounts,
    withDependencies,
  } from './issue-selection';
  import ProposalChanges from './ProposalChanges.svelte';
  import {
    type Cue,
    type QualityRequest,
    type TimingFixOptions,
    changeLanguageWords,
    type LanguageWordChange,
    type TextOperation,
    type QualityView,
  } from '../client';
  import { qualityRules, timingFamily, sceneCoverage } from './quality-display';
  const t = $derived(interfaceText().getFixedT(null, 'findings'));
  function checkerAdvice(
    advice: import('../client').IssuePlanView['failures'][number]['advice'],
  ) {
    switch (advice) {
      case 'readingSpeed':
        return interfaceText().t('plugins:provideRs');
      case 'scenes':
        return interfaceText().t('plugins:scanScenes');
      case 'cursor':
        return t('checker_cursor');
      case 'timeout':
        return t('checker_timeout');
      case 'limit':
        return t('checker_limit');
      case 'preview':
        return t('checker_preview');
      default:
        return t('checker_check');
    }
  }
  let {
    session,
    batch,
    cues = [],
    policy,
    onapply,
    onedit,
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
    batch?: IssueReview;
    cues?: readonly Cue[];
    policy?: TimingFixOptions;
    onapply?: (ids: string[], origin: number | null) => Promise<void>;
    onedit?: () => void;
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
  const projection = $derived(batch?.projection);
  const waiting = $derived(batch?.waitingForProjection);
  let height = $state(0);
  let width = $state(0);
  let toolsOpen = $state(false);
  // Narrow docks wrap the scope and filters onto extra lines. Collapse
  // earlier to keep a full result visible beside the tools.
  const compact = $derived(
    !!batch &&
      documentLoaded &&
      height > 0 &&
      height < (width < 500 ? 250 : 215),
  );
  const activeFilters = $derived(
    [
      session.rule,
      session.severity,
      batch?.source,
      batch?.fixable,
      batch?.timing,
    ].filter(Boolean).length,
  );
  const numbers = $derived(
    new Map(cues.map((cue, i) => [String(cue.id), i + 1])),
  );
  const raw = $derived(session.displayedList ?? session.view);
  const offset = $derived(
    projection
      ? Math.min(
          batch!.page,
          Math.max(0, Math.ceil(projection.findings.length / 100) - 1),
        ) * 100
      : (raw?.offset ?? 0),
  );
  const total = $derived(
    waiting ? 0 : (projection?.findings.length ?? raw?.filteredCount ?? 0),
  );
  const sources = $derived(checkerSources(batch?.plan.view?.findings ?? []));
  const view = $derived(raw);
  function go(offset: number) {
    if (projection && batch) batch.page = Math.floor(offset / 100);
    else session.offset = offset;
  }
  function changedFilter() {
    session.offset = 0;
    if (batch) batch.page = 0;
  }
  const selectedFixes = $derived(batch?.selectedIds ?? []);
  const proposalError = $derived(
    batch?.plan.error ||
      (selectedFixes.length ? batch?.plan.validationError : ''),
  );
  let proposalWarning: HTMLDivElement | undefined = $state();
  const eligible = $derived([...(projection?.eligible.values() ?? [])]);
  const eligibleCount = $derived(
    eligible.filter((p) => batch?.selected.has(p.id)).length,
  );
  const timing = $derived(interfaceText().getFixedT(null, 'timing'));
  const usable = $derived(
    view === session.view &&
      !!view?.profileHash &&
      !session.listStale &&
      !disabled,
  );
  const applying = $derived(
    disabled ||
      blockFix ||
      !usable ||
      session.stale ||
      session.paused ||
      !projection ||
      batch?.plan.accepting ||
      batch?.plan.pending,
  );
  let validation = $state.raw<{ before: number; after: number } | null>(null);
  let previewPage = $state(0);
  let savedTop = 0;
  $effect.pre(() => {
    const ids = selectedFixes;
    const plan = batch?.plan;
    validation = null;
    if (!plan?.view || !ids.length) return;
    let current = true;
    const timer = setTimeout(
      () =>
        void plan.preview(ids).then((result) => {
          if (current) validation = result;
        }),
      80,
    );
    return () => {
      current = false;
      clearTimeout(timer);
    };
  });
  const previewStart = $derived(
    Math.max(
      0,
      Math.min(previewPage, Math.ceil(selectedFixes.length / 20) - 1),
    ) * 20,
  );
  const action = $derived(
    batch?.scope === 'selected' || batch?.scope === 'current'
      ? 'applySelected'
      : batch?.scope === 'filtered' || batch?.filteredList
        ? 'applyFiltered'
        : 'applyAll',
  );
  const all = $derived.by(() => {
    if (!batch || !projection) return [];
    return projection.findings.map((row) => ({
      id: row.id,
      plugin: row.plugin,
      finding: row.native ?? {
        cueId: row.plugin!.cueId,
        cueIndex: (numbers.get(row.plugin!.cueId) ?? 1) - 1,
        relatedCueId: null,
        language: null,
        rule: null,
        severity: row.plugin!.severity,
      },
    }));
  });
  type Row = (typeof all)[number];
  async function visit(index: number) {
    if (!all.length || !projection) return;
    const i = (index + all.length) % all.length;
    const current = projection;
    go(Math.floor(i / 100) * 100);
    await tick();
    if (current !== projection || !findings?.isConnected) return;
    const row = findingRows[i % 100];
    if (!row) return;
    const button = findings.querySelector<HTMLButtonElement>(
      `button[data-nav-key="${CSS.escape('issue-' + row.key)}"]`,
    );
    if (button) {
      button.scrollIntoView({ block: 'nearest' });
      inspect(row.finding, row.key, button);
    }
  }
  function apply(ids: string[], origin: number | null) {
    if (!ids.length || applying || ids.some((id) => !batch?.selected.has(id)))
      return;
    if (compact) toolsOpen = false;
    void onapply?.(ids, origin);
  }
  const changes = $derived(selectionCounts(projection, batch?.selected));
  const manuals = $derived(
    new Map((batch?.plan.view?.manual ?? []).map((item) => [item.index, item])),
  );

  const limitations = $derived(
    view ? profileLimitations(view.profile, interfaceText()) : [],
  );
  const summary = $derived(
    batch?.plan.pending
      ? t('planning')
      : projection
        ? t('ready', { count: selectedFixes.length })
        : view?.profileHash
          ? t('findings', { count: view.findingsCount })
          : '',
  );
  const counts = $derived.by(() => {
    if (waiting || !view?.profileHash) return '';
    const result = projection
      ? [
          batch?.filteredList || batch?.scope !== 'all'
            ? t('match', { count: total })
            : '',
          t('affected', { count: projection.affected.size }),
        ]
          .filter(Boolean)
          .join(' · ')
      : session.rule || session.severity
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
    if (waiting) return [];
    const occurrences: Record<string, number> = {};
    const rows: Row[] = projection
      ? all.slice(offset, offset + 100)
      : (view?.findings ?? []).map((finding) => ({
          id: '',
          plugin: null,
          finding,
        }));
    return rows.map(({ finding, id, plugin }) => {
      const identity = finding.rule
        ? findingKey(finding)
        : JSON.stringify([finding.cueId, plugin?.sourceKey, plugin?.message]);
      const occurrence = occurrences[identity] ?? 0;
      occurrences[identity] = occurrence + 1;
      return {
        finding,
        plugin,
        proposals: projection?.byFinding.get(id) ?? [],
        key: identity + '/' + occurrence,
      };
    });
  });
  // A single checker group can be referenced by every row of this page.
  // Build its number ranges only once, even with thousands of linked cues.
  const linkedNumbers = $derived.by(() => {
    const groups = new Set(
      findingRows.flatMap((row) =>
        row.proposals.filter((p) => p.changes.length > 1),
      ),
    );
    return new Map(
      [...groups].map((p) => [p.id, changedCueNumbers(p, numbers)]),
    );
  });
  let followed = $state<{
    key: string;
    cueIndex: number;
    generation: number;
  } | null>(null);
  function inspect(
    finding: Pick<Finding, 'cueId' | 'cueIndex'>,
    key: string,
    button: HTMLButtonElement,
  ) {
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
      batch?.plan.pending ||
      (!projection &&
        view.offset !== session.offset &&
        session.offset < view.filteredCount)
    )
      return;
    if (projection) {
      session.followRequest = null;
      if (batch) batch.show = false;
      const next = all.findIndex(
        (row) => row.finding.cueIndex >= request.cueIndex,
      );
      if (next >= 0 || all.length) void visit(Math.max(0, next));
      return;
    }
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
    void findingRows;
    if (!page || !findings) return;
    const scroll = findings;
    if (scroll.scrollTop === 0) return;
    // A successful filter with no rows has no old cue to anchor to.
    if (!total && scroll.querySelector('.finding')) {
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

<section
  class={['problems', { compact }]}
  bind:clientHeight={height}
  bind:clientWidth={width}
  aria-label={t('region')}
>
  <header>
    <div
      class="status-slot"
      data-summary={summary || t('open')}
      data-failure={t('failed')}
    >
      <!-- At enlarged type a translated status can wrap as suggestions
           start or stop. Keep Pause and Check again under the pointer. -->
      {#each [t('paused'), t('planning'), t( 'ready', { count: 0 } )] as message, i (i)}
        <span aria-hidden="true" class="reserve" data-status={message}></span>
      {/each}
      {#if view?.languageCoverage?.enabled}
        <!-- Keep the largest translated retry message in the same grid cell
             so an unsuccessful dictionary write cannot push findings down. -->
        {#each [t('wordsStorage'), t('wordsStale'), t('wordsInvalid'), t('wordsNotReady'), t('wordsUnavailable')] as message, i (i)}
          <span aria-hidden="true" class="reserve">{message}</span>
        {/each}
      {/if}
      {#if error}<span
          role="alert"
          title={detail ? error + ' · ' + detail : error}
        >
          {error}
        </span>
      {:else}<span role="status">
          {!documentLoaded
            ? t('open')
            : session.paused
              ? t('paused')
              : !view?.profileHash && session.view?.phase === 'checking'
                ? t('checking')
                : updating.showUpdating
                  ? t('updating')
                  : summary || t('waiting')}
        </span>
      {/if}
    </div>
    {#if compact}
      <!-- Keep navigation and pause under the pointer while a check
           transitions between failed, pending and paused. -->
      <div
        role="alert"
        class={['compact-error', { inactive: !proposalError || toolsOpen }]}
      >
        <button
          class="warn"
          disabled={!proposalError || toolsOpen}
          title={proposalError + ' · ' + t('verify')}
          aria-label={proposalError}
          onclick={async () => {
            toolsOpen = true;
            await tick();
            proposalWarning?.focus();
          }}
        >
          ⚠
        </button>
      </div>
      <button
        class="filters-toggle"
        aria-expanded={toolsOpen}
        title={t('filterTools')}
        onclick={() => (toolsOpen = !toolsOpen)}
      >
        {toolsOpen ? t('list') : t('filters')}{!toolsOpen && activeFilters
          ? ' · ' + activeFilters
          : ''}
      </button>
    {/if}
    {#if ongroups && groupConflict}
      {const name = $derived(
        interfaceText().t(
          groupConflict ? 'issues:conflict' : 'issues:timingGroups',
        ),
      )}
      <button
        onclick={() => ongroups()}
        disabled={disabled || blockFix || !documentLoaded}
        aria-label={name}
        title={name}
        class={{ warn: groupConflict }}
      >
        <span>{interfaceText().t('issues:timingGroups')}</span>
        <svg aria-hidden="true" viewBox="0 0 20 20">
          <path d="M1 4h11v4H1zM7 12h12v4H7z" />
        </svg>
      </button>
    {/if}
    {#if onfixtiming && (batch?.timing || view?.timingFindingsCount)}<button
        {disabled}
        data-review-timing
        title={t('timing')}
        aria-label={t('timing')}
        onclick={onfixtiming}
      >
        <span>{t('timing')}</span><svg aria-hidden="true" viewBox="0 0 20 20">
          <circle cx="10" cy="10" r="8" /><path d="M10 5v5l4 2" />
        </svg>
      </button>{/if}
    <button
      onclick={() => {
        wordError = null;
        session.restart();
      }}
      aria-label={t('again')}
      title={t('again')}
      disabled={disabled || !documentLoaded}
    >
      <span>{t('again')}</span><svg aria-hidden="true" viewBox="0 0 20 20">
        <path d="M17 8a7 7 0 1 0 0 5M17 2v6h-6" />
      </svg>
    </button>
    <button
      onclick={() => session.pause()}
      disabled={session.paused || disabled || !documentLoaded}
      aria-label={t('pause')}
      title={t('pause')}
    >
      <span>{t('pause')}</span><svg aria-hidden="true" viewBox="0 0 20 20">
        <path stroke-width="3" d="M7 3v14M13 3v14" />
      </svg>
    </button>
    {#if batch && documentLoaded}
      <div class="primary-actions">
        <select
          aria-label={t('scopeLabel')}
          value={batch.scope}
          onchange={(e) => {
            batch!.scope = e.currentTarget.value as IssueReview['scope'];
            changedFilter();
          }}
        >
          <option value="all">{timing('all')}</option>
          <option value="selected">{t('scopeSelected')}</option>
          <option value="filtered">{timing('filtered')}</option>
          <option value="current">{timing('current')}</option>
        </select>
        <button
          class="apply-all"
          data-filtered={t('applyFiltered', { total: selectedFixes.length })}
          disabled={applying || !selectedFixes.length || !validation}
          onclick={() => apply(selectedFixes, selected)}
        >
          <bdi>{t(action, { total: selectedFixes.length })}</bdi>
        </button>
      </div>
    {/if}
  </header>
  <div class={['tools', { collapsed: compact && !toolsOpen }]}>
    <div class="filters">
      <label>
        <span>{t('rule')}</span>
        <select
          aria-label={t('filterRule')}
          title={session.rule
            ? interfaceText().t(`issues:${session.rule}`)
            : t('allRules')}
          value={session.rule ?? ''}
          onchange={(e) => {
            session.rule = (e.currentTarget.value ||
              null) as QualityRequest['rule'];
            changedFilter();
          }}
        >
          <option value="">
            {t('allRules')}
          </option>{#each qualityRules as rule (rule.id)}<option
              value={rule.id}
            >
              {interfaceText().t(`issues:${rule.id}`)}
            </option>{/each}
        </select>
      </label>
      <label>
        <span>{t('severity')}</span>
        <select
          aria-label={t('filterSeverity')}
          title={t(session.severity ?? 'all')}
          value={session.severity ?? ''}
          onchange={(e) => {
            session.severity = (e.currentTarget.value ||
              null) as QualityRequest['severity'];
            changedFilter();
          }}
        >
          <option value="">{t('all')}</option><option value="violation">
            {t('violation')}
          </option><option value="advisory">{t('advisory')}</option>
        </select>
      </label>
      {#if batch}
        <label>
          <span>{t('source')}</span>
          <select
            aria-label={t('source')}
            value={batch.source}
            onchange={(e) => {
              batch!.source = e.currentTarget.value;
              changedFilter();
            }}
          >
            <option value="">{t('allSources')}</option><option value="builtIn">
              {t('builtIn')}
            </option><option value="plugins">{t('plugins')}</option>
            {#each sources as [key, label] (key)}
              <option value={key}>{label}</option>
            {/each}
            {#if batch.source.startsWith('checker:') && !sources.has(batch.source)}
              <option disabled value={batch.source}>
                {t('checkerNoResults')}
              </option>
            {/if}
          </select>
        </label>
      {/if}
    </div>
    <div class="options">
      {#if batch}
        <label>
          <input
            type="checkbox"
            checked={batch.fixable}
            onchange={(e) => {
              batch!.fixable = e.currentTarget.checked;
              changedFilter();
            }}
          />{t('fixable')}
        </label>
        {#if batch.timing}
          <span>
            {batch.timing === 'all'
              ? t('timingOnly')
              : interfaceText().t(
                  batch.timing === 'gap'
                    ? 'repair:gaps'
                    : batch.timing === 'duration'
                      ? 'repair:speed'
                      : 'repair:shots',
                )}
          </span>
        {/if}
        {#if batch.filteredList}<button onclick={() => batch?.reset()}>
            {t('reset')}
          </button>{/if}
      {/if}
      <button
        disabled={!usable ||
          session.stale ||
          waiting ||
          !(projection ? total : view?.previousCue)}
        data-nav-key="previousCue"
        onclick={(event) => {
          const id = projection ? batch?.neighbour(true) : view?.previousCue;
          if (id) onnavigate(id, event.currentTarget);
        }}
        aria-label={t('previous', { shortcut: '⇧F4' })}
        title={t('previous', { shortcut: '⇧F4' })}
      >
        <span>{t('previous', { shortcut: '⇧F4' })}</span>
      </button>
      <button
        disabled={!usable ||
          session.stale ||
          waiting ||
          !(projection ? total : view?.nextCue)}
        data-nav-key="nextCue"
        onclick={(event) => {
          const id = projection ? batch?.neighbour(false) : view?.nextCue;
          if (id) onnavigate(id, event.currentTarget);
        }}
        aria-label={t('next', { shortcut: 'F4' })}
        title={t('next', { shortcut: 'F4' })}
      >
        <span>{t('next', { shortcut: 'F4' })}</span>
      </button>
    </div>
    {#if view?.profileHash}
      <div class="result-summary">
        <span title={counts}>{counts}</span>
        {#if limitations.length}
          <button
            title={limitations.join(' · ')}
            onclick={async () => {
              if (!details) return;
              if (compact && toolsOpen) {
                toolsOpen = false;
                await tick();
                if (!details) return;
              }
              details.open = true;
              findings.scrollTop +=
                details.getBoundingClientRect().top -
                findings.getBoundingClientRect().top;
              details.querySelector('summary')?.focus({ preventScroll: true });
            }}
          >
            {t('partial')}
          </button>
        {/if}
      </div>
    {/if}
    {#if batch && documentLoaded}
      <div class="options">
        <label>
          <input
            type="checkbox"
            checked={!!eligible.length && eligibleCount === eligible.length}
            indeterminate={!!eligibleCount && eligibleCount !== eligible.length}
            disabled={disabled || !eligible.length}
            onchange={(e) => batch?.toggle(eligible, e.currentTarget.checked)}
          />{t('eligible')}
        </label>
        <button
          disabled={!batch.show && (!projection || !selectedFixes.length)}
          aria-expanded={batch.show}
          onclick={() => {
            if (compact) toolsOpen = false;
            batch!.show = !batch!.show;
            previewPage = 0;
            if (batch!.show) {
              savedTop = findings.scrollTop;
              findings.scrollTop = 0;
            } else
              void tick().then(() => {
                if (findings) findings.scrollTop = savedTop;
              });
          }}
        >
          {t(batch.show ? 'hide' : 'show')}
        </button>
      </div>
      {#if proposalError}
        <div
          role="alert"
          tabindex="-1"
          bind:this={proposalWarning}
          title={batch.plan.detail}
        >
          {proposalError}
          {t('verify')}
        </div>
      {/if}
    {/if}
  </div>
  <div
    class={['findings', { covered: compact && toolsOpen }]}
    bind:this={findings}
    aria-busy={updating.showUpdating}
  >
    {#if batch && projection}
      <small class="breakdown">
        {t('timeFix')}
        {changes.timing} · {t('textFix')}
        {changes.text} · {t('pluginFix')}
        {changes.plugin} · {t('manualCount', {
          total: changes.manual,
        })}
      </small>
      {#if blockFix}<div>{interfaceText().t('timing:dirty')}</div>{/if}
      {#each batch.plan.view?.failures ?? [] as failure, i (i)}
        <div role="alert">
          {t('pluginFailure', {
            source: failure.source,
            message: checkerAdvice(failure.advice),
          })}
          <button {disabled} onclick={() => session.restart()}>
            {t('again')}
          </button>
          {#if failure.message}<details>
              <summary>{t('checkerDetails')}</summary><bdi>
                {failure.message}
              </bdi>
            </details>{/if}
        </div>
      {/each}
      {#if batch.show}
        <section class="preview" aria-label={t('previewTitle')}>
          <strong>{t('previewTitle')}</strong>
          {#if validation}<span> · {t('remaining', validation)}</span>{/if}
          {#if policy && changes.timing}
            {const repair = $derived(interfaceText().getFixedT(null, 'repair'))}
            <p class="policy">
              {repair(policy.priority)} · {repair('starts')}
              {policy.startToleranceMs} ms · {repair('edges')}
              {repair(policy.sceneEdges)}
            </p>
          {/if}
          {#if !selectedFixes.length}<p>{interfaceText().t('repair:choose')}</p>
          {:else if !validation}<p>
              {batch.plan.validationError || t('checking')}
            </p>
          {:else}
            {#each selectedFixes.slice(previewStart, previewStart + 20) as id (id)}
              <ProposalChanges
                proposal={projection.byId.get(id)!}
                {numbers}
                {onnavigate}
              />
            {/each}
            {#if selectedFixes.length > 20}
              <button disabled={!previewStart} onclick={() => previewPage--}>
                {t('prevPage')}
              </button>
              {t('previewPage', {
                first: previewStart + 1,
                last: Math.min(previewStart + 20, selectedFixes.length),
                total: selectedFixes.length,
              })}
              <button
                disabled={previewStart + 20 >= selectedFixes.length}
                onclick={() => previewPage++}
              >
                {t('nextPage')}
              </button>
            {/if}
          {/if}
        </section>
      {/if}
    {/if}
    {#if view?.profileHash && !waiting && !total}<p class="empty">
        {t(limitations.length ? 'partialEmpty' : 'empty')}
      </p>{/if}
    {#snippet checkDetails()}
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
            >
              {t('clear')}
            </button>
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
    {/snippet}
    {#if !compact}{@render checkDetails()}{/if}
    {#if view?.profileHash}
      {#each findingRows as { finding, key, plugin, proposals }, index (key)}
        {const expanded = $derived(
          followed?.key === key &&
            followed.generation === view.key.generation &&
            String(selected) === finding.cueId,
        )}
        {const label = $derived(
          t('cue', {
            number: finding.cueIndex + 1,
            rule:
              plugin?.source ??
              (finding.rule && interfaceText().exists(`issues:${finding.rule}`)
                ? interfaceText().t(`issues:${finding.rule}`)
                : t('manualReview')),
          }),
        )}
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
          {#each proposals as p (p.id)}
            {#if batch && projection?.visible.has(p.id)}
              <input
                type="checkbox"
                aria-label={t('include', { label })}
                checked={batch.selected.has(p.id)}
                disabled={disabled || session.paused}
                onchange={(e) => batch?.toggle([p], e.currentTarget.checked)}
              />
            {/if}
          {/each}
          <button
            {disabled}
            aria-label={label}
            aria-expanded={expanded}
            class="primary"
            data-inspected={followed?.key === key &&
            followed.generation === view.key.generation &&
            String(selected) === finding.cueId
              ? ''
              : undefined}
            data-nav-key={'issue-' + key}
            onclick={(event) => {
              if (expanded && projection) followed = null;
              else inspect(finding, key, event.currentTarget);
            }}
          >
            {label}
          </button>
          <span>{t(finding.severity)}</span>
          {#if projection && !proposals.length}<span>
              {t('manualReview')}
            </span>{/if}
          {#each proposals as p (p.id)}
            {#if p.changes.length > 1}<span>
                {t('group', {
                  total: p.changes.length,
                  cues: linkedNumbers.get(p.id),
                })}
              </span>{:else if p.changes[0] && p.changes[0].cueId !== finding.cueId}
              <span>
                {t('otherCue', {
                  number: numbers.get(p.changes[0].cueId) ?? '—',
                })}
              </span>
            {/if}
            {#if projection?.visible.has(p.id) && p.conflictsWith.length}
              <small>{t('chooseAlternative')}</small>
            {/if}
            {#if !projection?.visible.has(p.id) && (p.reason === 'eligible' || p.reason === 'decision')}
              <small>{t('outsideScope')}</small>
            {:else if p.reason !== 'eligible' && !(p.reason === 'decision' && p.conflictsWith.length)}
              <small>{t(p.reason)}</small>
            {/if}
          {/each}
          {#if expanded && projection && batch}
            {#each proposals as p (p.id)}
              {#each p.dependsOn as id (id)}<small>
                  {t('needs', {
                    number:
                      numbers.get(
                        projection.byId.get(id)?.changes[0]?.cueId ?? '',
                      ) ?? '—',
                  })}
                </small>{/each}
              {#if p.conflictsWith.length}
                <small>
                  {t('alternative', {
                    number: alternativeNumbers(p, projection, numbers),
                  })}
                </small>
              {/if}
              <ProposalChanges proposal={p} {numbers} {onnavigate} />
              {#if projection.visible.has(p.id)}
                {const ids = $derived(
                  withDependencies(p.id, projection.visible),
                )}
                <button
                  disabled={applying ||
                    !ids.every((id) => batch?.selected.has(id))}
                  onclick={() => apply(ids, Number(finding.cueId))}
                >
                  {t('nextFix')}
                </button>
              {/if}
            {/each}
            {const manual = $derived(manuals.get(finding.cueIndex))}
            {#if manual && finding.rule && manual.rules.includes(finding.rule)}
              <small>
                {t(
                  cues[finding.cueIndex]?.assignment?.locked
                    ? 'lockedTiming'
                    : 'manualTiming',
                )}
                {#if manual.blockingCue}{t('checkNeighbour', {
                    number: manual.blockingCue,
                  })}{/if}
              </small>
            {/if}
            <button {disabled} onclick={onedit}>{t('edit')}</button>
            <button
              {disabled}
              onclick={() => {
                batch?.toggle(proposals, false);
                void visit(offset + index + 1);
              }}
            >
              {t('skip')}
            </button>
          {/if}
          {#if plugin}<small>{plugin.message}</small>
          {:else if finding.rule}
            {const advice = $derived(findingSummary(finding, interfaceText()))}
            <small>{advice}</small>
            {#if !projection || expanded}
              {const reason = $derived(
                explanationText(finding, interfaceText()),
              )}
              <details class="evidence">
                <summary>{t('evidence')}</summary>
                <span>
                  {t('measurement', {
                    severity: t(`level_${finding.severity}`),
                    value:
                      finding.measured === null
                        ? t('unavailable')
                        : finding.measured,
                    expected: expectedText(finding, interfaceText()),
                  })}
                </span>
                {#if reason !== advice}<p>{reason}</p>{/if}
              </details>
            {/if}
            {#if finding.rule === 'overlap' && ongroups}
              <button
                disabled={!usable || blockFix}
                onclick={() => ongroups(Number(finding.cueId))}
              >
                {interfaceText().t('issues:overlapGroups')}
              </button>
            {/if}
            {#if finding.relatedCueId}<button
                {disabled}
                data-nav-key={'related-' + key}
                onclick={(event) =>
                  onnavigate(finding.relatedCueId!, event.currentTarget)}
              >
                {t('related')}
              </button>{/if}

            {#if followed?.key === key && followed.generation === view.key.generation && String(selected) === finding.cueId}
              {#if onreviewcue && timingFamily(finding.rule)}
                <button
                  disabled={!usable || session.stale || blockFix}
                  onclick={() =>
                    onreviewcue?.(finding.rule, Number(finding.cueId))}
                >
                  {t('review')}
                </button>
              {/if}
              {#if !projection && !batch?.plan.pending && !batch?.filteredList && (!batch || batch.scope === 'all') && fixes?.plan?.cueId === finding.cueId && onfixcue && fixes.count}
                <span>{fixSummary(fixes.plan, interfaceText())}</span>
                <button
                  disabled={!usable ||
                    session.stale ||
                    !fixes.canApply ||
                    blockFix}
                  title={fixSummary(fixes.plan, interfaceText()) +
                    '. ' +
                    t('apply')}
                  onclick={onfixcue}
                >
                  {t('fix', { count: fixes.count })}
                </button>
              {:else if !projection && fixes?.plan?.cueId === finding.cueId && !finding.language}
                <small>{t('manual')}</small>
              {/if}
            {/if}
            {#if finding.language}
              <span>{t('quoted', { word: finding.language.word })}</span>
              {#if finding.language.manualReason}<small>
                  {manualText(finding, interfaceText())}
                </small>
              {:else}<button
                  disabled={!usable || wordPending}
                  onclick={() => review(finding)}
                >
                  {finding.rule === 'spelling' ? t('suggest') : t('correction')}
                </button>{/if}
              {#if finding.rule === 'spelling'}
                <button
                  disabled={!usable}
                  aria-disabled={!usable || wordPending}
                  onclick={() =>
                    void wordChange({
                      kind: 'ignore',
                      language:
                        view.profile.languageTools?.dictionary ?? 'en-US',
                      word: finding.language!.word,
                    })}
                >
                  {t('ignore')}
                </button>
                <button
                  disabled={!usable}
                  aria-disabled={!usable || wordPending}
                  onclick={() =>
                    void wordChange({
                      kind: 'remember',
                      language:
                        view.profile.languageTools?.dictionary ?? 'en-US',
                      word: finding.language!.word,
                    })}
                >
                  {t('add')}
                </button>
              {/if}
            {/if}
          {/if}
        </div>
      {/each}
    {/if}
    {#if compact}{@render checkDetails()}{/if}
    {#if view && total > 100}<div class="paging">
        <button
          disabled={!usable || !offset}
          onclick={() => go(Math.max(0, offset - 100))}
        >
          {t('prevPage')}
        </button>
        <span>
          {t('page', {
            first: offset + 1,
            last: Math.min(offset + 100, total),
            total: total,
          })}
        </span>
        <button
          disabled={!usable || offset + 100 >= total}
          onclick={() => go(offset + 100)}
        >
          {t('nextPage')}
        </button>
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
    overflow-wrap: normal;
    display: flex;
    flex-direction: column;
    height: 100%;
    box-sizing: border-box;
    min-width: 0;
    min-height: 0;
    overflow: auto;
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
    flex: 1 1 9em;
    position: relative;
    display: grid;
    /* Measure every reserved status at the alert's actual width, even
       when a translated word is wider than the remaining header space. */
    grid-template-columns: minmax(0, 1fr);
    overflow-wrap: anywhere;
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
  .reserve[data-status]::before {
    content: attr(data-status);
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
    flex: 1 0 min(30%, 96px);
    min-height: 38px;
    overflow-wrap: anywhere;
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
  .finding input,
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
    font-size: inherit;
    line-height: 1.4;
    flex-basis: 100%;
    color: var(--text-muted);
  }
  header button,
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
    flex: 1 1 9em;
    flex-direction: column;
    display: flex;
    align-items: stretch;
    gap: 3px;
    min-width: 0;
  }
  .options [data-nav-key] span {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  .options [data-nav-key='previousCue']::before {
    content: '←';
  }
  .options [data-nav-key='nextCue']::before {
    content: '→';
  }
  .options [data-nav-key] {
    min-width: 24px;
    min-height: 23px;
    font-weight: 700;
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
  @container (max-width: 820px) {
    header button svg {
      display: block;
    }
    header button span {
      display: none;
    }
    .filters label:first-child {
      flex-grow: 1.2;
    }
  }
  .tools {
    display: flex;
    flex-wrap: wrap;
    align-content: start;

    flex: 0 1 auto;
    min-height: 0;
    overflow: auto;
    scrollbar-gutter: stable;
  }

  .filters {
    flex: 1 1 100%;
  }
  .tools .options {
    flex: 1 1 auto;
    padding-inline-end: 4px;
  }
  header {
    padding-block: 1px;
  }
  header .primary-actions {
    flex: 1 1 19em;
  }

  .tools .result-summary {
    order: 1;
    flex: 1 1 auto;
    min-width: 0;
    padding-inline: 4px;
    align-items: center;
  }
  .options,
  .primary-actions {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 3px 8px;
    padding-block: 2px;
  }

  .primary-actions select {
    flex: 1;
    min-width: min(100%, 10em);
    width: 0;
  }
  .options label {
    display: flex;
    align-items: center;
    gap: 4px;
    margin-right: auto;
  }
  .options button,
  .primary-actions button,
  .primary-actions select {
    font-size: inherit;
    padding: 3px 5px;
    overflow-wrap: normal;
  }
  .apply-all {
    display: grid;
    align-items: center;
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    color: var(--text);
    background: var(--accent-soft);
    border-color: var(--accent);
  }
  /* Changing the filter must not move the commit target or scope field. */
  .apply-all::before,
  .apply-all bdi {
    grid-area: 1 / 1;
  }
  .apply-all::before {
    content: attr(data-filtered);
    visibility: hidden;
  }
  .result-summary {
    flex-wrap: wrap;
    gap: 2px 6px;
  }

  .preview {
    border-block: 1px solid var(--line);
    padding-block: 6px;
    margin-block: 6px;
  }
  .breakdown {
    color: var(--text-muted);
    font-size: 11px;
  }
  .compact .breakdown,
  .tools.collapsed .filters,
  .tools.collapsed .options > :not([data-nav-key]) {
    display: none;
  }
  /* Keep the scroll box alive while filters are open so an empty result
     resets the previous page position before returning to the list. */
  .findings.covered {
    visibility: hidden;
    flex: none;
    height: 0;
    min-height: 0;
  }
  .compact-error.inactive {
    visibility: hidden;
  }
  .compact .tools:not(.collapsed) {
    flex: 1;
    min-height: 38px;
  }
  .tools.collapsed {
    flex: none;
    scrollbar-gutter: auto;
  }
  .tools.collapsed .options {
    flex: none;
    gap: 4px;
  }
  .tools.collapsed .result-summary {
    flex: 1;
    min-width: 0;
  }
  .compact .status-slot {
    flex-basis: 7em;
  }
  .filters-toggle {
    font-size: inherit;
  }
  .compact .finding {
    padding-block: 2px;
    gap: 2px 4px;
  }
  .compact .finding .primary {
    flex: 1 1 11em;
  }
  @container (max-width: 500px) {
    /* Wrap long labels beside the checkbox, never below it on a row of
       their own. Keep the affected count within reach on a narrow dock. */
    .finding .primary {
      flex: 1 1 11em;
    }
    .problems:not(.compact) .findings {
      flex-basis: min(24%, 78px);
    }
  }
  .compact .primary-actions select {
    min-width: min(100%, 9em);
  }
  .tools.collapsed [role='alert'] {
    display: none;
  }
  .compact-error button {
    font-size: inherit;
  }
  .finding .primary {
    font-weight: 600;
    background: transparent;
    border: none;
    padding: 3px;
    text-align: start;
    min-width: 0;
  }
  .finding .primary::before {
    content: '▸ ';
    color: var(--accent);
  }
  .finding .primary[aria-expanded='true']::before {
    content: '▾ ';
  }
  .finding .evidence {
    font-size: 11px;
    color: var(--text-muted);
  }

  .options [data-nav-key] {
    font-size: 16px;
    padding-block: 0;
  }
</style>
