<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import type { DocumentSnapshot } from '../client';
  import { formatTime } from '../timeline/timeline';
  import {
    atTime,
    styleIndices,
    sharedIntervals,
    suggestedRole,
    suggestion,
    type Assignment,
    type Role,
  } from './timing-groups';

  let {
    doc,
    selected,
    groupIds = null,
    playhead,
    frameRate,
    onclose,
    onapply,
    onjump,
  }: {
    doc: DocumentSnapshot;
    selected: number | null;
    groupIds?: number[] | null;
    playhead: number | null;
    frameRate: number | null;
    onclose: () => Promise<void>;
    onapply: (
      target: DocumentSnapshot,
      rows: (Assignment | null)[],
    ) => Promise<boolean>;
    onjump: (
      target: DocumentSnapshot,
      id: number,
      start: number,
      end: number,
    ) => Promise<void>;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'issues'));
  const target = untrack(() => doc);
  const cues = target.cues;
  const roles: Role[] = ['speech', 'sign', 'lyric', 'mask'];
  const styles = styleIndices(cues);
  // Page both lists so huge scripts never mount one control per cue.
  const examples = Array.from(styles.values(), (indices) => indices[0]!);
  let samplePage = $state(0);
  const spans = sharedIntervals(cues);
  const initial = untrack(() =>
    Math.max(
      0,
      cues.findIndex((c) => c.id === selected),
    ),
  );
  const cursor = untrack(() => playhead) ?? cues[initial]!.startMs;
  const atCursor = spans.findIndex((s) => s.start <= cursor && cursor < s.end);
  const next = spans.findIndex((s) => s.start > cursor);
  let interval = $state(atCursor);
  let time = $derived(interval < 0 ? cursor : spans[interval]!.start);
  let active = $derived(atTime(cues, time));
  let stack = $state(false);
  let row = $state(initial);
  let cue = $derived(cues[row]!);
  let sameStyle = $derived(styles.get(cue.style ?? undefined)!);
  let rows = $state.raw(cues.map((c) => c.assignment ?? null));
  let changed = $state(false);
  let busy = $state(false);
  let failed = $state(false);
  let stale = $derived(
    target.generation !== doc.generation || target.revision !== doc.revision,
  );
  const selectedRows = untrack(() => {
    const ids = new Set(groupIds);
    return cues.flatMap((cue, index) => (ids.has(cue.id) ? [index] : []));
  });
  let mode = $state<'cue' | 'style' | 'selection'>(
    selectedRows.length > 1
      ? 'selection'
      : !selectedRows.length && cues[initial]?.style
        ? 'style'
        : 'cue',
  );
  const draft = (i: number) => rows[i] ?? suggestion(suggestedRole(cues[i]!));
  let choice = $state({ ...draft(initial) });
  let valid = $derived(
    Number.isInteger(choice.group) && choice.group > 0 && choice.group <= 65535,
  );
  let dialog: HTMLDialogElement;
  let page = $state(0);
  const pageSize = 25;
  function choose(index: number) {
    row = index;
    choice = { ...draft(index) };
  }
  function stage(clear: boolean) {
    const updated = rows.slice();
    const item = clear ? null : { ...choice };
    for (const i of mode === 'selection'
      ? selectedRows
      : mode === 'style'
        ? sameStyle
        : [row])
      updated[i] = item;
    rows = updated;
    changed = true;
    failed = false;
  }
  function browse(direction: number) {
    if (!spans.length) return;
    const start =
      interval < 0
        ? (next < 0 ? spans.length : next) + (direction < 0 ? -1 : 0)
        : interval + direction;
    interval = (start + spans.length) % spans.length;
    page = 0;
  }
  function jump(index: number) {
    if (changed || busy || stale) return;
    const span = interval < 0 ? null : spans[interval]!;
    void onjump(
      target,
      cues[index]!.id,
      span?.start ?? time,
      span?.end ?? cues[index]!.endMs,
    );
  }
  async function save() {
    if (!changed || busy || stale) return;
    busy = true;
    try {
      if (await onapply(target, rows)) await onclose();
      else failed = true;
    } catch {
      failed = true;
    } finally {
      busy = false;
    }
  }
  onMount(() => dialog.showModal());
</script>

<dialog
  bind:this={dialog}
  aria-label={t('timingGroups')}
  oncancel={(event) => {
    event.preventDefault();
    if (!busy) void onclose();
  }}
>
  <header>
    <h2>{t('timingGroups')}</h2>
    <div class="bar">
      <button aria-pressed={!stack} onclick={() => (stack = false)}>
        {t('assign')}
      </button>
      <button aria-pressed={stack} onclick={() => (stack = true)}>
        {t('active')}
      </button>
    </div>
  </header>
  <div class="body">
    {#if target.groupsConflict}<p class="warn">{t('conflict')}</p>{/if}
    {#if !stack}
      <p>{t('groupsHelp')}</p>
      <div class="bar">
        <button
          disabled={row === 0}
          onclick={() => choose(row - 1)}
          aria-label={t('previousCue')}
        >
          ←
        </button>
        <label>
          {t('cueNumber')}
          <input
            type="number"
            min="1"
            max={cues.length}
            value={row + 1}
            onchange={(e) => {
              const number = e.currentTarget.valueAsNumber;
              if (
                Number.isInteger(number) &&
                number > 0 &&
                number <= cues.length
              )
                choose(number - 1);
              e.currentTarget.value = String(row + 1);
            }}
          />
        </label>
        <button
          disabled={row === cues.length - 1}
          onclick={() => choose(row + 1)}
          aria-label={t('nextCue')}
        >
          →
        </button>
        <span>{formatTime(cue.startMs)} – {formatTime(cue.endMs)}</span>
        {#if frameRate && frameRate > 0}<span>
            {t('estimatedFrame', {
              number: Math.floor((cue.startMs * frameRate) / 1000),
            })}
          </span>{/if}
      </div>
      <pre>{cue.text}</pre>
      <div class="fields">
        <label>
          {t('applyTo')}
          <select bind:value={mode}>
            {#if selectedRows.length > 1}<option value="selection">
                {t('groupSelection', { total: selectedRows.length })}
              </option>{/if}
            <option value="style">
              {t('styleCount', {
                name: cue.style || t('noStyle'),
                total: sameStyle.length,
              })}
            </option>
            <option value="cue">{t('onlyCue', { number: row + 1 })}</option>
          </select>
        </label>
        <label>
          {t('role')}
          <select bind:value={choice.role}>
            {#each roles as role (role)}<option value={role}>
                {t(role)}
              </option>{/each}
          </select>
        </label>
        <label>
          {t('group')}
          <input
            type="number"
            min="1"
            max="65535"
            step="1"
            bind:value={choice.group}
          />
        </label>
        <label>
          <input type="checkbox" bind:checked={choice.locked} />
          {t('locked')}
        </label>
      </div>
      <div class="bar">
        <button disabled={!valid || busy || stale} onclick={() => stage(false)}>
          {t('setGroup')}
        </button>
        <button disabled={busy || stale} onclick={() => stage(true)}>
          {t('clearGroup')}
        </button>
        <span aria-live="polite">
          {#if rows[row]}{t('assigned', {
              role: t(rows[row]!.role),
              group: rows[row]!.group,
            })}
            {rows[row]!.locked ? t('locked') : ''}{:else}{t('suggested', {
              role: t(suggestedRole(cue)),
            })}{/if}
        </span>
      </div>
      <p>{t('lockHelp')}</p>
      {#if examples.length > 1}
        <div class="bar">
          <strong>{t('styleExamples')}</strong>
          {#each examples.slice(samplePage, samplePage + pageSize) as index (index)}
            {const example = $derived(cues[index]!)}
            <button
              aria-pressed={example.style === cue.style}
              onclick={() => {
                mode = 'style';
                choose(index);
              }}
            >
              {t('styleCount', {
                name: example.style || t('noStyle'),
                total: styles.get(example.style ?? undefined)!.length,
              })} · {t(suggestedRole(example))}
            </button>
          {/each}
          {#if examples.length > pageSize}
            <button
              aria-label={t('previousStyles')}
              disabled={!samplePage}
              onclick={() => (samplePage -= pageSize)}
            >
              ←
            </button>
            <button
              aria-label={t('nextStyles')}
              disabled={samplePage + pageSize >= examples.length}
              onclick={() => (samplePage += pageSize)}
            >
              →
            </button>
          {/if}
        </div>
      {/if}
    {:else}
      <p>{t('visualHelp')}</p>
      <div class="bar">
        <button disabled={!spans.length} onclick={() => browse(-1)}>
          {t('earlier')}
        </button>
        <button disabled={!spans.length} onclick={() => browse(1)}>
          {t('later')}
        </button>
        <button
          onclick={() => {
            interval = atCursor;
            page = 0;
          }}
        >
          {t('playhead')}
        </button>
      </div>
      <p>
        {formatTime(time)}{interval < 0
          ? ''
          : ' – ' + formatTime(spans[interval]!.end)} · {t('shown', {
          total: active.length,
        })}
      </p>
      {#each active.slice(page, page + pageSize) as index (index)}
        <div class="line">
          <button
            disabled={changed || busy || stale}
            onclick={() => jump(index)}
          >
            {t('jump', { number: index + 1 })}
          </button><button
            onclick={() => {
              choose(index);
              mode = 'cue';
              stack = false;
            }}
          >
            {t('assign')}
          </button>
          <span>
            {cues[index]!.style || t('noStyle')} · {cues[index]!.text}
          </span>
        </div>
      {/each}
      {#if active.length > pageSize}
        <div class="bar">
          <button disabled={!page} onclick={() => (page -= pageSize)}>
            ←
          </button><button
            disabled={page + pageSize >= active.length}
            onclick={() => (page += pageSize)}
          >
            →
          </button>
        </div>
      {/if}
    {/if}
    {#if stale || failed}<p role="alert">{t('staleGroups')}</p>{/if}
  </div>
  <footer>
    <button disabled={busy} onclick={() => void onclose()}>
      {t('cancelGroups')}
    </button>
    <button disabled={!changed || busy || stale} onclick={() => void save()}>
      {target.groupsConflict ? t('replaceGroups') : t('applyGroups')}
    </button>
  </footer>
</dialog>

<style>
  dialog {
    width: min(680px, 95vw);
    height: min(550px, 94vh);
    max-width: 95vw;
    max-height: 94vh;
    box-sizing: border-box;
    padding: 0;
    overflow: hidden;
    background: var(--surface-raised);
    color: inherit;
    border: 1px solid var(--line);
    border-radius: 8px;
    font-size: 13px;
  }
  dialog[open] {
    display: flex;
    flex-direction: column;
  }
  h2 {
    margin: 0;
    font-size: 16px;
  }
  header,
  footer,
  .bar,
  .line {
    display: flex;
    gap: 8px;
    align-items: center;
    flex-wrap: wrap;
  }
  header,
  footer {
    padding: 10px 14px;
    justify-content: space-between;
    border-bottom: 1px solid var(--line);
    flex: none;
  }
  footer {
    border-top: 1px solid var(--line);
    border-bottom: 0;
    justify-content: flex-end;
  }
  .body {
    padding: 0 16px 14px;
    overflow: auto;
    scrollbar-gutter: stable;
    flex: 1;
    overflow-wrap: anywhere;
    line-height: 1.45;
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 200px), 1fr));
    align-items: center;
    gap: 10px;
    margin-bottom: 16px;
  }
  .fields label {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }
  .fields select {
    flex: 1;
    min-width: 0;
  }
  input[type='number'] {
    width: 7em;
  }
  pre {
    white-space: pre-wrap;
    overflow: auto;
    block-size: 3.4em;
    background: var(--surface-field);
    padding: 10px;
    border: 1px solid var(--line);
    border-radius: 4px;
  }
  .line {
    padding-block: 6px;
    border-top: 1px solid var(--line);
  }
  .line span {
    flex: 1 1 12em;
    min-width: 0;
  }
  button {
    max-width: 100%;
    overflow-wrap: anywhere;
    white-space: normal;
  }
  button[aria-pressed='true'],
  .warn {
    color: var(--accent-text);
  }
  @media (max-height: 400px) {
    h2 {
      display: none;
    }
    header,
    footer {
      padding: 5px 8px;
    }
  }
</style>
