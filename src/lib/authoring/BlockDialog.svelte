<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import {
    chooseFile,
    blockStart,
    blockView,
    blockCancel,
    type BlockSummary,
    type DocumentSnapshot,
    type MediaStatus,
  } from '../client';
  import ShotReview from './ShotReview.svelte';
  let {
    doc,
    status,
    settled,
    cuts,
    onseek,
    onaccept,
    onclose,
  }: {
    doc: DocumentSnapshot;
    status: MediaStatus;
    settled: number | null;
    cuts: readonly number[];
    onseek: (seconds: number) => Promise<boolean>;
    onaccept: (
      id: number,
      version: DocumentSnapshot,
      keep: boolean,
    ) => Promise<boolean>;
    onclose: () => Promise<void>;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'styles'));
  const original = untrack(() => doc);
  let dialog: HTMLDialogElement;
  let path = $state('');
  let first = $state(1),
    last = $state(1),
    referenceMs = $state(0),
    destinationMs = $state(
      untrack(() => Math.round((settled ?? 0) * 100) * 10),
    ),
    layerOffset = $state(0);
  let reuseStyles = $state(false),
    keep = $state(false),
    busy = $state(false),
    accepting = $state(false),
    picking = $state(false);
  let report = $state.raw<BlockSummary | null>(null);
  let error = $state('');
  let selected = $state(0);
  const row = $derived(report?.rows[selected]);
  let id: number | null = null;
  let epoch = 0;
  let alive = true;
  const stale = $derived(doc !== original);
  const locked = $derived(busy || accepting || picking || stale);
  function retire() {
    epoch++;
    if (id !== null) void blockCancel(id).catch(() => {});
    id = null;
    report = null;
    error = '';
    busy = false;
    keep = false;
  }
  onMount(() => {
    dialog.showModal();
    return () => {
      alive = false;
      retire();
    };
  });
  function explain(reason: unknown) {
    if (typeof reason !== 'string') return t('blockFailure');
    if (reason.startsWith('missingStyle:'))
      return t('sequenceStyle', { name: reason.slice('missingStyle:'.length) });
    switch (reason) {
      case 'stale':
        return t('outdated');
      case 'sequenceEncoding':
      case 'sequenceFormat':
      case 'sequenceRange':
      case 'sequenceTime':
      case 'sequenceLayer':
      case 'sequenceLimit':
      case 'sequenceFile':
      case 'sequenceTimeout':
        return t(reason);
      default:
        return t('blockFailure');
    }
  }
  async function choose() {
    picking = true;
    try {
      const next = await chooseFile('subtitles', path || doc.path);
      if (next && alive) {
        retire();
        path = next;
      }
    } catch (e) {
      error = explain(e);
    } finally {
      picking = false;
    }
  }
  async function preview() {
    retire();
    const current = epoch;
    busy = true;
    try {
      const ticket = await blockStart(
        original.generation,
        original.revision,
        path,
        { first, last, referenceMs, destinationMs, layerOffset, reuseStyles },
      );
      if (!alive || epoch !== current) {
        void blockCancel(ticket).catch(() => {});
        return;
      }
      id = ticket;
      while (alive && epoch === current) {
        const result = await blockView(ticket);
        if (epoch !== current) return;
        if (result) {
          selected = Math.max(
            0,
            result.rows.findIndex((r) => !r.comment),
          );
          report = result;
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 150));
      }
    } catch (e) {
      if (epoch === current) error = explain(e);
    } finally {
      if (epoch === current) busy = false;
    }
  }
  async function accept() {
    if (
      !report ||
      locked ||
      id === null ||
      (report.confirmCoordinates && !keep)
    )
      return;
    accepting = true;
    try {
      if (await onaccept(id, original, keep)) {
        id = null;
        await onclose();
      } else {
        retire();
        error = t('outdated');
      }
    } catch (e) {
      retire();
      error = explain(e);
    } finally {
      accepting = false;
    }
  }
</script>

<dialog
  bind:this={dialog}
  aria-label={t('blockTitle')}
  oncancel={(e) => {
    e.preventDefault();
    if (!accepting && !picking) void onclose();
  }}
>
  <header>
    <h2>{t('blockTitle')}</h2>
    <button disabled={accepting || picking} onclick={() => void onclose()}>
      {t('blockClose')}
    </button>
  </header>
  <div class="body">
    <form
      onsubmit={(e) => {
        e.preventDefault();
        if (!locked && path) void preview();
      }}
      oninput={retire}
    >
      <fieldset disabled={locked}>
        <button type="button" onclick={() => void choose()}>
          {t('blockChoose')}
        </button>
        <span class="filename" title={path}>
          {path.split(/[\\/]/).pop() || '—'}
        </span>
        <p>{t('blockHelp')}</p>
        <div class="fields">
          <label>
            {t('blockFirst')}<input
              type="number"
              min="1"
              required
              bind:value={first}
            />
          </label>
          <label>
            {t('blockLast')}<input
              type="number"
              min={first}
              max={first + 999}
              required
              bind:value={last}
            />
          </label>
          <label>
            {t('blockSource')}<input
              type="number"
              min="0"
              max="4294967290"
              step="10"
              required
              bind:value={referenceMs}
            />
          </label>
          <label>
            {t('blockDest')}<input
              type="number"
              min="0"
              max="4294967290"
              step="10"
              required
              bind:value={destinationMs}
            />
          </label>
          <label>
            {t('blockLayer')}<input
              type="number"
              min="-2147483648"
              max="2147483647"
              required
              bind:value={layerOffset}
            />
          </label>
          <button
            type="button"
            disabled={settled === null}
            onclick={() => {
              retire();
              destinationMs = Math.round((settled ?? 0) * 100) * 10;
            }}
          >
            {t('blockHere')}
          </button>
        </div>
        <label>
          <input type="checkbox" bind:checked={reuseStyles} />{t('blockReuse')}
        </label>
        <p>
          {t('blockShift', { ms: (destinationMs ?? 0) - (referenceMs ?? 0) })}
        </p>
      </fieldset>
      <button disabled={!path || locked}>{t('blockReview')}</button>
      {#if busy}<button type="button" onclick={retire}>
          {t('blockCancel')}
        </button>{/if}
      {#if report && !stale}
        <p>
          {report.sourceCanvas.join(' × ')} → {report.destinationCanvas.join(
            ' × ',
          )}
        </p>
        {#if report.confirmCoordinates}
          <label class="warning">
            <input
              type="checkbox"
              bind:checked={keep}
              oninput={(e) => e.stopPropagation()}
            />{t('blockKeep')}
          </label>
        {/if}
        {#each report.styles as style (style.name)}
          <div class={{ warning: style.conflict }}>
            {style.name} → {style.target} · {style.copied
              ? t('blockCopy')
              : t('blockExisting')}
          </div>
        {/each}
        <p>
          {t('blockFonts', { amount: report.attachments })}
          {report.fonts.join(' · ')}
        </p>
      {/if}
    </form>
    <div class="review">
      {#if report && row && !stale}
        <label>
          {t('blockEvents')}
          <select bind:value={selected}>
            {#each report.rows as r, i (i)}
              <option value={i}>
                {first + i} · {r.comment ? 'Comment' : 'Dialogue'} · {r.sample}
              </option>
            {/each}
          </select>
        </label>
        <p class="sample">
          {row.startMs}–{row.endMs} ms · {row.style} · {t('placeLayer')}
          {row.layer}<br />{row.sample}
        </p>
        <ShotReview
          {status}
          {settled}
          {cuts}
          {onseek}
          start={row.startMs}
          end={row.endMs}
        />
      {:else}<p>{t('blockHint')}</p>{/if}
    </div>
  </div>
  <footer>
    <div role="status">
      {stale && !accepting
        ? t('outdated')
        : error
          ? error
          : busy
            ? t('blockPending')
            : report
              ? t('blockCount', { amount: report.rows.length })
              : ''}
    </div>
    <button
      data-variant="primary"
      disabled={!report || locked || (report.confirmCoordinates && !keep)}
      onclick={() => void accept()}
    >
      {t('blockApply')}
    </button>
  </footer>
</dialog>

<style>
  dialog {
    width: min(980px, 95vw);
    height: min(680px, 92vh);
    padding: 0;
    border: 1px solid var(--line-strong);
    border-radius: 10px;
    color: var(--text);
    background: var(--surface-panel);
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
  }
  dialog[open] {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
  }
  header,
  footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
  }
  h2 {
    margin: 0;
    font-size: 1.28em;
  }
  footer {
    border-top: 1px solid var(--line);
    min-height: 5em;
  }
  [role='status'] {
    max-height: 4em;
    overflow: auto;
  }
  .body {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    border-top: 1px solid var(--line);
    overflow: auto;
  }
  form,
  .review {
    min-width: 0;
    overflow: auto;
    padding: 16px;
    scrollbar-gutter: stable;
  }
  .review {
    background: var(--surface-base);
  }
  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
    min-width: 0;
  }
  .fields {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    align-items: end;
    margin-bottom: 12px;
  }
  input[type='number'],
  select {
    display: block;
    width: 100%;
    margin-top: 4px;
  }
  button {
    white-space: normal;
    max-width: 100%;
    flex-shrink: 0;
  }
  footer button,
  header button {
    max-width: 50%;
  }
  p {
    line-height: 1.45;
    color: var(--text-muted);
  }
  .filename {
    margin-inline-start: 6px;
  }
  .sample {
    height: 4.5em;
    overflow: auto;
  }
  .warning {
    color: var(--warn);
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  @media (max-width: 750px), (max-height: 460px) {
    .body {
      display: block;
    }
    form,
    .review {
      overflow: visible;
    }
    header,
    footer {
      padding: 5px 10px;
    }
  }
</style>
