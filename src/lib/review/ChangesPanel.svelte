<script lang="ts">
  import { formatTime, parseTime } from '../timeline/timeline';
  import type { ReviewSession } from './review-session.svelte';
  import CopyChange from './CopyChange.svelte';
  import CommentThreads from './CommentThreads.svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import { signedDelta, checkKey } from './presentation';
  import KindChip from './KindChip.svelte';
  import TimingDiagram from './TimingDiagram.svelte';
  import ChangeDetail from './ChangeDetail.svelte';
  let {
    review,
    frameRate = null,
  }: { review: ReviewSession; frameRate?: number | null } = $props();
  let aligned = $state.raw<Awaited<
    ReturnType<ReviewSession['referenceRows']>
  > | null>(null);
  let failed = $state(false);
  $effect(() => {
    aligned = null;
    failed = false;
    const translation = review.translation;
    const page = review.page;
    if (
      !translation ||
      !review.showReference ||
      review.loadingPage ||
      !page?.rows.length
    )
      return;
    let active = true;
    void review.referenceRows(page, translation.epoch).then(
      (rows) => {
        if (active) aligned = rows;
      },
      () => {
        if (active) failed = true;
      },
    );
    return () => {
      active = false;
    };
  });
  let showDrafts = $state(false);
  // Clearing the last character must not collapse the list above the editor.
  function discardDraft(target: string) {
    review.drafts.delete(target);
    if (!review.drafts.size) showDrafts = false;
  }
  const text = $derived(interfaceText());
  const t = $derived(text.getFixedT(null, 'changes'));
  const kind = $derived(text.getFixedT(null, 'exchange'));
  const percent = $derived(
    new Intl.NumberFormat(text.language, {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    }),
  );
  const filters = [
    '',
    'text',
    'timing',
    'text_and_timing',
    'added',
    'removed',
    'split',
    'style',
  ] as const;
  const flags = [
    'ignore_tags',
    'ignore_line_breaks',
    'ignore_whitespace',
  ] as const;
  function filterName(value: Extract<ReviewSession['filter'], string> | '') {
    return !value
      ? t('all')
      : value === 'split'
        ? t('split')
        : kind(`kind_${value}`);
  }
  const rendering = $derived.by(() => {
    const notice = review.page?.renderingNotice;
    if (!notice) return null;
    if (notice.kind === 'across_formats') return t('across');
    const list = new Intl.ListFormat(text.language, { type: 'unit' });
    return t('rendering', {
      categories: list.format(notice.categories.map((category) => t(category))),
    });
  });
  type Scope = NonNullable<ReviewSession['scope']>;
  const selection = $derived<Scope>(
    review.scope ?? {
      kinds: typeof review.filter === 'string' ? [review.filter] : [],
      startMs: null,
      endMs: null,
      keepDiscussed: false,
      keepLocal: false,
    },
  );
  let picking = $state(false);
  let anchor = $state<number | null>(null);
  let start = $state('');
  let end = $state('');
  let invalid = $state(false);
  $effect(() => {
    const a = selection.startMs,
      b = selection.endMs;
    start = a == null ? '' : formatTime(a);
    end = b == null ? '' : formatTime(b);
    anchor = null;
    picking = false;
    invalid = false;
  });
  function update(patch: Partial<Scope>) {
    review.setFilter({ ...selection, ...patch });
  }
  function applyRange() {
    try {
      const startMs = start.trim() ? parseTime(start.trim()) : null;
      const endMs = end.trim() ? parseTime(end.trim()) : null;
      if ((startMs ?? 0) >= (endMs ?? Infinity)) {
        invalid = true;
        return;
      }
      update({ startMs, endMs });
    } catch {
      invalid = true;
    }
  }
  const width = $derived(review.summary?.overview.width_ms ?? 0);
  const buckets = $derived(review.summary?.overview.buckets ?? []);
  const maximum = $derived(Math.max(1, ...buckets.map((b) => b.total)));
  const colours = ['added', 'removed', 'group', 'text', 'style', 'timing'];
  const counts = $derived.by(() => {
    const rows =
      review.summary?.rows.filter((r) => r.kind !== 'unchanged') ?? [];
    return Object.fromEntries(
      filters.map((k) => [
        k,
        rows.filter(
          (r) =>
            !k ||
            r.kind === k ||
            (r.kind === 'text_and_timing' &&
              (k === 'text' || k === 'timing')) ||
            (k === 'split' && r.kind === 'merged'),
        ).length,
      ]),
    );
  });
</script>

<section
  data-comment-pane
  aria-label={t('title')}
  aria-busy={review.loadingPage}
>
  {#if review.revertDisabledReason}<p>{review.revertDisabledReason}</p>{/if}
  {#if review.page?.statistics}{const s = $derived(review.page.statistics)}
    <div class="overview">
      <p class="summary" data-failure={t('unavailable')}>
        <span class={{ concealed: review.failureDetail !== null }}>
          {t('count', { count: s.changes })} · {t('open', {
            count: review.page.discussion?.open ?? 0,
          })}
        </span>
        {#if review.failureDetail !== null}
          <span role="alert" title={review.failureDetail || undefined}>
            {t('unavailable')}
          </span>
        {/if}
      </p>
      {#if review.translation?.reference}
        <label>
          <input
            type="checkbox"
            checked={review.showReference}
            onchange={(e) =>
              void review.setDisplay('reference', e.currentTarget.checked)}
          />{t('showReference', {
            offset: signedDelta(review.translation.reference.offsetMs),
          })}
        </label>
        {#if failed}<p role="alert">{t('referenceFailure')}</p>{/if}
      {/if}
      {#if buckets.length}<div class="spark" aria-label={t('timeline')}>
          {#each buckets as bucket, i (i)}
            <button
              title={t('bucket', {
                changed: bucket.kinds.reduce((a, b) => a + b, 0),
                count: bucket.total,
                time: formatTime(i * (review.summary?.overview.width_ms ?? 0)),
              })}
              disabled={!picking && bucket.first == null}
              class={{
                marked:
                  anchor === i ||
                  ((selection.startMs != null || selection.endMs != null) &&
                    i * width < (selection.endMs ?? Infinity) &&
                    (i + 1) * width > (selection.startMs ?? 0)),
              }}
              style:height={`${(100 * bucket.total) / maximum}%`}
              onclick={() => {
                if (picking) {
                  if (anchor === null) anchor = i;
                  else
                    update({
                      startMs: Math.min(anchor, i) * width,
                      endMs: Math.min(
                        (Math.max(anchor, i) + 1) * width,
                        parseTime('9999:59:59.999'),
                      ),
                    });
                  return;
                }
                const row = review.summary?.rows.find(
                  (r) => r.index === bucket.first,
                );
                if (row) {
                  review.setTableFilter('changed');
                  void review.goToRow(row);
                }
              }}
            >
              {#each bucket.kinds as n, j (j)}{#if n}<i
                    style:height={`${(100 * n) / bucket.total}%`}
                    style:background={`var(--kind-${colours[j]})`}
                  ></i>{/if}{/each}
            </button>
          {/each}
        </div>{/if}
      <button onclick={() => void review.navigate(false)}>
        {t('previous')}
      </button><button onclick={() => void review.navigate(true)}>
        {t('next')}
      </button>
      {#if review.options}{const options = $derived(review.options)}
        <details>
          <summary>{t('options')}</summary>
          <button onclick={() => void review.sceneChanges(false)}>
            {t(review.sceneCount ? 'replaceScenes' : 'loadScenes')}
          </button>
          {#if review.sceneCount}
            <button onclick={() => void review.sceneChanges(true)}>
              {t('detachScenes')}
            </button>
            <p>{t('sceneInfo', { total: review.sceneCount })}</p>
          {/if}
          <p>
            {t('statistics', {
              original: s.original_cues,
              text: percent.format(s.text_percent ?? 0),
              timing: percent.format(s.timing_percent ?? 0),
              total: percent.format(s.total_percent ?? 0),
              added: s.added_cues,
            })}
          </p>
          {#if s.including_additions}
            {const inclusive = $derived(s.including_additions)}
            {const ratio = $derived(
              (count: number, value: number | null) =>
                `${count}/${inclusive.denominator} (${percent.format(value ?? 0)} %)`,
            )}
            <p>
              {t('includingAdditions', {
                text: ratio(inclusive.text_cues, inclusive.text_percent),
                timing: ratio(inclusive.timing_cues, inclusive.timing_percent),
                total: ratio(inclusive.changed_cues, inclusive.total_percent),
              })}
            </p>
          {/if}
          <button
            disabled={options.tolerance_ms === 0 &&
              flags.every((key) => !options[key])}
            onclick={() =>
              void review.setOptions({
                tolerance_ms: 0,
                ignore_whitespace: false,
                ignore_line_breaks: false,
                ignore_tags: false,
              })}
          >
            {t('strict')}
          </button>
          <label>
            {t('tolerance')}
            <input
              type="number"
              min="0"
              step="1"
              value={options.tolerance_ms}
              onchange={(e) => {
                const n = Number(e.currentTarget.value);
                if (Number.isInteger(n) && n >= 0 && n <= 4294967295)
                  void review.setOptions({ ...options, tolerance_ms: n });
              }}
            />
          </label>
          <button
            disabled={!frameRate}
            title={!frameRate ? t('media') : undefined}
            onclick={() => {
              if (frameRate)
                void review.setOptions({
                  ...options,
                  tolerance_ms: Math.floor(1000 / frameRate),
                });
            }}
          >
            {t('frame')}
          </button>
          {#each flags as key (key)}<label>
              <input
                type="checkbox"
                checked={options[key]}
                onchange={(e) =>
                  void review.setOptions({
                    ...options,
                    [key]: e.currentTarget.checked,
                  })}
              />{t(key)}
            </label>{/each}
        </details>{/if}
    </div>
    {#if !s.changes}<p>{t('empty')}</p>{/if}
    {#if rendering}<p>{rendering}</p>{/if}
  {:else if review.failureDetail !== null}
    <p role="alert" title={review.failureDetail || undefined}>
      {t('unavailable')}
    </p>
  {:else}<p>
      {review.attached || review.page?.working ? t('comparing') : t('attach')}
    </p>{/if}
  <div class="filters">
    {#if review.attached}
      <button
        class="drafts"
        data-size={t('unsent', { count: 999 })}
        disabled={!showDrafts && !review.drafts.size}
        aria-expanded={showDrafts}
        onclick={() => (showDrafts = !showDrafts)}
      >
        {t('unsent', { count: review.drafts.size })}
      </button>
    {/if}
    <nav aria-label={t('filters')}>
      {#each filters as value (value)}{const label = $derived(
          filterName(value),
        )}<button
          aria-label={label}
          data-count={counts[value]}
          style:--swatch={value
            ? `var(--kind-${value === 'split' ? 'group' : value === 'text_and_timing' ? 'text' : value})`
            : undefined}
          aria-pressed={!review.threadFilter && (review.filter ?? '') === value}
          onclick={() => review.setFilter(value || null)}
        >
          {#if value}<i class="swatch"></i>{/if}{label}
        </button>{/each}
      {#each ['open', 'commented'] as const as f (f)}<button
          aria-pressed={review.threadFilter === f}
          onclick={() => review.setFilter(null, f)}
        >
          {t(f === 'open' ? 'threads' : 'commented')}
        </button>{/each}
    </nav>
  </div>
  {#if review.attached}
    <details class="display-options">
      <summary>{text.t('settings:reviewDisplay')}</summary>
      <div>
        {#each ['inline', 'highlight', 'identifiers', 'characters', 'speed'] as const as name (name)}
          <label>
            <input
              type="checkbox"
              checked={review.display[name]}
              onchange={(e) =>
                void review.setDisplay(name, e.currentTarget.checked)}
            />{t(name)}
          </label>
        {/each}
      </div>
    </details>
    {#if review.displayStatus === 'displayFailed'}<p role="alert">
        {t('displayFailed')}
      </p>
    {:else if review.displayStatus}<span class="save-display" role="status">
        {t(review.displayStatus)}
      </span>{/if}
    <details class="scope filter-options">
      <summary>
        {t('combine')}
        {#if review.scope}
          · {selection.kinds.map(filterName).join(' + ') || t('all')}
          {#if selection.startMs !== null || selection.endMs !== null}
            · {selection.startMs === null ? '…' : formatTime(selection.startMs)} –
            {selection.endMs === null ? '…' : formatTime(selection.endMs)}{/if}
          {#if selection.keepDiscussed}
            · {t('keepDiscussed')}{/if}
          {#if selection.keepLocal}
            · {t('keepLocal')}{/if}
          {#if !review.loadingPage && review.bulkPage?.filter === review.filter}
            · {t('matches', { count: review.bulkPage.matched })}{/if}
        {/if}
      </summary>
      <div>
        {#each filters as value (value)}
          {#if value}
            <label>
              <input
                type="checkbox"
                checked={selection.kinds.includes(value)}
                onchange={(e) =>
                  update({
                    kinds: e.currentTarget.checked
                      ? [...selection.kinds, value]
                      : selection.kinds.filter((k) => k !== value),
                  })}
              />{filterName(value)}
            </label>
          {/if}
        {/each}
      </div>
      <div>
        <label>
          <input
            type="checkbox"
            checked={selection.keepDiscussed}
            onchange={(e) => update({ keepDiscussed: e.currentTarget.checked })}
          />{t('keepDiscussed')}
        </label>
        <label>
          <input
            type="checkbox"
            checked={selection.keepLocal}
            onchange={(e) => update({ keepLocal: e.currentTarget.checked })}
          />{t('keepLocal')}
        </label>
      </div>
      <div>
        <button
          aria-pressed={picking}
          onclick={() => {
            picking = !picking;
            anchor = null;
          }}
        >
          {t(
            picking
              ? anchor === null
                ? 'firstBucket'
                : 'lastBucket'
              : 'pickRange',
          )}
        </button>
        <label>
          {t('rangeStart')}<input
            placeholder="00:00:00.000"
            bind:value={start}
          />
        </label>
        <label>
          {t('rangeEnd')}<input placeholder="00:00:00.000" bind:value={end} />
        </label>
        <button onclick={applyRange}>{t('applyRange')}</button>
        <button onclick={() => update({ startMs: null, endMs: null })}>
          {t('clearRange')}
        </button>
        <button onclick={() => review.setFilter(null)}>
          {t('resetFilters')}
        </button>
      </div>
      {#if invalid}<p role="alert">{t('invalidRange')}</p>{/if}
    </details>
  {/if}
  {#if review.attached && showDrafts}
    <section class="unsent" aria-label={t('drafts')}>
      <p>
        {t(review.drafts.size ? 'draftHelp' : 'noDrafts')}
      </p>
      {#each review.drafts as [target, draft] (target)}
        <label>
          {draft.label}
          <textarea readonly value={draft.text}></textarea>
        </label>
        <button onclick={() => discardDraft(target)}>
          {text.t('comments:discard')}
        </button>
      {/each}
    </section>
  {/if}
  {#each review.page?.rows ?? [] as change, index (review.rowId(change))}{const block =
      $derived(review.page?.blocks?.find((b) => b.row === index))}
    {const summary = $derived(review.rowSummary(change))}
    {const context = $derived(review.page?.contextRows?.includes(index))}
    <article class={{ selected: review.activeRowId === review.rowId(change) }}>
      {#if context}<strong>{t('contextOnly')}</strong>{/if}
      {#if block}{const threadCount = $derived(
          review.page?.discussion?.blockCounts[block.block.first],
        )}
        <div class="block-card">
          {#if threadCount}<span>
              {text.t('comments:count', {
                count: threadCount,
              })}
            </span>{/if}
          {#if summary}<label
              class={{ reserved: review.expanded.includes(block.block.first) }}
            >
              <input
                type="checkbox"
                aria-label={t('checkedBlock')}
                checked={review.index.blocks
                  .get(block.block.first)
                  ?.every((r) => review.checked.has(checkKey(r)))}
                onchange={() => review.toggleCheck(summary, true)}
              />
              {t('checked')}
            </label>{/if}
          <button onclick={() => void review.select(change, block)}>
            {t('shift', {
              count: block.block.end - block.block.first,
              delta: signedDelta(block.block.delta_ms),
              start: formatTime(block.block.revised_start_ms),
              end: formatTime(block.block.revised_end_ms),
            })}
          </button>
          <button
            aria-expanded={review.expanded.includes(block.block.first)}
            onclick={() => review.toggleBlock(block.block.first)}
          >
            {review.expanded.includes(block.block.first)
              ? t('collapse')
              : t('expand')}
          </button>
          <button
            title={review.revertDisabledReason}
            disabled={!review.canRevert || review.loadingPage}
            onclick={() => void review.revertBlock(block.block.first)}
          >
            {t('revertBlock')}
          </button>
        </div>{/if}
      {#if !block || review.expanded.includes(block.block.first)}
        <div class="card-head">
          <button
            class="select"
            aria-pressed={review.rowId(change) === review.activeRowId}
            aria-label={t('select', { kind: kind(`kind_${change.kind}`) })}
            onclick={() => void review.select(change)}
          >
            {#if review.display.identifiers}<span>
                #{(change.revised[0] ?? change.original[0])!.source_index + 1}
              </span>
            {/if}<KindChip kind={change.kind} />
          </button>
          {#if summary && change.kind !== 'unchanged'}<label>
              <input
                type="checkbox"
                aria-label={t('checkedChange')}
                checked={review.checked.has(checkKey(summary))}
                onchange={() => review.toggleCheck(summary)}
              />
              {t('checked')}
            </label>{/if}
          {#if !context && change.kind !== 'unchanged'}<button
              class="revert"
              title={review.revertDisabledReason}
              disabled={!review.canRevert || review.loadingPage}
              onclick={() => void review.revert(change)}
            >
              {t('revert')}
            </button>{/if}
        </div>
        <ChangeDetail {change} {review} />
        <TimingDiagram {change} cuts={review.page?.sceneWindows?.[index]} />
        {#if review.showReference && review.translation && aligned?.[index]}
          <div class="reference">
            <strong>{t('reference')}</strong>
            {#each aligned[index] ?? [] as line (line.number)}
              <div dir="auto">#{line.number} · {line.text}</div>
            {:else}
              <div>{t('noReference')}</div>
            {/each}
          </div>
        {/if}
        <CopyChange
          {review}
          {change}
          reference={!!(
            review.showReference &&
            review.translation &&
            aligned?.[index]?.length
          )}
        />
        <CommentThreads {review} {change} />
      {/if}
    </article>{/each}
  {#if review.page?.discussion?.detached.length}<section
      class="detached"
      aria-label={t('detached')}
    >
      <h3>{t('detached')}</h3>
      {#each review.page.discussion.detached as thread (thread.id)}
        <article>
          {#if thread.anchor.kind === 'change'}{#each thread.anchor.original as q, i (i)}<pre>{t(
                  'originalCue',
                  { text: q.text },
                )}</pre>{/each}{/if}
          {#each thread.anchor.revised as q, i (i)}<pre>{t('revisedCue', {
                text: q.text,
              })}</pre>{/each}
          <button onclick={() => review.frameThread(thread)}>
            {t('go')}
          </button><CommentThreads {review} detached={thread} />
        </article>
      {/each}
    </section>{/if}
  {#if !review.threadFilter}<button
      title={review.revertDisabledReason}
      disabled={!review.canRevertPage}
      onclick={() => void review.revert(null)}
    >
      {typeof review.bulkPage?.filter === 'string'
        ? t('revertFiltered', {
            count: review.bulkPage.matched,
            filter: filterName(review.bulkPage.filter),
          })
        : t('revertAll', { count: review.bulkPage?.matched ?? 0 })}
    </button>{/if}
  {#if review.page}
    {#if review.page.total}
      {const index = $derived(
        review.page.rows.findIndex(
          (c) => review.rowId(c) === review.activeRowId,
        ),
      )}
      <p>
        {#if index >= 0}{t('stop', {
            number: review.offset + index + 1,
            total: review.page.total,
          })}{:else}{t('showing', {
            first: review.offset + 1,
            last: Math.min(
              review.offset +
                review.page.rows.length +
                (review.page.discussion?.detached.length ?? 0),
              review.page.total,
            ),
            total: review.page.total,
          })}{/if}
      </p>
    {/if}
  {/if}
  <div class="pages">
    <button
      disabled={review.offset === 0}
      onclick={() => (review.offset = Math.max(0, review.offset - 100))}
    >
      {t('previousPage')}
    </button><button
      disabled={!review.page || review.offset + 100 >= review.page.total}
      onclick={() => (review.offset += 100)}
    >
      {t('nextPage')}
    </button>
  </div>
  <label>
    <input type="checkbox" bind:checked={review.includeUnchanged} />{t(
      'unchanged',
    )}
  </label>
  <button
    disabled={!review.page?.statistics}
    onclick={() => void review.exportReport()}
  >
    {t('export')}
  </button>
</section>

<style>
  .scope,
  .display-options {
    margin: 4px 8px;
    font-size: 12px;
  }
  .scope summary,
  .display-options summary {
    cursor: pointer;
  }
  .scope div,
  .display-options div {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 4px 10px;
    margin-block: 6px;
  }
  .scope label,
  .display-options label {
    display: flex;
    align-items: center;
    gap: 4px;
  }
  .scope input:not([type]) {
    width: 14ch;
    font-variant-numeric: tabular-nums;
  }
  .spark button.marked {
    outline: 2px solid var(--accent);
    outline-offset: -2px;
  }
  .spark:has(button:enabled) button {
    min-height: 3px;
  }
  .save-display {
    font-size: 11px;
    margin-inline: 8px;
    color: var(--text-muted);
  }
  .reference {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    border-inline-start: 2px solid var(--line-strong);
    margin-block: 0.5em;
    padding-inline: 0.6em;
  }
  section[data-comment-pane] {
    container: changes / size;
    overflow-wrap: anywhere;
    scrollbar-gutter: stable;
    font-variant-numeric: tabular-nums;
  }
  /* Keep Tab within comparison options from scrolling the workspace.
     Comment threads manage their own scroll position for inline errors. */
  section[data-comment-pane]:has(> .overview details:focus-within) {
    scroll-padding-block: 8px;
  }
  section > .filters {
    flex-wrap: nowrap;
    align-items: center;
    padding-left: 8px;
  }
  button {
    white-space: normal;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .drafts {
    display: grid;
    grid-template-rows: auto 0;
    font-variant-numeric: tabular-nums;
  }
  .drafts::after {
    content: attr(data-size);
    visibility: hidden;
  }
  .drafts:not(:disabled) {
    border-color: var(--accent);
  }
  .unsent {
    height: 10rem;
    overflow-y: auto;
    padding: 4px 8px;
  }
  .unsent textarea {
    display: block;
    width: 100%;
  }
  .swatch {
    width: 7px;
    height: 7px;
    display: inline-block;
    border-radius: 2px;
    margin-right: 4px;
    background: var(--swatch);
  }
  nav {
    padding: 3px 8px 3px 0;
  }
  .block-card {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 5px;
    font-size: 11px;
  }
  .block-card button,
  .block-card label {
    font-size: 11px;
    margin: 0;
  }
  /* Keep the block actions fixed when the individual checkboxes appear. */
  .block-card .reserved {
    visibility: hidden;
  }
  .block-card button:not(:first-of-type) {
    flex: 1 1 0;
    min-width: 0;
    align-self: stretch;
  }
  .block-card button:first-of-type {
    flex: 1 0 100%;
    border: 0;
    background: transparent;
    font-weight: 600;
    text-align: left;
  }

  .overview summary {
    cursor: pointer;
  }
  .overview details,
  .overview > p {
    grid-column: 1 / -1;
  }
  .overview > button {
    font-size: 11px;
    padding: 1px 7px;
  }
  .detached pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  section > .overview {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    font-size: 11px;
    align-items: center;
    padding: 2px 8px;
    gap: 6px;
  }
  .overview p {
    margin: 0;
    font-size: 11px;
    line-height: 1.3;
  }
  /* A delayed rejection must not move filters under the pointer. */
  .summary {
    display: grid;
  }
  .summary span,
  .summary::after {
    grid-area: 1 / 1;
  }
  .summary::after {
    content: attr(data-failure);
  }
  .summary::after,
  .concealed {
    visibility: hidden;
  }
  [role='alert'] {
    color: var(--err);
  }
  .spark {
    grid-column: 1 / -1;
    min-width: 0;
    overflow: hidden;
    height: 18px;
    display: flex;
    align-items: flex-end;
    gap: 1px;
    border-bottom: 1px solid var(--line-strong);
    margin: 0;
  }
  .spark button {
    border: 0;
    border-radius: 1px 1px 0 0;
    padding: 0;
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column-reverse;
    background: var(--surface-pressed);
  }
  .filters button {
    max-width: none;
    flex: none;
    white-space: nowrap;
    padding: 1px 5px;
    border-radius: 999px;
    font-size: 11px;
  }
  nav button[aria-pressed='true'] {
    background: var(--selection);
    border-color: var(--accent);
  }
  nav button[data-count]::after {
    content: attr(data-count);
    display: inline-block;
    min-width: 2ch;
    padding-left: 4px;
    color: var(--text-muted);
    font-size: 10px;
  }
  article.selected {
    background: var(--selection);
    box-shadow: inset 3px 0 var(--accent);
  }
  article:hover {
    background: var(--surface-hover);
  }
  .card-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    font-size: 11px;
  }
  .card-head label {
    flex-shrink: 0;
    margin-left: auto;
  }
  .card-head button {
    font-size: 11px;
  }
  .select {
    background: transparent;
    border: 0;
    padding: 0;
    display: inline-flex;
    gap: 6px;
    align-items: center;
  }
  .select span {
    color: var(--text-muted);
    font-family: var(--font-mono);
  }
  .revert {
    opacity: 0;
  }
  article:hover .revert,
  article:focus-within .revert,
  article.selected .revert {
    opacity: 1;
  }

  section[data-comment-pane] > button {
    display: block;
    width: calc(100% - 16px);
    margin: 5px 8px;
  }
  section > .pages {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    padding: 0 8px;
  }
  section > label {
    margin-inline: 8px;
  }
  section > p {
    padding-inline: 0.6rem;
  }
  article {
    border-bottom: 1px solid var(--line-strong);
    padding: 4px 8px;
  }
  nav,
  section > div {
    display: flex;
    gap: 0.3rem;
    flex-wrap: wrap;
  }
  nav[aria-label] {
    min-width: 0;
    flex-wrap: nowrap;
    overflow-x: auto;
    scrollbar-width: thin;
    gap: 3px;
  }

  label {
    display: block;
    margin: 0.3rem 0;
  }
  input[type='number'] {
    width: 6rem;
  }
</style>
