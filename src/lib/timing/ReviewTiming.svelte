<script lang="ts">
  import { diagnosticDetail } from '../ui/error-message';
  import { interfaceText } from '../i18n/interface.svelte';
  const timing = $derived(interfaceText().getFixedT(null, 'timing'));
  const t = $derived(interfaceText().getFixedT(null, 'repair'));
  import {
    provisionalScenes,
    sceneCoverage,
    sceneSnapshotKey,
  } from '../quality/quality-display';
  import OlderSceneScan from '../timeline/OlderSceneScan.svelte';
  import { settled } from '../ui/settled.svelte';
  import { onMount, tick, untrack } from 'svelte';
  import {
    timingFixView,
    type TimingFixOptions,
    type TimingFixInput,
    type TimingFixView,
  } from '../client';
  import type { DocumentSession } from '../document/document-session.svelte';
  import type { WorkspaceView } from '../workspace/workspace-view.svelte';
  import { TimingFixSession } from './timing-fix-session.svelte';
  import { timingGhosts, type TimingPreview } from './review-preview';
  import type { WorkspaceActivity } from '../workspace/workspace-activity.svelte';
  let {
    activity,
    controls,
    view,
    subtitles,
    mediaSession,
    scopeIds,
    previewIds,
    context,
    sceneKey,
    enabled,
    options,
    previewEnabled,
    onoptions,
    onbusy,
    onpreview,
    onaccepted,
    onnavigate,
  }: {
    activity: WorkspaceActivity;
    controls?: import('svelte').Snippet;
    view: WorkspaceView;
    subtitles: DocumentSession;
    mediaSession: () => number;
    scopeIds: () => number[] | null;
    previewIds: () => readonly number[];
    context: () => string;
    sceneKey: () => string;
    enabled: () => boolean;
    options: TimingFixOptions;
    previewEnabled: () => boolean;
    onoptions: (o: TimingFixOptions) => void;
    onbusy: (v: boolean) => void;
    onpreview: (v: TimingPreview | null) => void;
    onaccepted: () => void;
    onnavigate: (id: string, origin: HTMLButtonElement) => void;
  } = $props();
  const reviewId = $props.id();
  const familyKeys = ['gaps', 'speed', 'shots'] as const;
  const choices = $derived(view.timingSelection);
  let manualPage = $state.raw<TimingFixView | null>(null);
  let manualError = $state<string | null>(null);
  const input = (): TimingFixInput => ({
    options: { ...options },
    families: { ...view.families },
    scope: scopeIds(),
    toggled: choices.toggled,
    toggledAgainst: choices.toggled.length ? choices.sceneSnapshot : null,
    omitTrades: false,
  });
  const session = untrack(
    () =>
      new TimingFixSession(subtitles, mediaSession, input, {
        activity,
        retainDisplay: true,
        enabled,
        previewEnabled,
        selection: () => null,
        pageKey: () => choices.selectionKey,
        initialOffset: () => choices.changesOffset,
        context,
        previewIds,
      }),
  );
  const previewError = $derived(
    session.error ||
      (manualError !== null
        ? timing('failed')
        : session.view?.phase === 'stale'
          ? timing('stale')
          : ''),
  );
  // Checkbox actions replay against the defaults in one Rust publication.
  // Full can finish between a click and the next preview, ahead of scene polling.
  const changedDefaults = $derived(session.changedDefaults);
  const current = $derived(
    !changedDefaults && session.current && session.view?.phase === 'reviewing'
      ? session.view
      : null,
  );
  const documentKey = $derived(
    JSON.stringify([subtitles.snapshot.generation, mediaSession(), context()]),
  );
  let scroll: HTMLDivElement;
  function rows() {
    return Array.from(scroll.querySelectorAll<HTMLElement>('[data-anchor]'));
  }
  function keepScroll() {
    if (!scroll || !current) return;
    const top = scroll.getBoundingClientRect().top;
    const list = rows();
    const row = list.find((el) => el.getBoundingClientRect().bottom > top);
    choices.anchor =
      row && scroll.scrollTop > 0
        ? {
            key: row.dataset.anchor!,
            index: Number(row.dataset.index),
            offset: row.getBoundingClientRect().top - top,
          }
        : null;
  }
  function restoreAnchor() {
    const anchor = choices.anchor;
    if (!anchor || !scroll) return;
    const list = rows();
    const row =
      list.find((el) => el.dataset.anchor === anchor.key) ??
      list.reduce<HTMLElement | undefined>(
        (nearest, el) =>
          !nearest ||
          Math.abs(Number(el.dataset.index) - anchor.index) <
            Math.abs(Number(nearest.dataset.index) - anchor.index)
            ? el
            : nearest,
        undefined,
      );
    if (row)
      scroll.scrollTop +=
        row.getBoundingClientRect().top -
        scroll.getBoundingClientRect().top -
        anchor.offset;
  }
  const pageId = $derived(current?.id ?? null);
  const changesOffset = $derived(current?.offset ?? null);
  // Reads can return a fresh view of the same immutable proposal. Restoring on
  // every reply can replay the old anchor before a user's scroll event arrives.
  $effect(() => {
    if (pageId !== null && changesOffset !== null) {
      choices.changesOffset = changesOffset;
      void tick().then(restoreAnchor);
    }
  });
  const result = $derived(
    changedDefaults ? null : (current ?? session.displayed?.view),
  );
  const newerEvidence = $derived(
    !!sceneKey() &&
      !!current &&
      sceneKey() !== sceneSnapshotKey(current.sceneSnapshot),
  );
  const updating = $derived(!current || session.accepting);
  function refreshSceneReview() {
    choices.toggled = [];
    choices.sceneSnapshot = null;
    session.retry();
  }
  const visual = settled(() => updating || !session.preview);
  const coverage = $derived(result?.coverage);
  const provisional = $derived(provisionalScenes(coverage));
  const linkedChanges = $derived.by(() => {
    if (!current?.selectionError || !current.selectionConflicts.length)
      return '';
    // A unit on this page may also name a coupled endpoint. Other pages
    // only supply the zero-based anchor of each conflicting change.
    const labels = new Map(
      current.rows.map((row) => [row.unit.index, row.cueLabel]),
    );
    const cues = current.selectionConflicts.map(
      (index) => labels.get(index) ?? String(index + 1),
    );
    return timing('linkedChanges', { cues: cues.join(', ') });
  });
  const unavailable = $derived(coverage === 'noMedia');
  $effect(() => {
    const id = pageId,
      offset = choices.manualOffset,
      key = documentKey;
    let current = true;
    if (manualKey !== key) manualPage = null;
    manualKey = key;
    manualError = null;
    if (id !== null)
      void timingFixView(id, offset, 100, 'manual').then(
        (v) => {
          if (current) {
            manualPage = v;
            void tick().then(restoreAnchor);
          }
        },
        (e) => {
          if (current) manualError = diagnosticDetail(e);
        },
      );
    return () => {
      current = false;
    };
  });
  let manualKey = '';

  function toggle(index: number) {
    keepScroll();
    if (!current) return;
    choices.sceneSnapshot = current.sceneSnapshot;
    choices.toggled = [...choices.toggled, index];
  }
  function untickTrades() {
    keepScroll();
    if (!current) return;
    choices.sceneSnapshot = current.sceneSnapshot;
    choices.toggled = [
      ...choices.toggled,
      ...(result?.withoutTradesToggles ?? []),
    ];
  }
  function setPolicy(patch: Partial<TimingFixOptions>) {
    onoptions({ ...options, ...patch });
  }
  $effect(() => {
    const busy = !session.canClose;
    untrack(() => onbusy(busy));
  });
  $effect(() => {
    const last = session.displayed;
    const preview =
      !changedDefaults && last?.preview
        ? {
            document: last.document,
            retained: { session: last.session, context: last.context },
            ghosts: timingGhosts(last.preview).map((ghost) => ({
              ...ghost,
              updating: visual.showUpdating,
            })),
          }
        : null;
    untrack(() => onpreview(preview));
  });
  onMount(() => () => {
    session.dispose();
    onpreview(null);
    onbusy(false);
  });
  const chip = (rule: string) =>
    rule === 'gap' || rule === 'overlap'
      ? t('gap')
      : rule.startsWith('scene')
        ? t('shot')
        : rule.startsWith('duration')
          ? t('duration')
          : t('rate');
</script>

<section class="timing-review" aria-label={t('live')}>
  <div class="scroll" bind:this={scroll} onscroll={keepScroll}>
    {@render controls?.()}
    {#if view.policyOpen}
      <div class="policy">
        <span>{t('conflict')}</span>
        <div class="switch" role="radiogroup" aria-label={t('conflict')}>
          {#each ['readingSpeed', 'spacing'] as const as priority (priority)}
            <label>
              <input
                type="radio"
                name="timing-priority"
                checked={options.priority === priority}
                onchange={() => setPolicy({ priority })}
              />{t(priority)}
            </label>
          {/each}
        </div>
        <label for="timing-limit">{t('starts')}</label><span>
          <input
            id="timing-limit"
            aria-label={t('limit')}
            type="number"
            min="0"
            max="1000"
            step="1"
            value={options.startToleranceMs}
            oninput={(e) => {
              const n = e.currentTarget.valueAsNumber;
              if (Number.isInteger(n) && n >= 0 && n <= 1000)
                setPolicy({ startToleranceMs: n });
            }}
          />
          {t('off')}
        </span>
        <label for="timing-edges">{t('shots')}</label><select
          id="timing-edges"
          aria-label={t('edges')}
          value={options.sceneEdges}
          onchange={(e) =>
            setPolicy({
              sceneEdges:
                e.currentTarget.value === 'nearest' ? 'nearest' : 'inward',
            })}
        >
          <option value="inward">{t('onlyInward')}</option><option
            value="nearest"
          >
            {t('allowed')}
          </option>
        </select>
        <small>
          {options.priority === 'spacing' ? t('spacingHelp') : t('readingHelp')}
          {t('inwardHelp')}
        </small>
      </div>
    {/if}
    <div class="rules" role="group" aria-label={t('rules')}>
      <p>{t('rulesHelp')}</p>
      {#each familyKeys as family (family)}
        {const protectedCount = $derived(
          result
            ? t('protected', {
                before: result.before[family],
                after: result.before[family],
              })
            : '',
        )}
        <label>
          <input
            type="checkbox"
            checked={view.families[family] &&
              !(family === 'shots' && unavailable)}
            disabled={session.accepting || (family === 'shots' && unavailable)}
            onchange={(e) =>
              (view.families = {
                ...view.families,
                [family]: e.currentTarget.checked,
              })}
          />{t(family)}
          <span class="number" data-size={protectedCount}>
            <span>
              {#if family === 'shots' && unavailable}{t(
                  'noVideo',
                )}{:else if result}{#if view.families[family]}{result.before[
                    family
                  ]} → {result.after[
                    family
                  ]}{:else}{protectedCount}{/if}{:else}…{/if}
            </span>
          </span>
        </label>{/each}
    </div>
    {#if newerEvidence || changedDefaults || session.sceneApplyRejected}
      <p class="scan-reason" role="status">
        {changedDefaults
          ? t('changed')
          : session.sceneApplyRejected
            ? t('rejected')
            : t('available')}
        <button
          disabled={session.accepting || session.pending}
          onclick={refreshSceneReview}
        >
          {t('refresh')}
        </button>
      </p>
    {/if}
    {#if provisional}<p class="scan-reason">
        {sceneCoverage(coverage, result?.sceneSnapshot, interfaceText())}
        {t('choose')}
      </p>{/if}
    {#if result}
      <div class="results" aria-busy={visual.showUpdating}>
        {#if result.withheldAll}<p role="status">
            {t('withheld')}
          </p>{/if}
        <div class="heading">
          <strong class="number">
            {result.before.total} → {result.after.total}
          </strong>
          {t('findings')}
        </div>
        {#if linkedChanges}<p class="linked-changes" id={reviewId + '-linked'}>
            {linkedChanges}
          </p>{/if}
        <button
          aria-describedby={linkedChanges ? reviewId + '-linked' : undefined}
          disabled={updating ||
            newerEvidence ||
            (!result.selectionError && !choices.toggled.length)}
          onclick={() => {
            keepScroll();
            choices.toggled = [];
          }}
        >
          {t('restore')}
        </button>
        <div class="heading">
          <strong>{t('proposed')}</strong><span class="number">
            {result.total}
          </span>{#if result.trades}<button
              data-variant="quiet"
              disabled={updating || newerEvidence}
              onclick={untickTrades}
            >
              {t('untick', { total: result.trades })}
            </button>{/if}
        </div>
        {#if !result.total}<p>
            {t('empty')}
          </p>{/if}
        {#each result.rows as row (row.cueIndex)}
          {const expanded = $derived(choices.openRows.includes(row.cueIndex))}
          {const timecodesId = $derived(reviewId + '-timecodes-' + row.cueId)}
          <div
            class="change"
            data-anchor={'change-' + row.cueId}
            data-index={row.cueIndex}
          >
            <button
              data-nav-key={'change-' + row.cueId}
              class="cue"
              data-variant="quiet"
              aria-label={t('goTo', { number: row.cueLabel })}
              onclick={(event) => onnavigate(row.cueId, event.currentTarget)}
            >
              {row.cueLabel}
            </button>
            <input
              type="checkbox"
              aria-label={timing('include', { number: row.cueLabel })}
              checked={row.selected}
              disabled={updating || newerEvidence}
              onchange={() => toggle(row.cueIndex)}
            />
            <button
              class="detail"
              data-variant="quiet"
              aria-label={t('times', { number: row.cueLabel })}
              aria-expanded={expanded}
              aria-controls={timecodesId}
              onclick={() =>
                (choices.openRows = expanded
                  ? choices.openRows.filter((i) => i !== row.cueIndex)
                  : [...choices.openRows, row.cueIndex])}
            >
              {expanded ? '▾' : '▸'}
            </button>
            <div class="summary">
              {#each [...new Set(row.unit.fixed.map(chip))] as name (name)}<span
                  class="chip"
                >
                  {name}
                </span>{/each}
              {#if provisional}<span class="chip">{t('provisional')}</span>{/if}
              {#if row.unit.partial}<span class="chip">
                  {t('partial')}
                </span>{/if}
              {#if row.startMoved}<span class="chip moved">
                  {t('moved')}
                </span>{/if}
              {#if row.unit.tradeOff}<span class="chip trade">
                  {t('trade')}
                </span>{/if}<span class="number">
                {row.delta}
              </span>{#if row.needs}
                <small>{row.needs}</small>{/if}
              {#if row.replaces}<small>{row.replaces}</small>{/if}
              {#if row.offReason}<small>{row.offReason}</small>{/if}
            </div>
            <!-- eslint-disable svelte/no-useless-mustaches -- A literal interpolation preserves both spaces across Svelte whitespace trimming. -->
            <small class="effect number">
              {#each row.unit.effectsText as effect, index (index)}{#if index}{' · '}{/if}<span
                  class={{ warning: effect.warning }}
                >
                  {effect.text}
                </span>{/each}
            </small>
            <!-- eslint-enable svelte/no-useless-mustaches -->
            <small id={timecodesId} hidden={!expanded} class="times number">
              {#each row.timecodes as line, index (index)}
                {const endpoint = $derived(row.unit.endpoints[index])}
                <span>
                  {row.unit.endpoints.length > 1 && endpoint
                    ? t('line', { number: endpoint.index + 1, line })
                    : line}
                </span>
              {/each}
            </small>
          </div>
        {/each}
        {#if result.total > 100}<nav aria-label={timing('pages')}>
            <button
              disabled={updating || !result.offset}
              onclick={() => session.page(Math.max(0, result!.offset - 100))}
            >
              {timing('previous')}
            </button>{result.offset + 1}–{result.offset + result.rows.length} / {result.total}<button
              disabled={updating || result.offset + 100 >= result.total}
              onclick={() => session.page(result!.offset + 100)}
            >
              {timing('next')}
            </button>
          </nav>{/if}
        {#if result.manualCount}
          <div class="heading">
            <button
              data-variant="quiet"
              aria-expanded={choices.manualOpen}
              onclick={() => (choices.manualOpen = !choices.manualOpen)}
            >
              {choices.manualOpen ? '▾' : '▸'}
              {t('manual', { total: result.manualCount })}
            </button>
          </div>
          {#if choices.manualOpen || subtitles.dirty}
            {#each manualPage?.manual ?? [] as r (r.cueId)}<div
                class="manual"
                data-anchor={'manual-' + r.cueId}
                data-index={r.cueNumber - 1}
              >
                <button
                  class="cue"
                  data-variant="quiet"
                  data-nav-key={'manual-cue-' + r.cueId}
                  aria-label={t('goManual', { number: r.cueNumber })}
                  onclick={(event) => onnavigate(r.cueId, event.currentTarget)}
                >
                  {r.cueNumber}
                </button>
                <div>
                  <span>{r.detail.lead}</span>
                  {#each r.detail.facts as fact (fact)}<small>
                      {fact}
                    </small>{/each}
                  {#if r.detail.budgetText}<small class="budget">
                      {r.detail.budgetText}
                    </small>{/if}
                </div>
                <button
                  data-nav-key={'manual-' + r.cueId}
                  onclick={(event) => onnavigate(r.cueId, event.currentTarget)}
                >
                  {t('edit')}
                </button>
              </div>{/each}
            {#if manualPage && result.manualCount > 100}<nav
                aria-label={t('manualPages')}
              >
                <button
                  disabled={updating || !manualPage.offset}
                  onclick={() =>
                    (choices.manualOffset = Math.max(
                      0,
                      manualPage!.offset - 100,
                    ))}
                >
                  {timing('previous')}
                </button>{manualPage.offset + 1}–{manualPage.offset +
                  manualPage.manual.length} / {result.manualCount}<button
                  disabled={updating ||
                    manualPage.offset + 100 >= result.manualCount}
                  onclick={() =>
                    (choices.manualOffset = manualPage!.offset + 100)}
                >
                  {timing('next')}
                </button>
              </nav>{/if}
          {/if}
        {:else if !result.total}<p>
            {t('noFindings')}
          </p>{/if}
      </div>
    {/if}
    {#if !newerEvidence && (coverage === 'checked' || coverage === 'reduced')}<OlderSceneScan
      />{/if}
    {#if coverage === 'notRequired'}<p>
        {t('disabled')}
      </p>{/if}{#if coverage === 'reduced'}<p>
        {t('reduced')}
      </p>{/if}{#if coverage === 'noMedia'}<p>
        {t('noMedia')}
      </p>{/if}
    {#if previewIds().length > 200}<p>
        {t('previewLimit')}
      </p>{/if}
    <small>{t('undo')}</small>
  </div>
  <footer>
    <div class="preview-status">
      {#if session.applyNotice}<span
          role="status"
          title={session.noticeDetail || undefined}
        >
          {session.applyNotice}
        </span>{/if}
      {#if previewError || session.retrying}
        <span
          id={reviewId + '-error'}
          role={session.retrying ? 'status' : 'alert'}
          title={session.detail || manualError || undefined}
        >
          {session.retrying ? timing('updating') : previewError}
        </span>
        <button
          aria-label={timing('retry')}
          aria-disabled={session.retrying}
          aria-busy={session.retrying}
          aria-describedby={reviewId + '-error'}
          title={timing('retry')}
          onclick={() =>
            changedDefaults || session.sceneApplyRejected
              ? refreshSceneReview()
              : session.retry()}
        >
          <span>{timing('retry')}</span>
        </button>
      {:else if current?.selectionError}<span
          role="alert"
          title={current.selectionError}
        >
          {timing(provisional ? 'adjustConflict' : 'restoreConflict')}
        </span>
      {:else}
        <span role="status">
          {subtitles.dirty
            ? t('waiting')
            : visual.showUpdating && !changedDefaults
              ? session.accepting
                ? timing('applying')
                : timing('updating')
              : ''}
        </span>
      {/if}
    </div>
    <button
      data-variant="primary"
      class="apply"
      disabled={!session.canAccept ||
        (coverage === 'noMedia' &&
          !view.families.gaps &&
          !view.families.speed) ||
        !enabled()}
      onclick={async () => {
        if (await session.accept()) onaccepted();
      }}
    >
      {timing('applyChanges', { count: result?.changed ?? 0 })}
    </button>
  </footer>
</section>

<style>
  .timing-review {
    overflow-wrap: anywhere;
    container-type: inline-size;
    height: 100%;
    display: flex;
    flex-direction: column;
    font-size: var(--font-size-sm);
    min-height: 0;
  }
  .results[aria-busy='true'] {
    opacity: 0.55;
  }
  .preview-status {
    display: flex;
    gap: 4px;
    height: 2.8em;
    padding-inline-end: 3px;
    line-height: 1.25;
    overflow: auto;
    align-items: safe center;
  }
  .preview-status span {
    min-width: 0;
  }
  .preview-status button {
    margin-inline-start: auto;
    width: auto;
    flex: none;
  }
  .scroll {
    overflow-anchor: none;
    overflow: auto;
    flex: 1;
    min-height: 0;
  }
  .rules,
  .policy,
  footer,
  .heading,
  .manual,
  .change {
    padding: 6px 10px;
    border-top: 1px solid var(--line);
  }
  .rules,
  .policy {
    background: var(--surface-raised);
  }
  .rules label,
  .heading,
  nav {
    display: flex;
    align-items: center;
    gap: 6px;
    flex-wrap: wrap;
  }
  .rules label {
    padding: 3px 0;
  }
  /* Keep the next checkbox still when the protected marker appears. */
  .rules .number {
    display: grid;
    text-align: end;
  }
  .rules .number::before,
  .rules .number span {
    grid-area: 1/1;
  }
  .rules .number::before {
    content: attr(data-size);
    visibility: hidden;
  }
  .rules .number,
  .heading button:not(:first-child) {
    margin-left: auto;
  }
  .number,
  .cue {
    font-family: var(--font-mono);
    font-size: inherit;
    font-variant-numeric: tabular-nums;
  }
  .policy {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr);
    gap: 6px;
    align-items: center;
  }
  .policy > *,
  .switch > * {
    min-width: 0;
  }
  .policy small {
    grid-column: 1/-1;
  }
  .policy input[type='number'] {
    width: 6em;
  }
  .switch {
    display: flex;
    flex-wrap: wrap;
  }
  .switch label {
    position: relative;
    border: 1px solid var(--line-strong);
    padding: var(--control-pad-y) var(--control-pad-x);
    cursor: pointer;
  }
  .switch label:has(:checked) {
    color: var(--accent-text);
    background: var(--accent-soft);
  }
  .switch input {
    opacity: 0;
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    cursor: pointer;
  }
  .switch label:focus-within {
    outline: 2px solid var(--focus);
  }
  .change,
  .manual {
    isolation: isolate;
    position: relative;
  }
  .cue::after {
    content: '';
    position: absolute;
    inset: 0;
  }
  .change input,
  .detail,
  .manual button:not(.cue) {
    position: relative;
    z-index: 1;
  }
  .change {
    display: grid;
    grid-template-columns: minmax(3ch, auto) auto auto minmax(0, 1fr);
    column-gap: 6px;
    align-items: baseline;
  }
  .change button {
    white-space: normal;
    text-align: left;
    padding: 0;
  }
  .cue {
    color: var(--accent-text);
  }
  .change .detail {
    min-width: 24px;
    text-align: center;
  }
  .effect,
  .times {
    grid-column: 4;
  }
  .times[hidden] {
    display: none;
  }
  .times span,
  small {
    display: block;
  }
  .chip {
    background: var(--surface-hover);
    color: var(--text);
    border-radius: var(--radius-sm);
    padding: 1px 4px;
    margin-right: 4px;
  }
  .moved {
    color: var(--accent-text);
    background: var(--accent-soft);
  }
  .trade,
  .warning {
    color: var(--warn);
  }
  .trade {
    background: var(--warn-soft);
  }
  .manual {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    gap: 8px;
    align-items: baseline;
  }
  .heading button:first-child {
    padding: 0;
  }
  footer {
    flex: none;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 2px 6px;
  }
  .preview-status {
    flex: 1;
    min-width: 0;
  }
  button,
  select {
    min-width: 0;
    max-width: 100%;
    white-space: normal;
  }
  footer .apply {
    width: 60%;
    flex: none;
    font-variant-numeric: tabular-nums;
  }
  @container (width < 580px) {
    .preview-status button span {
      display: none;
    }
    .preview-status button::before {
      content: '↻';
    }
  }
  /* The short bottom dock needs a single row. In the narrower stacked
     workspace the preview has its own row for two lines and a retry icon. */
  @container (420px <= width < 580px) {
    footer .apply {
      width: 52%;
    }
  }
  @container (width < 420px) {
    footer {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 0;
    }
    footer .apply {
      width: 100%;
    }
    .preview-status {
      height: 2.65em;
    }
  }

  p,
  small {
    color: var(--text-muted);
  }
  p {
    margin: 4px 0;
  }

  nav {
    padding: 6px;
  }
  [role='alert'] {
    color: var(--err);
  }
  @container (max-width:580px) {
    .policy {
      grid-template-columns: minmax(0, 1fr);
    }
    .switch {
      width: 100%;
    }
  }
</style>
