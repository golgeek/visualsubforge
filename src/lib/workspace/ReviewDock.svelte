<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  const timing = $derived(interfaceText().getFixedT(null, 'timing'));
  const t = $derived(interfaceText().getFixedT(null, 'repair'));
  import { onMount, tick, type Snippet } from 'svelte';
  import type { WorkspaceView } from './workspace-view.svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import type { CueTableView } from '../cues/cue-table-view.svelte';
  import type { TimingPreview } from '../timing/review-preview';
  import type { TimingFixOptions } from '../client';
  import ReviewTiming from '../timing/ReviewTiming.svelte';
  import StatisticsPanel from '../quality/StatisticsPanel.svelte';
  import type { WorkspaceActivity } from '../workspace/workspace-activity.svelte';
  import { TimingReviewSelection } from '../timing/timing-review-selection.svelte';
  type Navigate = (id: string, origin: HTMLButtonElement) => void;
  let {
    activity,
    view,
    options,
    onoptions,
    issueCount,
    subtitles,
    tableView,
    mediaSession,
    context,
    sceneKey,
    previewIds,
    enabled,
    navigating,
    issues,
    changes,
    onclose,
    onpreview,
    onaccepted,
    onnavigate,
  }: {
    activity: WorkspaceActivity;
    view: WorkspaceView;
    options: TimingFixOptions;
    onoptions: (o: TimingFixOptions) => void;
    issueCount: number;
    subtitles: DocumentSession;
    tableView: CueTableView;
    mediaSession: () => number;
    context: () => string;
    sceneKey: () => string;
    previewIds: () => readonly number[];
    enabled: () => boolean;
    navigating: () => boolean;
    issues: Snippet<[Navigate]>;
    changes: Snippet;
    onclose: () => void;
    onpreview: (value: TimingPreview | null) => void;
    onaccepted: () => void;
    onnavigate: (id: string, inspect?: boolean) => Promise<boolean>;
  } = $props();
  let panel: HTMLElement;
  let focusRequest: AbortController | undefined;
  function preserveDraftFocus(event: MouseEvent) {
    // Blur can commit and disable or replace the link before its click fires.
    if (
      event.button === 0 &&
      subtitles.dirty &&
      event.target instanceof Element &&
      event.target.closest('button[data-nav-key]')
    )
      event.preventDefault();
  }
  function beginFocusRequest() {
    focusRequest?.abort();
    const request = new AbortController();
    focusRequest = request;
    const stop = () => request.abort();
    const options = { capture: true, signal: request.signal };
    document.addEventListener('pointerdown', stop, options);
    document.addEventListener('keydown', stop, options);
    return request;
  }
  const navigate: Navigate = async (id, button) => {
    const request = beginFocusRequest();
    const selected = await onnavigate(id, view.reviewTab !== 'statistics');
    await tick();
    if (request.signal.aborted) return;
    if (!selected || subtitles.dirty) {
      request.abort();
      return;
    }
    const key = button.dataset.navKey!;
    const selector = `button[data-nav-key="${CSS.escape(key)}"]:enabled`;
    const restore = () => {
      const replacement = panel.querySelector<HTMLButtonElement>(selector);
      if (!replacement || replacement.closest('[inert], [hidden]'))
        return false;
      replacement.focus({ preventScroll: true });
      request.abort();
      return true;
    };
    if (restore()) return;
    // A new accepted revision can replace the button until the fresh report arrives.
    panel
      .querySelector<HTMLButtonElement>('nav button[aria-pressed=true]')
      ?.focus({ preventScroll: true });
    const observer = new MutationObserver(restore);
    request.signal.addEventListener('abort', () => observer.disconnect(), {
      once: true,
    });
    observer.observe(panel, {
      subtree: true,
      childList: true,
      attributes: true,
      attributeFilter: ['inert', 'disabled'],
    });
  };
  onMount(() => {
    const launcher =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    panel.addEventListener('mousedown', preserveDraftFocus);
    return () => {
      focusRequest?.abort();
      panel.removeEventListener('mousedown', preserveDraftFocus);
      view.timingSelection = new TimingReviewSelection();
      if (launcher?.isConnected && !launcher.matches(':disabled'))
        launcher.focus({ preventScroll: true });
    };
  });
  const busy = $derived(view.reviewBusy);
  let scope = $state<'all' | 'selected' | 'filtered'>('all');
  async function backToIssues() {
    if (busy || !enabled()) return;
    const request = beginFocusRequest();
    try {
      const cue = view.returnCue;
      if (
        cue?.id != null &&
        cue.generation === subtitles.snapshot.generation &&
        cue.id !== subtitles.selected &&
        subtitles.snapshot.cues.some((row) => row.id === cue.id) &&
        !(await onnavigate(String(cue.id)))
      )
        return;
      if (!view.reviewingFixes || !panel.isConnected) return;
      view.openReview('issues');
      await tick();
      if (request.signal.aborted || subtitles.dirty) return;
      const anchor =
        panel.querySelector<HTMLButtonElement>(
          '.finding .primary[data-inspected]',
        ) ??
        panel.querySelector<HTMLButtonElement>(
          '.finding[aria-current=true] .primary',
        ) ??
        panel.querySelector<HTMLButtonElement>('[data-review-timing]');
      anchor?.focus({ preventScroll: true });
    } finally {
      request.abort();
    }
  }

  const scopeIds = () => {
    const active = view.reviewingFixes ? view.fixScope : scope;
    if (active === 'all') return null;
    if (active === 'current')
      return subtitles.selected === null ? [] : [subtitles.selected];
    if (active === 'selected') return [...subtitles.selectedIds];
    return tableView.filteredScopeIds;
  };
  $effect.pre(() => {
    // A statistics scope or the finding browser cannot invalidate repair choices.
    if (!view.reviewingFixes) return;
    const key = JSON.stringify([
      subtitles.snapshot.generation,
      subtitles.snapshot.revision,
      mediaSession(),
      scopeIds(),
      context(),
      view.families,
      options,
    ]);
    if (view.timingSelection.selectionKey !== key)
      view.timingSelection = new TimingReviewSelection(key);
  });
  const tabs = ['issues', 'statistics', 'changes'] as const;
  const summary = $derived.by(() => {
    const priority = t(options.priority);
    const edge = t(options.sceneEdges);
    const ms = options.startToleranceMs;
    return ms
      ? t('summary', { priority, edge, ms })
      : t('fixed', { priority, edge });
  });
</script>

<aside bind:this={panel} class="review-dock" aria-label={t('panel')}>
  <header>
    {#if view.reviewingFixes}
      <button
        data-nav-key="back-to-issues"
        data-variant="quiet"
        title={t('back')}
        aria-label={t('back')}
        disabled={busy || !enabled()}
        onclick={backToIssues}
      >
        <span>{t('back')}</span>
      </button>
    {:else}
      <strong>{t('review')}</strong>
    {/if}
    <nav aria-label={t('tools')}>
      {#each tabs as tab (tab)}<button
          disabled={busy ||
            (tab === 'issues' && view.reviewingFixes && !enabled())}
          data-nav-key={tab === 'issues' && view.reviewingFixes
            ? 'issues-tab-back'
            : undefined}
          aria-pressed={view.reviewTab === tab}
          onclick={() =>
            tab === 'issues' && view.reviewingFixes
              ? void backToIssues()
              : view.openReview(tab)}
        >
          {tab === 'issues' ? t('issues', { total: issueCount }) : t(tab)}
        </button>{/each}
    </nav>
    <button
      data-variant="quiet"
      disabled={busy}
      aria-label={t('closePanel')}
      title={t('closePanel')}
      onclick={onclose}
    >
      <span>{timing('close')}</span>
    </button>
  </header>
  {#snippet controls()}
    <div class="review-options">
      {#if view.reviewTab === 'statistics' || view.reviewingFixes}<label
          class="scope"
        >
          {timing('scope')}
          <select
            disabled={busy}
            aria-label={timing('scopeLabel')}
            onchange={(event) => {
              if (view.reviewingFixes)
                view.fixScope = event.currentTarget
                  .value as typeof view.fixScope;
              else scope = event.currentTarget.value as typeof scope;
            }}
            value={view.reviewingFixes ? view.fixScope : scope}
          >
            <option value="all">{timing('all')}</option><option
              value="selected"
            >
              {timing('selected')}
            </option><option value="filtered">
              {timing('filtered')}
            </option>{#if view.reviewingFixes}<option value="current">
                {timing('current')}
              </option>{/if}
          </select>
        </label>{/if}
      {#if view.reviewingFixes}<button
          class="policy-button"
          data-variant="quiet"
          aria-expanded={view.policyOpen}
          onclick={() => (view.policyOpen = !view.policyOpen)}
        >
          {summary}
        </button>{/if}
    </div>
  {/snippet}
  {#if !view.reviewingFixes && view.reviewTab === 'statistics'}{@render controls()}{/if}
  <div
    class={[
      'body',
      {
        'document-panel':
          view.reviewTab === 'changes' || view.reviewTab === 'statistics',
      },
    ]}
  >
    {#if view.reviewTab === 'issues'}
      <div class="issue-browser" hidden={view.reviewingFixes}>
        {@render issues(navigate)}
      </div>
    {/if}
    {#if view.reviewTab === 'changes'}{@render changes()}
    {:else if view.reviewTab === 'statistics'}<StatisticsPanel
        {subtitles}
        {mediaSession}
        context={() => `${context()}/${sceneKey()}`}
        {scopeIds}
        enabled={() => enabled() || navigating()}
        {onclose}
        onnavigate={navigate}
      />
    {:else if view.reviewingFixes}<ReviewTiming
        {controls}
        {activity}
        {sceneKey}
        previewEnabled={() => enabled() || navigating()}
        {view}
        {subtitles}
        {mediaSession}
        {context}
        {scopeIds}
        {previewIds}
        {options}
        {onoptions}
        onnavigate={navigate}
        onbusy={(v) => (view.reviewBusy = v)}
        {enabled}
        {onpreview}
        {onaccepted}
      />{/if}
  </div>
</aside>

<style>
  .review-dock {
    container-type: inline-size;
    flex: 0 0 var(--review-stacked, var(--review-size, 42%));
    overflow: hidden;
    min-width: 0;
    min-height: 0;
    display: flex;
    flex-direction: column;
    border-left: 1px solid var(--line);
    background: var(--surface-panel);
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 6px;
    padding: 3px 6px;
  }
  nav {
    display: flex;
    gap: 2px;
    flex-wrap: wrap;
    padding: 0;
    border-bottom: 1px solid var(--line);
    min-width: 0;
    flex: 1;
  }
  button {
    white-space: normal;
    overflow-wrap: normal;
    hyphens: manual;
    min-width: 0;
  }
  nav button {
    flex: 1 1 auto;
    min-width: min-content;
    padding: 3px 2px;
    font-size: 11px;
  }
  nav button[aria-pressed='true'] {
    color: var(--accent);
    background: var(--accent-soft);
  }
  .review-options {
    display: flex;
    gap: 8px;
    padding: 2px 5px;
  }
  .scope {
    flex: 1 1 150px;
    min-width: min(100%, 20em);
    display: flex;
    justify-content: space-between;
    align-items: center;
    gap: 8px;
    padding: 0;
    font-size: 11px;
  }
  select {
    min-width: 90px;
    flex: 1;
    width: auto;
  }
  .body {
    overflow: hidden;
    min-height: 0;
    flex: 1;
  }
  .issue-browser {
    height: 100%;
  }
  .document-panel > :global(section) {
    height: 100%;
    overflow-y: auto;
  }
  header,
  .review-options {
    flex: none;
    flex-wrap: wrap;
  }
  .policy-button {
    min-width: 0;
    flex: 1 1 100%;
    margin-inline-start: auto;
    white-space: normal;
    text-align: end;
  }
  @container (max-width: 500px) {
    header {
      justify-content: flex-start;
      gap: 4px;
      padding-block: 2px;
    }
    header > button span,
    header strong {
      display: none;
    }
    header > button {
      padding: 2px 5px;
    }
    header > button[data-nav-key]::before {
      content: '←';
      font-size: 18px;
    }
    header > button:not([data-nav-key])::before {
      content: '×';
      font-size: 18px;
    }
    nav {
      padding: 0;
      border: 0;
    }
    nav button {
      /* Keep two translated lines and leave room for the timing policy
         and Apply row in a short dock with enlarged interface text. */
      flex-basis: 0;
      line-height: 1.15;
      min-height: 24px;
      padding-block: 1px;
    }
    nav button:first-child {
      flex-grow: 2;
    }
    .policy-button {
      margin-inline-start: 0;
      text-align: left;
    }
  }
</style>
