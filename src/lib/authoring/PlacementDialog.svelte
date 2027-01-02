<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import {
    cuePlacement,
    placementFrame,
    type DocumentSnapshot,
    type MediaStatus,
    type Placement,
    type PlacementView,
  } from '../client';
  import { srtEditing } from '../cues/extended-srt';
  import { atTime } from '../quality/timing-groups';
  import {
    defaultPoint,
    picturePoint,
    pictureSize,
    type Point,
  } from './picture';
  import AnchorKeys from './AnchorKeys.svelte';
  import AlignmentGrid from './AlignmentGrid.svelte';
  let {
    doc,
    selected,
    status,
    onapply,
    onclose,
  }: {
    doc: DocumentSnapshot;
    selected: number;
    status: Pick<
      MediaStatus,
      | 'session'
      | 'paused'
      | 'loaded'
      | 'positionSeconds'
      | 'seeking'
      | 'videoStream'
    >;
    onapply: (
      target: DocumentSnapshot,
      cue: number,
      change: Placement,
    ) => Promise<boolean>;
    onclose: () => Promise<void>;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'styles'));
  const target = untrack(() => doc);
  const initial = untrack(() => selected);
  const session = untrack(() => status.session);
  const clock = $derived(
    status.loaded && status.positionSeconds !== null
      ? Math.round(status.positionSeconds * 1000)
      : null,
  );
  const when = untrack(() => clock);
  const image = untrack(() =>
    when !== null &&
    status.videoStream !== null &&
    status.paused &&
    !status.seeking
      ? placementFrame(session, when)
      : null,
  );

  const original = target.cues.findIndex((c) => c.id === initial);
  const stack = when === null ? [] : atTime(target.cues, when);
  const outside = when !== null && !stack.includes(original);
  if (!stack.includes(original)) stack.unshift(original);
  let row = $state(original);
  const mode = $derived(srtEditing(target, target.cues[row]!.text));
  function initialPlacement(view: PlacementView) {
    return { ...structuredClone(view.placement), extended: mode.extended };
  }
  let view = $state.raw<PlacementView | null>(null);
  let draft = $state<Placement | null>(null);
  let problem = $state('');
  let busy = $state(false);
  let dialog: HTMLDialogElement;
  let board: HTMLButtonElement;
  let width = $state(0),
    height = $state(0);
  let aspect = $state<number | null>(null);
  let zoom = $state(1),
    step = $state(10),
    safe = $state(true),
    snap = $state(false);
  let drag = $state.raw<{
    id: number;
    point: Point | null;
    delta: Point;
  } | null>(null);
  let token = 0;
  let live = true;
  const stale = $derived(
    doc !== target ||
      selected !== initial ||
      session !== status.session ||
      clock !== when ||
      (status.loaded && (!status.paused || status.seeking)),
  );
  const canvas = $derived<Point>(view?.canvas ?? [384, 288]);
  const size = $derived(
    pictureSize(width, height, aspect ?? canvas[0] / canvas[1], zoom),
  );
  const anchor = $derived(draft?.anchor ?? view?.inherited ?? 2);
  const point = $derived<Point>(draft?.point ?? defaultPoint(anchor, canvas));
  const locked = $derived(
    stale ||
      busy ||
      !draft ||
      !!view?.rectangle ||
      (mode.prompt && !draft.extended),
  );
  const changed = $derived(
    !!draft &&
      !!view &&
      JSON.stringify({ ...draft, extended: false }) !==
        JSON.stringify(view.placement),
  );
  const page = $derived(Math.floor(stack.indexOf(row) / 100) * 100);
  const margins = $derived([
    t('visual_marginl'),
    t('visual_marginr'),
    t('visual_marginv'),
  ]);
  const grid = $derived(Math.max(1, Math.min(1000, Math.round(step || 1))));
  const canSwitch = $derived(!changed && !busy && !stale && stack.length > 1);
  async function load(index: number) {
    const pending = ++token;
    row = index;
    problem = '';
    view = null;
    draft = null;
    try {
      const data = await cuePlacement(
        target.generation,
        target.revision,
        target.cues[index]!.id,
      );
      if (!live || token !== pending) return;
      view = data;
      draft = initialPlacement(data);
    } catch {
      if (live && token === pending) problem = t('placeMoving');
    }
  }
  onMount(() => {
    dialog.showModal();
    void load(original);
    return () => {
      live = false;
      token++;
    };
  });
  function move(event: PointerEvent) {
    if (!drag || drag.id !== event.pointerId || locked || !draft) return;
    const rect = board.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    draft.point = picturePoint(
      rect,
      [event.clientX - drag.delta[0], event.clientY - drag.delta[1]],
      canvas,
      snap ? grid : 1,
    );
  }
  function start(event: PointerEvent) {
    if (!draft || drag || locked || event.button !== 0) return;
    const box = board.getBoundingClientRect();
    board.setPointerCapture(event.pointerId);
    const delta: Point =
      event.target === board
        ? [0, 0]
        : [
            event.clientX - box.left - (point[0] / canvas[0]) * box.width,
            event.clientY - box.top - (point[1] / canvas[1]) * box.height,
          ];
    drag = { id: event.pointerId, point: draft.point, delta };
    move(event);
  }
  function cancelDrag() {
    if (draft && drag) draft.point = drag.point;
    drag = null;
  }
  function nudge(event: KeyboardEvent) {
    if (locked || !draft || !event.key.startsWith('Arrow')) return;
    event.preventDefault();
    event.stopPropagation();
    const by = event.shiftKey ? grid : 1;
    const dx =
      event.key === 'ArrowRight' ? by : event.key === 'ArrowLeft' ? -by : 0;
    const dy =
      event.key === 'ArrowDown' ? by : event.key === 'ArrowUp' ? -by : 0;
    draft.point = [
      Math.max(0, Math.min(canvas[0], point[0] + dx)),
      Math.max(0, Math.min(canvas[1], point[1] + dy)),
    ];
  }
  async function apply() {
    if (locked || !draft || !changed || drag) return;
    busy = true;
    try {
      if (await onapply(target, target.cues[row]!.id, $state.snapshot(draft)))
        await onclose();
      else problem = t('placeStale');
    } catch {
      problem = t('placeMoving');
    } finally {
      busy = false;
    }
  }
</script>

<dialog
  bind:this={dialog}
  aria-label={t('placeTitle')}
  oncancel={(event) => {
    event.preventDefault();
    if (!busy) void onclose();
  }}
>
  <header>
    <h2>{t('placeTitle')}</h2>
    <select
      aria-label={t('placeTarget')}
      disabled={!canSwitch}
      value={row}
      onchange={(event) => void load(Number(event.currentTarget.value))}
    >
      {#each stack.slice(page, page + 100) as i (i)}
        {const cue = $derived(target.cues[i]!)}
        <option value={i}>
          #{i + 1}
          {cue.style ?? ''} · {cue.text.slice(0, 72)}{outside && i === original
            ? ' · ' + t('placeOutside')
            : ''}
        </option>
      {/each}
    </select>
    <button
      disabled={!canSwitch}
      aria-label={t('placeCycle')}
      title={t('placeCycle')}
      onclick={() => load(stack[(stack.indexOf(row) + 1) % stack.length]!)}
    >
      ↻
    </button>
  </header>
  <div class="scroll">
    <div class="layout">
      <div class="stage">
        <div
          class="viewport"
          bind:clientWidth={width}
          bind:clientHeight={height}
        >
          <div
            class="space"
            style:width={size[0] + 'px'}
            style:height={size[1] + 'px'}
          >
            <button
              bind:this={board}
              class="picture"
              disabled={locked}
              aria-label={t('placeDrag')}
              onkeydown={nudge}
              onpointerdown={start}
              onpointermove={move}
              onpointerup={(e) => {
                if (drag?.id === e.pointerId) {
                  move(e);
                  drag = null;
                }
              }}
              onpointercancel={cancelDrag}
              onlostpointercapture={cancelDrag}
            >
              {#if image}<img
                  alt=""
                  src={image}
                  draggable={false}
                  onload={(e) => {
                    const el = e.currentTarget as HTMLImageElement;
                    aspect = el.naturalWidth / el.naturalHeight;
                  }}
                  onerror={() => (aspect = null)}
                  class={{ unavailable: !aspect }}
                />{/if}
              {#if safe}<span class="safe"></span>{/if}
              {#if snap}<span
                  class="grid"
                  style:background-size={(grid / canvas[0]) * 100 +
                    '% ' +
                    (grid / canvas[1]) * 100 +
                    '%'}
                ></span>{/if}
              {#if draft}
                <span
                  class="marker"
                  style:left={(100 * point[0]) / canvas[0] + '%'}
                  style:top={(100 * point[1]) / canvas[1] + '%'}
                >
                  <span
                    class="label"
                    style:transform={'translate(' +
                      -50 * ((anchor - 1) % 3) +
                      '%,' +
                      (-100 + 50 * Math.floor((anchor - 1) / 3)) +
                      '%)'}
                  >
                    {view?.label}
                  </span>
                </span>
              {/if}
            </button>
          </div>
        </div>
        <div class="caption">
          <strong>{canvas[0]} × {canvas[1]}</strong> · {t('placeOrigin')} · {aspect
            ? t('placeImage')
            : t('placeCanvas')}
        </div>
        <div class="tools">
          <label>
            {t('placeZoom')}<select bind:value={zoom}>
              {#each [1, 1.5, 2, 3] as z (z)}<option value={z}>
                  {z * 100}%
                </option>{/each}
            </select>
          </label>
          <label>
            <input type="checkbox" bind:checked={safe} />{t('placeGuide')}
          </label>
          <label>
            <input type="checkbox" bind:checked={snap} />{t('placeSnap')}
          </label>
          <label>
            {t('placeGrid')}<input
              type="number"
              min="1"
              max="1000"
              bind:value={step}
            />
          </label>
        </div>
        <p>{t('placeHint')}</p>
      </div>
      <div class="controls">
        {#if draft && view}
          {#if mode.prompt}<label>
              <input
                type="checkbox"
                disabled={busy || stale || !!view.rectangle}
                bind:checked={draft.extended}
              />{t('placeExtended')}
            </label>{/if}
          <AlignmentGrid
            value={anchor}
            disabled={locked}
            onchange={(n) => {
              if (draft) draft.anchor = n;
            }}
          />
          <AnchorKeys
            disabled={locked || !!drag}
            onanchor={(code) => {
              if (draft) draft.anchor = code;
            }}
          />
          <label>
            <input
              disabled={locked}
              type="checkbox"
              checked={!!draft.point}
              onchange={(e) => {
                if (draft)
                  draft.point = e.currentTarget.checked ? [...point] : null;
              }}
            />{t('placePosition')}
          </label>
          {#each ['X', 'Y'] as name, i (name)}
            <label>
              {name}<input
                type="number"
                min="-1000000"
                max="1000000"
                step="any"
                disabled={locked}
                value={point[i]}
                onchange={(e) => {
                  if (!draft) return;
                  if (
                    !e.currentTarget.validity.valid ||
                    !e.currentTarget.value
                  ) {
                    e.currentTarget.value = String(point[i]);
                    return;
                  }
                  const next: Point = [...point];
                  next[i] = e.currentTarget.valueAsNumber;
                  draft.point = next;
                }}
              />
            </label>
          {/each}
          {#each draft.margins as margin, i (i)}
            {#if margin !== null}<label>
                {margins[i]}<input
                  type="number"
                  min="0"
                  max="99999"
                  disabled={locked}
                  value={margin}
                  onchange={(e) => {
                    if (
                      draft &&
                      e.currentTarget.validity.valid &&
                      e.currentTarget.value
                    )
                      draft.margins[i] = e.currentTarget.valueAsNumber;
                    else e.currentTarget.value = String(margin);
                  }}
                />
              </label>{/if}
          {/each}
          {#if draft.layer !== null}<label>
              {t('placeLayer')}<input
                type="number"
                min="-2147483648"
                max="2147483647"
                disabled={locked}
                value={draft.layer}
                onchange={(e) => {
                  if (
                    draft &&
                    e.currentTarget.validity.valid &&
                    e.currentTarget.value
                  )
                    draft.layer = e.currentTarget.valueAsNumber;
                  else e.currentTarget.value = String(draft?.layer);
                }}
              />
            </label>{/if}
          <button
            disabled={locked}
            onclick={() => {
              if (draft) {
                draft.anchor = null;
                draft.point = null;
              }
            }}
          >
            {t('placeReset')}
          </button>
          <button
            disabled={busy || !changed}
            onclick={() => {
              if (view) draft = initialPlacement(view);
            }}
          >
            {t('placeDiscard')}
          </button>
        {/if}
      </div>
    </div>
    <div role="status">
      {stale
        ? t('placeStale')
        : problem ||
          (view?.rectangle
            ? t('placeRectangle') + ' ' + view.rectangle
            : view?.assumed
              ? t('placeAssumed')
              : '')}
    </div>
  </div>
  <footer>
    <button disabled={busy} onclick={onclose}>{t('selectionCancel')}</button>
    <button
      class="apply"
      disabled={locked || !changed || !!drag}
      onclick={apply}
    >
      {t('placeApply')}
    </button>
  </footer>
</dialog>

<style>
  dialog {
    width: min(920px, 95vw);
    max-width: 95vw;
    height: min(630px, 94vh);
    max-height: 94vh;
    padding: 0;
    box-sizing: border-box;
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
  header,
  footer,
  .tools,
  label {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
  }
  header,
  footer {
    padding: 10px 14px;
    justify-content: space-between;
    border-bottom: 1px solid var(--line);
    flex: none;
  }
  header select {
    flex: 1;
    min-width: 60px;
  }
  h2 {
    margin: 0 6px 0 0;
    font-size: 16px;
    max-width: 43%;
    overflow-wrap: anywhere;
  }
  footer {
    border-top: 1px solid var(--line);
    border-bottom: 0;
  }
  .scroll {
    flex: 1;
    overflow: auto;
    scrollbar-gutter: stable;
    container-type: inline-size;
    padding: 14px;
  }
  .layout {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(210px, 26%);
    gap: 18px;
  }
  .stage {
    min-width: 0;
  }
  .viewport {
    height: clamp(170px, 49vh, 350px);
    overflow: auto;
    background: #080b0f;
    display: flex;
  }
  .space {
    margin: auto;
    flex: none;
  }
  .picture {
    position: relative;
    padding: 0;
    display: block;
    width: 100%;
    height: 100%;
    overflow: hidden;
    touch-action: none;
    cursor: crosshair;
    border: none;
    border-radius: 0;
    background: #1a3145;
    color: white;
    user-select: none;
    outline-offset: -3px;
  }
  img,
  .safe,
  .grid {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  img.unavailable {
    visibility: hidden;
  }
  .safe {
    inset: 5%;
    width: 90%;
    height: 90%;
    border: 1px dashed #ffffffab;
    box-sizing: border-box;
  }
  .grid {
    background-image:
      linear-gradient(to right, #ffffff30 1px, transparent 1px),
      linear-gradient(to bottom, #ffffff30 1px, transparent 1px);
  }
  .marker,
  .label {
    position: absolute;
    cursor: move;
  }
  .label {
    white-space: pre;
    left: 0;
    top: 0;
    padding: 3px 6px;
    background: #0009;
    text-shadow: 0 1px 3px black;
    font-size: clamp(13px, 2.8cqw, 26px);
    font-weight: bold;
    max-width: 74cqw;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .marker::after {
    content: '';
    position: absolute;
    left: -5px;
    top: -5px;
    width: 10px;
    height: 10px;
    background: var(--accent);
    border: 1px solid white;
    box-shadow: 0 0 2px black;
    border-radius: 50%;
  }
  .tools {
    flex-wrap: wrap;
    gap: 10px;
  }
  .controls {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }
  label {
    justify-content: space-between;
    overflow-wrap: anywhere;
  }
  .caption,
  p {
    margin: 8px 0;
    color: var(--text-muted);
  }
  input[type='number'] {
    width: 7em;
    min-width: 0;
  }
  button {
    white-space: normal;
    overflow-wrap: anywhere;
    max-width: 100%;
  }
  .apply {
    background: var(--accent);
    color: var(--accent-ink);
  }
  [role='status'] {
    overflow-wrap: anywhere;
    margin-top: 8px;
  }
  @container (max-width:620px) {
    .layout {
      grid-template-columns: minmax(0, 1fr);
    }
    .controls {
      max-width: 360px;
    }
    .viewport {
      height: 210px;
    }
  }
</style>
