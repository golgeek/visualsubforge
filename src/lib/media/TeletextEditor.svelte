<script lang="ts">
  import { onDestroy, untrack } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import {
    conversionStart,
    conversionView,
    conversionCancel,
    stlProof,
    placementFrame,
    type TextFormat,
  } from '../client';
  import type { DocumentSession } from '../document/document-session.svelte';
  import { place, request, type Draft } from '../authoring/stl-draft';
  import { stlLive, type StlFrame } from '../authoring/stl-live.svelte';
  import { pictureSize } from '../authoring/picture';
  import LineColor from '../cues/LineColor.svelte';
  import { copyPosition, moveFrame, translation } from './teletext-editor';

  let {
    subtitles,
    session,
    clock,
    disabled,
    formatText,
  }: {
    subtitles: DocumentSession;
    session: number;
    clock: number;
    disabled: boolean;
    formatText: ((style: TextFormat) => Promise<void>) | undefined;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'playback'));
  const doc = untrack(() => subtitles.snapshot);
  let draft = $state.raw(untrack(() => stlLive.forDocument(subtitles, doc)));
  let undo = $state.raw<Draft[]>([]);
  let redo = $state.raw<Draft[]>([]);
  let pending = $state(false);
  let rejected = $state(false);
  let alive = true;
  onDestroy(() => {
    alive = false;
  });
  const locked = $derived(
    disabled || pending || subtitles.snapshot !== doc || subtitles.dirty,
  );
  const frame = $derived.by(() => {
    const index = doc.cues.findIndex(
      (cue) => cue.startMs <= clock && clock < cue.endMs,
    );
    const current = stlLive.frames[index];
    return current?.rows.length && current.cueId === String(doc.cues[index]?.id)
      ? current
      : null;
  });
  const previous = $derived(
    draft.settings.placements.find((p) => p.cueId === frame?.cueId),
  );
  const selection = $derived(subtitles.selectedIds);

  // Never synthesize proof rows or carry over a QC pass. Use the same encoder
  // as Export, once per drop (including undo/redo). Nearest only affects this
  // private review; export still requires its own timing choice and review.
  async function apply(
    next: Draft | null,
    kind: 'edit' | 'undo' | 'redo' = 'edit',
  ) {
    if (locked || !next) return;
    const frames = stlLive.frames;
    const at = clock;
    const current = () =>
      alive &&
      !disabled &&
      !subtitles.dirty &&
      subtitles.snapshot === doc &&
      stlLive.enabled &&
      stlLive.frames === frames &&
      at === clock;
    pending = true;
    rejected = false;
    try {
      const id = await conversionStart(
        doc,
        { target: 'stl25', precision: 'nearest' },
        request(next),
      );
      let proof;
      try {
        const deadline = performance.now() + 30000;
        while (current() && performance.now() < deadline) {
          const view = await conversionView(id);
          if (view.phase === 'reviewing') {
            proof = await stlProof(id);
            break;
          }
          if (view.phase !== 'preparing') break;
          await new Promise((resolve) => setTimeout(resolve, 80));
        }
      } finally {
        await conversionCancel(id);
      }
      if (!current()) return;
      if (
        !proof?.quality ||
        proof.frames.length !== frames.length ||
        proof.frames.some((f, i) => f.cueId !== frames[i]!.cueId)
      ) {
        rejected = true;
        return;
      }
      undo = kind === 'undo' ? undo.slice(0, -1) : [...undo.slice(-19), draft];
      redo =
        kind === 'undo'
          ? [...redo, draft]
          : kind === 'redo'
            ? redo.slice(0, -1)
            : [];
      draft = next;
      stlLive.remember(next);
      stlLive.show(doc, proof);
    } catch {
      if (current()) rejected = true;
    } finally {
      pending = false;
    }
  }
  function move(dx: number, dy: number) {
    if (locked || !frame) return;
    const p = moveFrame(frame, previous, dx, dy);
    if (p) void apply(place(draft, p.cueId, p.row, p.align, p.offsets));
  }

  let width = $state(0),
    height = $state(0);
  let aspect = $state<number | null>(null);
  let unavailable = $state(false);
  const size = $derived(pictureSize(width, height, aspect ?? 16 / 9, 1));
  const image = $derived(placementFrame(session, clock));
  const palette = [
    '#fff',
    '#f33',
    '#0f0',
    '#ff0',
    '#668aff',
    '#f0f',
    '#0ff',
    '#fff',
  ];
  let safe = $state(true);
  let board: HTMLDivElement;
  let drag = $state.raw<{
    id: number;
    frame: StlFrame;
    x: number;
    y: number;
    dx: number;
    dy: number;
  } | null>(null);
  const delta = $derived(
    frame && drag?.frame === frame
      ? translation(frame, previous, drag.dx, drag.dy)
      : null,
  );
  function start(e: PointerEvent & { currentTarget: HTMLButtonElement }) {
    if (locked || !frame || drag || !e.isPrimary || e.button !== 0) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag = { id: e.pointerId, frame, x: e.clientX, y: e.clientY, dx: 0, dy: 0 };
  }
  function slide(e: PointerEvent, drop = false) {
    if (!drag || drag.id !== e.pointerId) return;
    const rect = board.getBoundingClientRect();
    if (locked || frame !== drag.frame || !rect.width || !rect.height) {
      drag = null;
      return;
    }
    const dx = ((e.clientX - drag.x) * 40) / rect.width;
    const dy = ((e.clientY - drag.y) * 23) / rect.height;
    if (drop) {
      drag = null;
      move(dx, dy);
    } else drag = { ...drag, dx, dy };
  }
  function cancel(e: PointerEvent) {
    if (drag?.id === e.pointerId) drag = null;
  }
  function nudge(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft');
    const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp');
    if (!dx && !dy && e.key !== 'Escape') return;
    e.preventDefault();
    e.stopPropagation();
    if (e.key === 'Escape') drag = null;
    else if (!drag) move(dx, dy);
  }
</script>

<div class="studio">
  <div class="viewport" bind:clientWidth={width} bind:clientHeight={height}>
    <div
      class="board"
      bind:this={board}
      role="group"
      aria-label={t('placementGrid')}
      style:width={size[0] + 'px'}
      style:height={size[1] + 'px'}
    >
      {#key image}
        <img
          src={image}
          alt=""
          draggable={false}
          onload={(e) => {
            const el = e.currentTarget as HTMLImageElement;
            aspect = el.naturalWidth / el.naturalHeight;
            unavailable = false;
          }}
          onerror={() => {
            aspect = null;
            unavailable = true;
          }}
        />
      {/key}
      <div class="grid"></div>
      {#if safe}<div class="action-safe"></div>
        <div class="title-safe"></div>{/if}
      {#each frame?.rows ?? [] as row, i (i)}
        <button
          type="button"
          class="line"
          disabled={locked}
          style:left={`${(row.column + (delta?.x ?? 0)) * 2.5}%`}
          style:top={`${((row.row - 1 + (delta?.y ?? 0)) * 100) / 23}%`}
          style:width={`${row.characters * 2.5}%`}
          style:color={palette[row.color]}
          aria-label={`${t('moveTeletext')} · ${row.text}`}
          title={t('moveHelp')}
          onpointerdown={start}
          onpointermove={(e) => slide(e)}
          onpointerup={(e) => slide(e, true)}
          onpointercancel={cancel}
          onlostpointercapture={cancel}
          onkeydown={nudge}
        >
          {#each [...row.text] as char, j (j)}<span>{char}</span>{/each}
        </button>
      {/each}
    </div>
  </div>
  <div class="tools" aria-busy={pending}>
    {#if frame}
      {const first = $derived(frame.rows[0]!)}
      <strong title={t('moveHelp')}>
        #{frame.cueId} · {t('placementAt', {
          row: first.row + (delta?.y ?? 0),
          column: first.column + 1 + (delta?.x ?? 0),
        })}
      </strong>
    {:else}<span>{t('noTeletextCue')}</span>{/if}
    {#if pending}<span role="status">{t('checkingPlacement')}</span>
    {:else if rejected}<span role="alert">{t('placementRejected')}</span>{/if}
    {#if unavailable}<span>{t('noPicture')}</span>{/if}
    <div class="history">
      <button
        type="button"
        disabled={locked || !undo.length}
        aria-label={t('undoPlacement')}
        title={t('undoPlacement')}
        onclick={() => apply(undo.at(-1)!, 'undo')}
      >
        ↶
      </button>
      <button
        type="button"
        disabled={locked || !redo.length}
        aria-label={t('redoPlacement')}
        title={t('redoPlacement')}
        onclick={() => apply(redo.at(-1)!, 'redo')}
      >
        ↷
      </button>
      <button
        type="button"
        disabled={locked || !previous}
        aria-label={t('resetPlacement')}
        title={t('resetPlacement')}
        onclick={() =>
          previous && apply(place(draft, previous.cueId, null, 2, []))}
      >
        {t('resetShort')}
      </button>
    </div>
    <label title={t('safeHelp')}>
      <input type="checkbox" bind:checked={safe} />{t('safeGuides')}
    </label>
    {#if frame && selection.size > 1 && selection.has(Number(frame.cueId))}
      <button
        type="button"
        disabled={locked}
        title={t('copyPlacement')}
        onclick={() =>
          frame && apply(copyPosition(draft, frame, stlLive.frames, selection))}
      >
        {t('selectionShort', { total: selection.size })}
      </button>
    {/if}
    {#if formatText && frame && String(subtitles.selected) === frame.cueId && doc.format?.name !== 'vtt'}
      <div title={t('colorHelp')}>
        <LineColor
          disabled={locked}
          {doc}
          text={subtitles.text}
          format={formatText}
        />
      </div>
    {/if}
    {#if undo.length || redo.length}<span role="status">
        {t('placementSaved')}
      </span>{/if}
  </div>
</div>

<style>
  .studio {
    display: flex;
    flex: 1;
    min-height: 0;
    min-width: 0;
    z-index: 1;
    background: var(--surface-video);
  }
  .viewport {
    display: grid;
    place-items: center;
    flex: 1;
    min-width: 0;
    overflow: hidden;
  }
  .board {
    position: relative;
    overflow: hidden;
    container-type: size;
  }
  img,
  .grid,
  .action-safe,
  .title-safe {
    position: absolute;
    inset: 0;
    pointer-events: none;
  }
  img {
    width: 100%;
    height: 100%;
  }
  .grid {
    background-image:
      linear-gradient(to right, #fff4 1px, transparent 1px),
      linear-gradient(to bottom, #fff4 1px, transparent 1px);
    background-size: 2.5% calc(100% / 23);
  }
  .action-safe {
    inset: 5%;
    border: 1px dashed #7eeaff;
  }
  .title-safe {
    inset: 10%;
    border: 1px dashed #ffbf54;
  }
  .board .line {
    position: absolute;
    display: flex;
    align-items: center;
    height: calc(200% / 23);
    min-height: 0;
    min-width: 0;
    background: #000;
    border: 0;
    border-radius: 0;
    padding: 0;
    gap: 0;
    outline: 1px solid #7eeaff;
    font: bold min(4cqw, 8cqh) monospace;
    white-space: pre;
    touch-action: none;
    user-select: none;
    cursor: grab;
  }
  .line:active,
  .line:focus-visible {
    cursor: grabbing;
    outline: 2px solid #ffbf54;
  }
  .line span {
    flex: 1;
    text-align: center;
    min-width: 0;
  }
  .tools {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 4px;
    width: min(132px, 42%);
    overflow: auto;
    background: var(--surface-raised);
    font-size: 11px;
    overflow-wrap: anywhere;
  }
  .tools strong {
    font-variant-numeric: tabular-nums;
  }
  .tools label,
  .history {
    display: flex;
    gap: 3px;
    align-items: center;
    flex-wrap: wrap;
  }
  .tools :global(button:not([popover] button)) {
    font-size: 11px;
    min-height: 22px;
    padding: 1px 4px;
  }
  .tools [role='alert'] {
    color: var(--text);
    font-weight: bold;
  }
</style>
