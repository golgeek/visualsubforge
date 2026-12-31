<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { timingDelta, type TimingGhost } from '../timing/review-preview';
  import { settled } from '../ui/settled.svelte';
  import { LiveFeedback } from '../authoring/live-feedback.svelte';
  import { getContext, onMount, tick, untrack, type Snippet } from 'svelte';
  import type { DocumentSession } from '../document/document-session.svelte';
  import type { QualitySession } from '../quality/quality-session.svelte';
  import type { Workspace } from '../workspace/workspace.svelte';
  import type { WorkspaceLayout } from '../layout/workspace-layout.svelte';
  import DiffText from '../review/DiffText.svelte';
  import type { ReviewSession } from '../review/review-session.svelte';
  import {
    checkKey,
    cueWords,
    signedDelta,
    type TableFilter,
  } from '../review/presentation';
  import type { ReviewChange } from '../client';
  import type { QualityMetric } from '../client';
  import { formatTime } from '../timeline/timeline';
  import { rate } from '../quality/quality-display';
  import Chip from '../ui/Chip.svelte';
  import Meter from '../ui/Meter.svelte';
  import {
    columnGrid,
    defaultTimeWidth,
    resizeColumn,
    type ColumnId,
    type CueRow,
  } from './cue-columns';
  import type { SelectionMode } from './cue-selection';
  import type { FindMatch } from '../authoring/find-results';
  import type { CueTableView } from './cue-table-view.svelte';
  const t = $derived(interfaceText().getFixedT(null, 'table'));
  let {
    review,
    search,
    findMatch,
    ghosts = [],
    subtitles,
    quality,
    tableView,
    workspace,
    layout,
    list = $bindable(),
    actions,
    controls,
    empty,
  }: {
    review: ReviewSession;
    search?: Snippet;
    findMatch?: FindMatch | null;
    ghosts?: TimingGhost[];
    subtitles: DocumentSession;
    quality: QualitySession;
    tableView: CueTableView;
    workspace: Workspace;
    layout: WorkspaceLayout;
    list: HTMLDivElement | undefined;
    controls?: Snippet;
    empty: Snippet;
    actions: {
      listScrolled: (top: number) => void;
      columns: () => void;
      openCueMenu: (
        x: number,
        y: number,
        id: number | null,
        row: HTMLButtonElement,
      ) => Promise<void>;
      selectCue: (id: number, mode?: SelectionMode) => Promise<boolean>;
      keepVisibleOnly: () => Promise<boolean>;
      cueSelectionKey: (event: KeyboardEvent, id: number) => void;
      activateCue: (id: number) => Promise<boolean>;
    };
  } = $props();
  // Keep the actual focused button mounted if playback reveals a distant virtual row.
  let focusedRow = $state<number | null>(null);
  const focusedIndex = $derived(tableView.indexOf(focusedRow));
  const retainedRow = $derived(
    focusedIndex >= 0 &&
      (focusedIndex < tableView.firstRow ||
        focusedIndex >= tableView.firstRow + tableView.visibleRows.length)
      ? tableView.rows[focusedIndex]
      : null,
  );
  const renderedRows = $derived(
    retainedRow
      ? [...tableView.visibleRows, retainedRow]
      : tableView.visibleRows,
  );
  const feedback = getContext<LiveFeedback | undefined>(LiveFeedback);
  const extra = $derived(feedback?.columns?.visible ?? []);
  $effect(() => {
    if (feedback && extra.length)
      feedback.viewport = tableView.visibleRows
        .map((row) => row.cue.id)
        .join(',');
  });
  const changes = $derived(
    new Map(
      review.projection.flatMap((c) =>
        c.revised.map((cue) => [cue.cue_id, c] as const),
      ),
    ),
  );
  const glyph = {
    text: 'T',
    timing: '◷',
    text_and_timing: '±',
    added: '+',
    removed: '−',
    split: '⑂',
    merged: '⑃',
    style: 'S',
    unchanged: '',
  };
  const filters: TableFilter[] = ['all', 'changed', 'threads'];
  function heading(id: ColumnId) {
    switch (id) {
      case 'issue':
        return '!';
      case 'longestLine':
        return t('shortLongest');
      case 'lineCount':
        return t('shortLines');
      case 'gap':
        return t('shortGap');
      default:
        return t(`col_${id}`);
    }
  }
  function oldTime(
    c: ReviewChange | undefined,
    id: 'start' | 'end',
    current: number,
  ) {
    if (!c?.timing_changed || !c.original.length) return null;
    const old =
      id === 'start'
        ? Math.min(...c.original.map((q) => q.start_ms))
        : Math.max(...c.original.map((q) => q.end_ms));
    return old === current ? null : { old, delta: signedDelta(current - old) };
  }
  const deltas = $derived(new Map(ghosts.map((ghost) => [ghost.id, ghost])));
  const doc = $derived(subtitles.snapshot);
  // Both grids share the same display widths. Let default time columns
  // accommodate scaled digits without rewriting saved or custom widths.
  let timeWidth = $state(0);
  const columns = $derived(
    tableView.visibleColumns.map((column) =>
      (column.id === 'start' || column.id === 'end') &&
      column.width === defaultTimeWidth &&
      timeWidth > column.width
        ? { ...column, width: timeWidth }
        : column,
    ),
  );
  let tableWidth = $state(0);
  const inlineStatus = $derived(review.attached || tableWidth >= 1000);
  const scope = $derived(tableView.selectionScope(subtitles.selectedIds));
  let filter: HTMLInputElement;
  const checkWidth = $derived.by(() => {
    let count = 1;
    for (const rows of review.index.removals.values())
      count = Math.max(count, rows.length + 1);
    return 24 * Math.min(count, 4);
  });
  const minimumWidth = $derived(
    columns.reduce(
      (sum, c) => sum + c.width,
      (review.attached ? 50 + checkWidth : 20) +
        Math.max(0, columns.length - 1) * 6 +
        extra.reduce((sum, c) => sum + c.width + 6, 0),
    ),
  );
  const activeIds = $derived(tableView.activeIds);
  let horizontal = $state(0);
  // The list owns horizontal scrolling. Keyboard focus must reveal the
  // column and its cells together, even when the resize handle is offscreen.
  function revealColumn(event: FocusEvent) {
    if (!list || !(event.target instanceof HTMLButtonElement)) return;
    const edge = event.target.getBoundingClientRect();
    const viewport = list.getBoundingClientRect();
    const right = viewport.left + list.clientWidth;
    if (edge.right > right) list.scrollLeft += Math.ceil(edge.right - right);
    else if (edge.left < viewport.left) {
      const column = event.target.parentElement!.getBoundingClientRect();
      list.scrollLeft += Math.floor(
        Math.max(column.left - viewport.left, edge.right - right),
      );
    }
    horizontal = list.scrollLeft;
  }
  let drag: {
    id: ColumnId | number;
    pointer: number;
    start: number;
    width: number;
    preset: string;
  } | null = null;
  function cell(
    row: CueRow,
    id: ColumnId,
    metric: QualityMetric | undefined,
  ): string {
    switch (id) {
      case 'number':
        return String(row.index + 1);
      case 'start':
        return formatTime(row.cue.startMs);
      case 'end':
        return formatTime(row.cue.endMs);
      case 'duration':
        return metric?.data.durationMs == null
          ? '—'
          : `${(metric.data.durationMs / 1000).toFixed(3)} s`;
      case 'cps':
        return metric ? rate(metric.data.cps) : '—';
      case 'rs':
        return metric ? rate(metric.data.rs) : '—';
      case 'longestLine':
        return metric ? String(metric.longestLine) : '—';
      case 'lineCount':
        return metric ? String(metric.lineCount) : '—';
      case 'gap':
        return metric?.data.gapMs == null ? '—' : `${metric.data.gapMs} ms`;
      case 'style':
        return row.cue.style ?? '—';
      case 'actor':
        return row.cue.actor || '—';
      case 'text':
        return row.cue.text.replaceAll('\n', ' ↵ ') || t('emptyCell');
      default:
        return '';
    }
  }
  function startResize(event: PointerEvent, id: ColumnId | number) {
    if (event.button !== 0 || !workspace.canAct) return;
    drag = {
      id,
      pointer: event.pointerId,
      start: event.clientX,
      width: (
        event.currentTarget as HTMLElement
      ).parentElement!.getBoundingClientRect().width,
      preset: layout.preset,
    };
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    event.preventDefault();
  }
  function moveResize(event: PointerEvent) {
    if (
      !drag ||
      drag.pointer !== event.pointerId ||
      drag.preset !== layout.preset
    )
      return;
    if (typeof drag.id === 'number') {
      feedback?.columns?.resize(
        drag.id,
        drag.width + event.clientX - drag.start,
      );
      return;
    }
    layout.setColumns(
      resizeColumn(
        layout.columns,
        drag.id,
        drag.width + event.clientX - drag.start,
      ),
    );
  }
  function fit(id: ColumnId | number) {
    if (!list) return;
    const cells = [
      ...list.querySelectorAll<HTMLElement>(`[data-cell="${id}"]`),
    ];
    const textWidth = (element: Element) => {
      const range = document.createRange();
      range.selectNodeContents(element);
      return range.getBoundingClientRect().width;
    };
    const header = list.parentElement?.querySelector(
      `.column-heading[data-column="${id}"] > span`,
    );
    const width = Math.max(
      header ? textWidth(header) + 12 : 40,
      ...cells.map(
        (cell) => textWidth(id === 'cps' ? cell.firstElementChild! : cell) + 12,
      ),
    );
    if (typeof id === 'number') feedback?.columns?.resize(id, width);
    else layout.setColumns(resizeColumn(layout.columns, id, width));
  }
  const updating = settled(
    () => quality.refreshStarted && quality.retainingIndex,
  );
  const resetKey = $derived(
    JSON.stringify([doc.generation, tableView.filterKey, layout.preset]),
  );
  let oldKey = '';
  let oldRows: CueRow[] = [];
  $effect.pre(() => {
    const key = resetKey;
    const rows = tableView.rows;
    const previous = oldRows;
    const reset = oldKey !== key;
    oldRows = rows;
    oldKey = key;
    if (!list) return;
    const element = list;
    const height = tableView.rowHeight;
    const top = element.scrollTop;
    const first = Math.floor(top / height);
    if (
      !reset &&
      (!top ||
        !previous[first] ||
        previous[first].cue.id === rows[first]?.cue.id)
    )
      return;
    let target = 0;
    if (!reset) {
      // Prefer the next surviving neighbour when two are equally near.
      let index = -1;
      for (
        let distance = 0;
        distance < previous.length && index < 0;
        distance++
      ) {
        for (const pos of [first + distance, first - distance]) {
          const cue = previous[pos]?.cue;
          if (cue && (index = untrack(() => tableView.indexOf(cue.id))) >= 0)
            break;
        }
      }
      target = Math.max(0, index * height + (top % height));
    }
    let current = true;
    void tick().then(() => {
      if (!current || !element.isConnected) return;
      element.scrollTop = target;
      tableView.scrollTop = element.scrollTop;
    });
    return () => {
      current = false;
    };
  });
  onMount(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry) tableView.height = entry.contentRect.height;
    });
    if (list) observer.observe(list);
    return () => {
      drag = null;
      observer.disconnect();
      if (feedback) feedback.viewport = '';
    };
  });
</script>

{#snippet removalMarker(rows: import('../review/presentation').ReviewRow[])}
  {#if rows.length}<b
      class="removed-tag"
      lang={interfaceText().language}
      title={t(rows.length > 1 ? 'moreRemoved' : 'removedBefore', {
        number: rows[0]!.sourceIndex + 1,
        text:
          review.removalDetails
            .get(checkKey(rows[0]!))
            ?.original.map((q) => q.text)
            .join(' / ') ?? '',
        count: rows.length - 1,
      })}
    >
      −{rows.length}
    </b>{/if}
{/snippet}
<div
  class="cue-table"
  bind:clientWidth={tableWidth}
  style:--check-width={`${checkWidth}px`}
  style:--column-grid={`${doc.review?.path ? '22px ' : ''}${columnGrid(columns)}${extra.map((c) => ' ' + c.width + 'px').join('')}${review.attached ? ' var(--check-width)' : ''}`}
  style:--columns-min={`${minimumWidth}px`}
  style:--row-height={`${tableView.rowHeight}px`}
>
  <span hidden id="editing-cue-description">{t('editing')}</span>
  {@render search?.()}
  {#snippet selectionStatus()}
    <div class={['selection-scope', { warning: scope !== null }]}>
      <span
        class="cue-count counter"
        data-size={t('filteredCount', {
          shown: doc.cues.length,
          total: doc.cues.length,
        })}
      >
        <span>
          {t('filteredCount', {
            shown: tableView.rows.length,
            total: doc.cues.length,
          })}
        </span>
      </span>
      {#if scope}
        <strong role="status">{scope.summary}</strong>
        <span title={scope.numbers}>({scope.numbers})</span>
        <button
          disabled={!workspace.canAct}
          onclick={async () => {
            if (
              (await actions.keepVisibleOnly()) &&
              subtitles.selected === null
            )
              filter.focus();
          }}
        >
          {t('keepVisible')}
        </button>
      {:else}
        <span>{t('selected', { total: subtitles.selectedIds.size })}</span>
      {/if}
    </div>
  {/snippet}
  <div class="table-tools">
    <div class="list-controls">
      <button disabled={!workspace.canAct} onclick={actions.columns}>
        {t('choose')}
      </button>
      <input
        autocomplete="off"
        autocorrect="off"
        autocapitalize="off"
        spellcheck="false"
        class="list-filter"
        bind:this={filter}
        aria-label={t('filter')}
        placeholder={t('query')}
        bind:value={tableView.query}
      />
      <Chip
        active={tableView.issuesOnly}
        onclick={() => (tableView.issuesOnly = !tableView.issuesOnly)}
      >
        <span
          class="counter"
          data-size={t('issues', { count: Math.max(2, doc.cues.length) })}
        >
          <span>
            {quality.issueIndexComplete || quality.retainingIndex
              ? t('issues', { count: quality.displayedIssues.size })
              : t('issuesWaiting')}
          </span>
        </span>
      </Chip>
      {#if quality.displayedList && quality.displayedList.scenePendingCues > 0}
        <span class="cue-count">
          {t('pending', {
            count: quality.displayedList.scenePendingCues,
          })}
        </span>
      {/if}
      {@render controls?.()}
    </div>
    {#if review.attached}
      <div class="review-controls">
        <div class="segmented" role="group" aria-label={t('review')}>
          {#each filters as value (value)}<button
              aria-pressed={review.tableFilter === value}
              onclick={() => review.setTableFilter(value)}
            >
              {t(value)}
              <small>
                {value === 'all'
                  ? doc.cues.length
                  : review.summary
                    ? value === 'changed'
                      ? review.index.changed.size
                      : review.index.threaded.size
                    : '…'}
              </small>
            </button>{/each}
        </div>
        <div class="stepper">
          <button
            aria-label={t('previous')}
            onclick={() => void review.navigate(false)}
          >
            ‹
          </button>
          <span>
            {t('stop', {
              position: review.position || '—',
              total: review.stopCount,
            })}
          </span>
          <button
            aria-label={t('next')}
            onclick={() => void review.navigate(true)}
          >
            ›
          </button>
        </div>
        <span>
          {t('progress', {
            checked: review.checked.size,
            total: review.progress.total,
          })}
        </span>
      </div>
    {/if}
    {#if inlineStatus}{@render selectionStatus()}{/if}
  </div>
  {#if !inlineStatus}{@render selectionStatus()}{/if}
  <div class="header-clip">
    <div
      class="table-head"
      role="toolbar"
      tabindex="-1"
      onfocusin={revealColumn}
      aria-label={t('headers')}
      style:transform={`translateX(${-horizontal}px)`}
      oncontextmenu={(event) => {
        event.preventDefault();
        if (workspace.canAct) actions.columns();
      }}
    >
      {#if doc.review?.path}<span aria-label={t('changes')}>Δ</span>{/if}
      {#each columns as column (column.id)}
        {const label = $derived(t(`col_${column.id}`))}
        <div class="column-heading" data-column={column.id}>
          <span title={label}>{heading(column.id)}</span>
          {#if column.id !== 'issue'}<button
              class="resize-edge"
              aria-label={t('resize', { label })}
              onpointerdown={(e) => startResize(e, column.id)}
              onpointermove={moveResize}
              onpointerup={() => (drag = null)}
              onpointercancel={() => (drag = null)}
              onlostpointercapture={() => (drag = null)}
              ondblclick={() => fit(column.id)}
              onkeydown={(e) => {
                if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
                  e.preventDefault();
                  layout.setColumns(
                    resizeColumn(
                      layout.columns,
                      column.id,
                      column.width + (e.key === 'ArrowRight' ? 8 : -8),
                    ),
                  );
                } else if (e.key === 'Home') {
                  e.preventDefault();
                  fit(column.id);
                }
              }}
            ></button>{/if}
        </div>
      {/each}
      {#each extra as item (item.index)}
        <div class="column-heading" data-column={item.index}>
          <span
            title={t('vssTitle', {
              source: feedback?.source,
              label: item.label,
            })}
          >
            {item.label.startsWith('≈ ')
              ? item.label
              : t('vssHeader', { label: item.label })}
          </span>
          <button
            class="resize-edge"
            aria-label={t('resize', {
              label: t('vssHeader', { label: item.label }),
            })}
            onpointerdown={(e) => startResize(e, item.index)}
            onpointermove={moveResize}
            onpointerup={() => (drag = null)}
            onpointercancel={() => (drag = null)}
            onlostpointercapture={() => (drag = null)}
            ondblclick={() => fit(item.index)}
            onkeydown={(e) => {
              if (e.key === 'Home') fit(item.index);
              else if (e.key === 'ArrowRight' || e.key === 'ArrowLeft')
                feedback?.columns?.resize(
                  item.index,
                  item.width + (e.key === 'ArrowRight' ? 8 : -8),
                );
              else return;
              e.preventDefault();
            }}
          ></button>
        </div>
      {/each}
      {#if review.attached}<span aria-label={t('checked')}>✓</span>{/if}
    </div>
  </div>
  <div
    class="cue-list"
    bind:this={list}
    onscroll={(event) => {
      horizontal = event.currentTarget.scrollLeft;
      actions.listScrolled(event.currentTarget.scrollTop);
    }}
  >
    {#if doc.cues.length === 0}
      {@render empty()}
    {:else if tableView.rows.length === 0}<p class="empty">
        {tableView.issuesOnly && !quality.issueIndexComplete
          ? t('waiting')
          : t('noMatch')}
      </p>
    {:else}<div
        style:height={`${tableView.rows.length * tableView.rowHeight}px`}
        class="virtual-list"
      >
        <div
          style:transform={`translateY(${tableView.firstRow * tableView.rowHeight}px)`}
        >
          {#each renderedRows as row (row.cue.id)}
            {const item = $derived(row.cue)}
            {const metric = $derived(
              quality.displayedMetrics.get(String(item.id)),
            )}
            {const issue = $derived(
              quality.displayedIssues.get(String(item.id)),
            )}
            {const change = $derived(changes.get(item.id))}
            {const summary = $derived(review.index.byCue.get(item.id))}
            {const kind = $derived(
              summary?.kind ?? change?.kind ?? 'unchanged',
            )}
            {const removed = $derived(review.index.removals.get(item.id) ?? [])}
            {const part = $derived(
              change?.revised.findIndex((q) => q.cue_id === item.id) ?? 0,
            )}
            <div
              class={['row-wrap', { retained: row === retainedRow }]}
              style:top={row === retainedRow
                ? `${(focusedIndex - tableView.firstRow) * tableView.rowHeight}px`
                : undefined}
            >
              <button
                class={[
                  'cue-row',
                  {
                    resolved: tableView.resolvedCue === item.id,
                    'removed-before': removed.length > 0,
                    selected: subtitles.selectedIds.has(item.id),
                    editing:
                      subtitles.selected === item.id &&
                      !subtitles.selectedIds.has(item.id),
                    active: activeIds.includes(item.id),
                  },
                ]}
                data-kind={kind}
                aria-describedby={subtitles.selected === item.id
                  ? 'editing-cue-description'
                  : undefined}
                aria-current={activeIds.includes(item.id) ? 'time' : undefined}
                aria-pressed={subtitles.selectedIds.has(item.id)}
                data-cue-id={item.id}
                onfocus={() => (focusedRow = item.id)}
                onblur={() => {
                  if (focusedRow === item.id) focusedRow = null;
                }}
                aria-disabled={workspace.busy}
                oncontextmenu={(e) => {
                  e.preventDefault();
                  void actions.openCueMenu(
                    e.clientX,
                    e.clientY,
                    item.id,
                    e.currentTarget,
                  );
                }}
                onclick={(e) =>
                  e.detail < 2 &&
                  !(e.ctrlKey && navigator.platform.startsWith('Mac')) &&
                  void actions.selectCue(
                    item.id,
                    e.shiftKey
                      ? e.ctrlKey || e.metaKey
                        ? 'addRange'
                        : 'range'
                      : e.ctrlKey || e.metaKey
                        ? 'toggle'
                        : 'replace',
                  )}
                onkeydown={(e) => {
                  if (
                    e.key === 'ContextMenu' ||
                    (e.key === 'F10' && e.shiftKey)
                  ) {
                    e.preventDefault();
                    e.stopPropagation();
                    const row = e.currentTarget;
                    const box = row.getBoundingClientRect();
                    void actions.openCueMenu(
                      box.left,
                      box.bottom,
                      item.id,
                      row,
                    );
                  } else actions.cueSelectionKey(e, item.id);
                }}
                ondblclick={(e) => {
                  if (!e.shiftKey && !e.ctrlKey && !e.metaKey)
                    void actions.activateCue(item.id);
                }}
              >
                {#if row === renderedRows[0]}<span
                    class="time-width"
                    aria-hidden="true"
                    bind:offsetWidth={timeWidth}
                  ></span>{/if}
                {#if doc.review?.path}<span
                    class={[
                      'change-marker',
                      { bracket: summary?.block != null },
                    ]}
                    aria-label={kind === 'unchanged'
                      ? t('kind_unchanged')
                      : t('change', { kind: t(`kind_${kind}`) })}
                    title={summary?.shiftMs != null
                      ? t('shift', { delta: signedDelta(summary.shiftMs) })
                      : t(`kind_${kind}`)}
                  >
                    {glyph[
                      kind
                    ]}{#if summary?.hasThreads || (change && review.threads(change, true).length)}
                      <i
                        class={[
                          'thread-dot',
                          { resolved: summary && !summary.open },
                        ]}
                        aria-label={t('commented')}
                        title={summary?.open ? t('open') : t('resolvedThread')}
                      ></i>
                    {/if}
                  </span>{/if}
                {#each columns as column (column.id)}
                  {#if column.id === 'issue'}<span
                      class={[
                        'issue',
                        {
                          violation: issue === 'violation',
                          advisory: issue === 'advisory',
                        },
                      ]}
                      aria-busy={updating.showUpdating &&
                        quality.checkingCue(item.id)}
                      aria-label={tableView.resolvedCue === item.id
                        ? t('resolved')
                        : issue === 'violation'
                          ? t('error')
                          : issue === 'advisory'
                            ? t('warning')
                            : quality.issueIndexComplete ||
                                quality.retainingIndex
                              ? quality.displayedList?.scenePendingCues
                                ? interfaceText().t('issues:scenePending')
                                : t('none')
                              : t('notReady')}
                    >
                      {tableView.resolvedCue === item.id
                        ? '✓'
                        : issue === 'violation'
                          ? '!'
                          : issue === 'advisory'
                            ? '•'
                            : quality.issueIndexComplete ||
                                quality.retainingIndex
                              ? ''
                              : '…'}
                    </span>
                  {:else if column.id === 'original'}<span
                      data-cell="original"
                      class={{ bracket: kind === 'split' || kind === 'merged' }}
                    >
                      {@render removalMarker(removed)}
                      {#if kind === 'added'}<b class="added-chip">
                          {t('added')}
                        </b>
                      {:else if change && part > 0}<small>
                          {t('split', {
                            number: (change.original[0]?.source_index ?? 0) + 1,
                          })}
                        </small>
                      {:else if change}<DiffText
                          words={change.words}
                          side="original"
                          singleLine
                        />
                      {:else if kind === 'unchanged'}{item.text.replaceAll(
                          '\n',
                          ' ↵ ',
                        )}{/if}
                    </span>
                  {:else if column.id === 'start' || column.id === 'end'}
                    {const old = $derived(
                      oldTime(
                        change,
                        column.id,
                        column.id === 'start' ? item.startMs : item.endMs,
                      ),
                    )}
                    <span
                      data-cell={column.id}
                      class={{ tinted: old }}
                      title={old
                        ? t('was', {
                            time: formatTime(old.old),
                            delta: old.delta,
                          })
                        : cell(row, column.id, metric)}
                    >
                      {cell(row, column.id, metric)}
                      {#if old && tableView.columns.density === 'comfortable'}<small
                          class="prior"
                        >
                          {formatTime(old.old)} · {old.delta}
                        </small>{/if}
                    </span>
                  {:else if column.id === 'cps'}<span
                      class="cps"
                      data-cell="cps"
                    >
                      <span>{cell(row, column.id, metric)}</span><Meter
                        label={t('col_cps')}
                        value={metric?.data.cps.status === 'finite'
                          ? metric.data.cps.value
                          : null}
                        maximum={Math.max(
                          40,
                          metric?.data.cps.status === 'finite'
                            ? (metric.data.cps.value ?? 0)
                            : 0,
                        )}
                      />
                    </span>
                  {:else}<span
                      class={{ 'cue-text': column.id === 'text' }}
                      lang={column.id === 'text' && item.text
                        ? (doc.translation?.languages.target ?? '')
                        : undefined}
                      data-cell={column.id}
                    >
                      {#if column.id === 'text' && !columns.some((c) => c.id === 'original')}{@render removalMarker(
                          removed,
                        )}{/if}{#if column.id === 'text' && change && review.attached}<DiffText
                          words={cueWords(change, 'revised', part)}
                          side="revised"
                          language={doc.translation?.languages.target ?? ''}
                          singleLine
                        />{:else if column.id === 'text' && findMatch?.cueId === item.id}{item.text
                          .slice(0, findMatch.start)
                          .replaceAll('\n', ' ↵ ')}<mark>
                          {item.text
                            .slice(findMatch.start, findMatch.end)
                            .replaceAll('\n', ' ↵ ')}
                        </mark>{item.text
                          .slice(findMatch.end)
                          .replaceAll('\n', ' ↵ ')}{:else}{cell(
                          row,
                          column.id,
                          metric,
                        )}{/if}{#if column.id === 'text' && deltas.has(row.cue.id)}<small
                          class={[
                            'timing-delta',
                            { updating: deltas.get(row.cue.id)?.updating },
                          ]}
                          lang={interfaceText().language}
                          data-preview-cue={row.cue.id}
                        >
                          {timingDelta(
                            deltas.get(row.cue.id)!,
                            interfaceText(),
                          )}
                        </small>{/if}
                    </span>{/if}
                {/each}
                {#each extra as column (column.index)}
                  {const value = $derived(
                    feedback?.columns?.cells.get(String(item.id))?.[
                      column.index
                    ],
                  )}
                  {const color = $derived(value?.[1])}
                  <span
                    data-cell={column.index}
                    class="plugin-value"
                    title={t('vssValue', {
                      label: column.label,
                      value: value?.[0] || '—',
                    })}
                    style:border-left-color={color == null
                      ? 'transparent'
                      : '#' + color.toString(16).padStart(6, '0')}
                  >
                    {value ? value[0] || '—' : feedback?.error ? '—' : '…'}
                  </span>
                {/each}
              </button>
              <div class="checks">
                {#each removed.slice(0, 3) as removal (checkKey(removal))}
                  <input
                    type="checkbox"
                    aria-label={t('removedCheck', {
                      number: removal.sourceIndex + 1,
                    })}
                    title={t('removedNumber', {
                      number: removal.sourceIndex + 1,
                    })}
                    checked={review.checked.has(checkKey(removal))}
                    onchange={() => review.toggleCheck(removal)}
                  />
                {/each}
                {#if summary && kind !== 'unchanged' && summary.revised[0] === item.id && (summary.block == null || summary.index === summary.block)}
                  <input
                    type="checkbox"
                    aria-label={t('cueCheck', { number: row.index + 1 })}
                    checked={summary.block == null
                      ? review.checked.has(checkKey(summary))
                      : review.index.blocks
                          .get(summary.block)
                          ?.every((r) => review.checked.has(checkKey(r)))}
                    onchange={() => review.toggleCheck(summary, true)}
                  />
                {/if}
              </div>
            </div>
          {/each}
        </div>
      </div>{/if}
  </div>
</div>

<style>
  .review-controls {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
    padding: 3px 8px;
    background: var(--surface-panel);
    font-size: 11px;
  }
  .segmented,
  .stepper {
    display: inline-flex;
    align-items: center;
  }
  .segmented {
    flex-wrap: wrap;
    border: 1px solid var(--line-strong);
    border-radius: var(--radius-sm);
    overflow: hidden;
  }
  .segmented button,
  .stepper button {
    padding: 1px 6px;
  }
  .segmented button {
    white-space: normal;
    border: 0;
    border-radius: 0;
    background: transparent;
  }
  .segmented button + button {
    border-left: 1px solid var(--line-strong);
  }
  .segmented [aria-pressed='true'] {
    background: var(--selection);
    box-shadow: inset 0 -2px var(--accent);
  }
  .stepper {
    gap: 4px;
    font-family: var(--font-mono);
  }
  .row-wrap {
    position: relative;
  }
  .row-wrap.retained {
    position: absolute;
    width: 100%;
  }
  .checks {
    display: flex;
    gap: 3px;
    align-items: center;
    max-width: var(--check-width);
    overflow-x: auto;
    position: absolute;
    right: 12px;
    top: 50%;
    transform: translateY(-50%);
    margin: 0;
  }
  .checks input {
    margin: 0;
    flex: none;
  }
  .removed-before {
    border-top: 2px solid var(--kind-removed);
  }
  .removed-tag,
  .added-chip {
    border-radius: 4px;
    padding: 0 4px;
    margin-right: 3px;
    font-size: 10px;
  }
  .removed-tag {
    background: var(--kind-removed-soft);
    color: var(--kind-removed);
  }
  .added-chip {
    background: var(--kind-added-soft);
    color: var(--kind-added);
  }
  .cue-row[data-kind='added'] {
    box-shadow: inset 3px 0 var(--kind-added);
  }
  .thread-dot {
    display: inline-block;
    width: 6px;
    height: 6px;
    border-radius: 50%;
    background: var(--thread-open);
  }
  .thread-dot.resolved {
    background: transparent;
    border: 1px solid var(--thread-resolved);
  }
  [data-cell='original'] {
    color: var(--text-muted);
  }
  .bracket {
    border-inline-start: 2px solid var(--kind-group);
    padding-left: 3px;
  }
  .change-marker.bracket {
    border-color: var(--kind-timing);
  }
  .change-marker {
    color: var(--kind-text);
  }
  [data-kind='timing'] .change-marker,
  .tinted {
    color: var(--kind-timing);
  }
  [data-kind='added'] .change-marker {
    color: var(--kind-added);
  }
  [data-kind='split'] .change-marker,
  [data-kind='merged'] .change-marker {
    color: var(--kind-group);
  }
  [data-kind='style'] .change-marker {
    color: var(--kind-style);
  }
  .tinted {
    background: var(--kind-timing-soft);
  }
  .prior {
    display: block;
    font-size: 9px;
    line-height: 1;
  }

  .timing-delta.updating {
    opacity: 0.55;
  }
  .timing-delta {
    margin-left: 8px;
    color: var(--accent);
    border: 1px dashed var(--accent);
    padding: 0 3px;
    font-size: 10px;
  }
  .cue-row.resolved,
  .issue[aria-busy='true'] {
    opacity: 0.65;
  }
  .cue-table {
    container-type: inline-size;
    container-name: cue-table;
    display: flex;
    flex-direction: column;
    flex: 1;
    min-width: 0;
    min-height: 64px;
  }
  .table-tools {
    overflow: auto;
  }
  .time-width {
    position: absolute;
    visibility: hidden;
    width: 12ch;
  }
  /* At minimum height, swap the toolbar for Find so a complete cue
     remains visible, including under filters and comparison controls. */
  .cue-table:has(:global(.find-bar)) {
    container-type: size;
  }
  @container cue-table (max-height: 205px) {
    :global(.find-bar) ~ .table-tools {
      display: none;
    }
  }
  mark {
    background: var(--warn);
    color: var(--surface-panel);
  }
  .list-controls {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    min-height: 30px;
    padding: 2px 8px;
    background: var(--surface-panel);
    font-size: 11px;
  }
  .list-controls :global(button) {
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  /* Keep the action next to the filters in the tab order. A fixed footer
     keeps even the last row stationary when the hidden count changes. */
  .selection-scope {
    order: 1;
    flex: 0 0 24px;
    display: flex;
    align-items: center;
    gap: 4px;
    padding: 0 8px;
    background: var(--surface-raised);
    color: var(--text-muted);
    font-size: 11px;
    font-variant-numeric: tabular-nums;
  }
  /* Keep the selection status beside review navigation when both fit. */
  @container cue-table (min-width: 1000px) {
    .table-tools {
      display: grid;
      /* Give the filters room for the full follow controls above 1180px.
         Keep selection space independent of its changing counts. */
      grid-template-columns: minmax(0, 1fr) min(38%, max(450px, 32%));
      min-height: 38px;
    }
    .table-tools:has(.review-controls) {
      grid-template-columns: 82% 18%;
    }
    .table-tools:not(:has(.review-controls)) .selection-scope {
      min-height: 38px;
      flex-wrap: nowrap;
      min-width: 0;
    }
    .table-tools .selection-scope {
      grid-column: 2;
      grid-row: 1 / 3;
      flex-wrap: wrap;
      align-content: center;
    }
  }
  @container cue-table (max-width: 560px) {
    .selection-scope {
      flex-basis: 44px;
      min-height: 44px;
    }
  }
  .selection-scope.warning {
    background: var(--warn-soft);
    color: var(--text);
  }
  .selection-scope strong {
    color: var(--warn);
  }
  .selection-scope > span:not(.counter) {
    flex: 1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .selection-scope button,
  .list-controls button {
    padding: 1px 6px;
    white-space: normal;
  }
  .list-filter {
    min-width: min(100%, 9em);
    width: 130px;
    padding: 1px 5px;
    flex: 0 1 130px;
  }
  /* Filtering and selection can change several digit counts in a single paint. */
  .counter {
    display: grid;
    font-variant-numeric: tabular-nums;
  }
  .counter > span,
  .counter::before {
    grid-area: 1/1;
  }
  .counter::before {
    content: attr(data-size);
    visibility: hidden;
  }
  .cue-count {
    color: var(--text-muted);
    flex: 0 0 auto;
    max-width: 100%;
  }
  .header-clip {
    overflow: clip;
    flex-shrink: 0;
    height: 25px;
    background: var(--surface-raised);
  }
  .table-head,
  .cue-row {
    display: grid;
    grid-template-columns: var(--column-grid);
    min-width: var(--columns-min);
    gap: 6px;
    align-items: center;
    padding: 0 10px;
    text-align: left;
  }
  .table-head {
    width: 100%;
    height: 25px;
    color: var(--text-muted);
    font-size: 11px;
  }
  .column-heading {
    position: relative;
    height: 100%;
    display: flex;
    align-items: center;
    min-width: 0;
  }
  .column-heading > span {
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .resize-edge {
    position: absolute;
    right: -4px;
    top: 0;
    width: 8px;
    height: 100%;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    cursor: col-resize;
    touch-action: none;
  }
  .resize-edge:hover,
  .resize-edge:focus-visible {
    background: var(--accent-soft);
  }
  .cue-list {
    overflow: auto;
    flex: 1;
    min-height: min(40%, 64px);
  }
  .virtual-list {
    position: relative;
    min-width: var(--columns-min);
  }
  .cue-row {
    width: 100%;
    height: var(--row-height);
    border: 0;
    border-bottom: 1px solid var(--line);
    border-radius: 0;
    background: var(--surface-panel);
    font-variant-numeric: tabular-nums;
    font-size: 12px;
  }
  .plugin-value {
    border-left: 4px solid transparent;
    padding-left: 4px;
  }
  .cue-row > span {
    min-width: 0;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  .cue-row.selected {
    background: var(--selection);
    box-shadow: inset 3px 0 var(--accent);
  }
  .cue-row.editing {
    outline: 2px dashed var(--accent);
    outline-offset: -3px;
  }
  .cue-row.active {
    border-inline-end: 3px solid var(--accent);
  }
  .cps {
    display: flex;
    flex-direction: column;
    gap: 1px;
    font-size: 11px;
  }
  .issue {
    font-weight: 700;
    color: var(--text-faint);
  }
  .issue.violation {
    color: var(--err);
  }
  .issue.advisory {
    color: var(--warn);
  }
  .empty {
    padding: 16px;
    color: var(--text-muted);
  }
  @container cue-table (max-width: 1180px) {
    .table-tools:has(.review-controls) .cue-count {
      display: none;
    }
  }
  @container cue-table (max-width: 900px) {
    .cue-count {
      display: none;
    }
    .list-filter {
      flex: 1 1 80px;
      width: 80px;
    }
  }
</style>
