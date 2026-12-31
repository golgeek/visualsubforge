<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import {
    motionView,
    type Motion,
    type MotionView,
    type DocumentSnapshot,
    type Cue,
    type MediaStatus,
  } from '../client';
  import { defaultPoint } from './picture';
  import { importTrack, locationAt, proximity } from './motion';
  import ShotReview from './ShotReview.svelte';
  let {
    doc,
    cue,
    status,
    settled,
    cuts,
    onseek,
    onapply,
    onclose,
  }: {
    doc: DocumentSnapshot;
    cue: Cue;
    status: MediaStatus;
    settled: number | null;
    cuts: readonly number[];
    onseek: (seconds: number) => Promise<boolean>;
    onapply: (
      version: DocumentSnapshot,
      id: number,
      motion: Motion,
      links: number[],
    ) => Promise<boolean>;
    onclose: () => Promise<void>;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'styles'));
  const original = untrack(() => doc);
  const main = untrack(() => cue);
  const session = untrack(() => status.session);
  const duration = main.endMs - main.startMs;
  const rows = original.cues.filter(
    (c) => c.id !== main.id && c.startMs < main.endMs && c.endMs > main.startMs,
  );
  const neighbors = rows.slice(0, 64);
  const cutTimes = $derived(
    cuts
      .filter((s) => s * 1000 >= main.startMs && s * 1000 < main.endMs)
      .slice(0, 64)
      .flatMap((s) => [s * 1000 - 1, s * 1000]),
  );
  let dialog: HTMLDialogElement;
  let view = $state.raw<MotionView>();
  let nearby = $state.raw<(MotionView | null)[]>([]);
  let draft = $state<Motion>();
  let loading = $state(true);
  let applying = $state(false);
  let problem = $state('');
  let confirmed = $state(false);
  let links = $state<number[]>([]);
  let track = $state('');
  let alive = true;
  const stale = $derived(
    doc !== original || cue.id !== main.id || session !== status.session,
  );
  const proposal = $derived(view && draft ? { ...view, motion: draft } : null);
  const trackData = $derived(importTrack(track, duration));
  const conflicts = $derived.by(() => {
    const plan = proposal;
    if (!plan) return [];
    return neighbors.map((c, i) => {
      const other = nearby[i];
      if (!other) return null;
      return proximity(main, plan, c, other, cutTimes);
    });
  });
  const needsReview = $derived(
    links.length > 0 ||
      conflicts.some((n) => n !== null) ||
      rows.length > 64 ||
      nearby.some((n) => !n),
  );
  const badBounds = $derived(
    !!draft?.bounds &&
      (draft.bounds[0] >= draft.bounds[1] || draft.bounds[1] > duration),
  );
  const locked = $derived(
    main.assignment?.locked &&
      (!!draft?.end !== !!view?.motion.end ||
        JSON.stringify(draft?.bounds) !== JSON.stringify(view?.motion.bounds)),
  );
  const disabled = $derived(
    !draft ||
      loading ||
      applying ||
      stale ||
      badBounds ||
      locked ||
      links.length > 32 ||
      (needsReview && !confirmed),
  );
  const transforms = $derived([
    ['rotation', t('motionRoll')],
    ['pitch', t('motionPitch')],
    ['yaw', t('motionYaw')],
    ['scaleX', t('motionScaleX')],
    ['scaleY', t('motionScaleY')],
  ] as const);
  let explicitStart = false;
  function reset() {
    if (!view) return;
    const value = structuredClone(view.motion);
    explicitStart = !!value.start;
    value.start ??= defaultPoint(view.anchor, view.canvas);
    draft = value;
    confirmed = false;
    links = [];
    problem = '';
  }
  onMount(() => {
    dialog.showModal();
    void motionView(original.generation, original.revision, [
      main.id,
      ...neighbors.map((c) => c.id),
    ])
      .then(([first, ...others]) => {
        if (!alive || !first) return;
        view = first;
        nearby = others;
        reset();
      })
      .catch(() => (problem = t('outdated')))
      .finally(() => (loading = false));
    return () => {
      alive = false;
    };
  });
  function chooseLinked(id: number, checked: boolean) {
    links = checked ? [...links, id] : links.filter((n) => n !== id);
    confirmed = false;
  }
  function update() {
    confirmed = false;
    problem = '';
  }
  async function apply() {
    if (disabled || !draft || !dialog.querySelector('form')?.reportValidity())
      return;
    applying = true;
    try {
      const edit = $state.snapshot(draft);
      if (!explicitStart && !edit.end) edit.start = null;
      if (await onapply(original, main.id, edit, [...links])) await onclose();
      else problem = t('outdated');
    } catch (e) {
      problem = String(e) === 'locked' ? t('motionLocked') : t('motionInvalid');
    } finally {
      applying = false;
    }
  }
  function clipping(clip: Motion['clip'], [w, h]: [number, number]) {
    return clip
      ? 'inset(' +
          [clip[1] / h, 1 - clip[2] / w, 1 - clip[3] / h, clip[0] / w]
            .map((n) => n * 100 + '%')
            .join(' ') +
          ')'
      : 'none';
  }
</script>

<dialog
  bind:this={dialog}
  aria-label={t('motionTitle')}
  oncancel={(e) => {
    e.preventDefault();
    if (!applying) void onclose();
  }}
>
  <header>
    <h2>{t('motionTitle')}</h2>
    <button disabled={applying} onclick={() => void onclose()}>
      {t('blockClose')}
    </button>
  </header>
  <div class="body">
    {#if view && draft?.start && proposal}
      {const [w, h] = $derived(view.canvas)}
      <form oninput={update} onsubmit={(e) => e.preventDefault()}>
        <fieldset disabled={applying || stale}>
          <strong>{w} × {h} · {t('placeLayer')} {view.layer}</strong>
          {#if view.assumed}<p class="warning">{t('placeAssumed')}</p>{/if}
          <div class="grid">
            {#each ['X', 'Y'] as axis, i (axis)}
              <label>
                {t('shotFirst')}
                {axis}<input
                  type="number"
                  required
                  step="any"
                  oninput={() => (explicitStart = true)}
                  bind:value={draft.start[i]}
                />
              </label>
            {/each}
          </div>
          <label>
            <input
              type="checkbox"
              checked={!!draft.end}
              onchange={(e) => {
                if (!draft?.start) return;
                draft.end = e.currentTarget.checked ? [...draft.start] : null;
                if (!draft.end) draft.bounds = null;
              }}
            />{t('motionMove')}
          </label>
          {#if draft.end}
            <div class="grid">
              {#each ['X', 'Y'] as axis, i (axis)}
                <label>
                  {t('shotLast')}
                  {axis}<input
                    type="number"
                    required
                    step="any"
                    bind:value={draft.end[i]}
                  />
                </label>
              {/each}
            </div>
            <label>
              <input
                type="checkbox"
                checked={!!draft.bounds}
                onchange={(e) => {
                  if (draft)
                    draft.bounds = e.currentTarget.checked
                      ? [0, duration]
                      : null;
                }}
              />{t('motionBounds')}
            </label>
            {#if draft.bounds}
              <div class="grid">
                {#each [t('shotFirst'), t('shotLast')] as title, i (i)}
                  <label>
                    {title} (ms)<input
                      type="number"
                      min="0"
                      max={duration}
                      required
                      bind:value={draft.bounds[i]}
                    />
                  </label>
                {/each}
              </div>
            {/if}
          {/if}
          <div class="grid">
            {#each transforms as [key, title] (key)}
              <label>
                {title}<input
                  type="number"
                  step="any"
                  placeholder="—"
                  min={key.startsWith('scale') ? 0.001 : -10000}
                  max="10000"
                  value={draft[key] ?? ''}
                  oninput={(e) => {
                    if (draft)
                      draft[key] = e.currentTarget.value
                        ? e.currentTarget.valueAsNumber
                        : null;
                  }}
                />
              </label>
            {/each}
          </div>
          <label>
            <input
              type="checkbox"
              checked={!!draft.clip}
              onchange={(e) => {
                if (draft)
                  draft.clip = e.currentTarget.checked ? [0, 0, w, h] : null;
              }}
            />{t('motionClip')}
          </label>
          {#if draft.clip}
            <div class="grid">
              {#each ['X1', 'Y1', 'X2', 'Y2'] as name, i (name)}
                <label>
                  {name}<input
                    type="number"
                    required
                    bind:value={draft.clip[i]}
                  />
                </label>
              {/each}
            </div>
          {/if}
          <details>
            <summary>{t('motionCsv')}</summary>
            <p>{t('motionCsvHelp')}</p>
            <textarea
              aria-label={t('motionCsv')}
              maxlength="65536"
              rows="4"
              bind:value={track}></textarea>
            <p>
              {trackData
                ? t('motionDeviation', {
                    amount: trackData.count,
                    error: trackData.error,
                  })
                : t('motionCsvError')}
            </p>
            <button
              type="button"
              disabled={!trackData}
              onclick={() => {
                if (draft && trackData) {
                  explicitStart = true;
                  Object.assign(draft, structuredClone(trackData.path));
                  update();
                }
              }}
            >
              {t('motionLoad')}
            </button>
          </details>
        </fieldset>
      </form>
      <div class="review">
        <strong>{view.label || t('motionDrawing')}</strong>
        <ShotReview
          {status}
          {settled}
          {cuts}
          {onseek}
          aspect={w / h}
          start={main.startMs}
          end={main.endMs}
        >
          {#snippet overlay(ms)}
            {const [x, y] = $derived(locationAt(main, proposal, ms))}
            {const m = $derived(proposal.motion)}
            {const a = $derived(proposal.anchor - 1)}
            <div class="overlay" style:clip-path={clipping(m.clip, [w, h])}>
              <span
                style:left={(x / w) * 100 + '%'}
                style:top={(y / h) * 100 + '%'}
                style:transform-origin={(a % 3) * 50 +
                  '% ' +
                  (100 - Math.floor(a / 3) * 50) +
                  '%'}
                style:transform={'translate(' +
                  -(a % 3) * 50 +
                  '%,' +
                  (-100 + Math.floor(a / 3) * 50) +
                  '%) perspective(500px) rotateZ(' +
                  -(m.rotation ?? 0) +
                  'deg) rotateX(' +
                  (m.pitch ?? 0) +
                  'deg) rotateY(' +
                  (m.yaw ?? 0) +
                  'deg) scale(' +
                  (m.scaleX ?? 100) / 100 +
                  ',' +
                  (m.scaleY ?? 100) / 100 +
                  ')'}
              >
                {proposal.label || '◆'}
              </span>
            </div>
            <svg
              viewBox={'0 0 ' + w + ' ' + h}
              preserveAspectRatio="none"
              aria-hidden="true"
            >
              {#if m.start && m.end}<line
                  x1={m.start[0]}
                  y1={m.start[1]}
                  x2={m.end[0]}
                  y2={m.end[1]}
                />{/if}
              <circle cx={x} cy={y} r={w / 120} />
              {#if m.clip}<rect
                  x={m.clip[0]}
                  y={m.clip[1]}
                  width={Math.max(0, m.clip[2] - m.clip[0])}
                  height={Math.max(0, m.clip[3] - m.clip[1])}
                />{/if}
            </svg>
          {/snippet}
        </ShotReview>
        <p>{t('motionApprox')}</p>
        {#if rows.length}
          <strong>{t('motionStack')}</strong>
          <p>{t('motionLink')}</p>
          {#each neighbors as other, i (other.id)}
            {const info = $derived(nearby[i])}
            {const linkable = $derived(
              info?.motion.start &&
                view.motion.start &&
                other.startMs === main.startMs &&
                other.endMs === main.endMs,
            )}
            <label
              class={['stack', { warning: !info || conflicts[i] != null }]}
            >
              <input
                type="checkbox"
                disabled={!linkable ||
                  applying ||
                  (links.length >= 32 && !links.includes(other.id))}
                checked={links.includes(other.id)}
                onchange={(e) =>
                  chooseLinked(other.id, e.currentTarget.checked)}
              />
              {t('motionRow', { id: other.id, layer: info?.layer ?? '—' })} · {info?.label ||
                other.text.slice(0, 55)}
              {#if conflicts[i] != null}
                · {t('motionCollision', { ms: conflicts[i] })}{:else if !info}
                · {t('motionUnknown')}{/if}
            </label>
          {/each}
          {#if rows.length > 64}<p class="warning">{t('motionLimited')}</p>{/if}
        {/if}
      </div>
    {:else}
      <p class="message">
        {loading ? t('motionLoading') : t('motionUnsupported')}
      </p>
    {/if}
  </div>
  <footer>
    <div>
      {#if needsReview}<label>
          <input type="checkbox" bind:checked={confirmed} />{t('motionConfirm')}
        </label>{/if}
      <div role="status">
        {stale && !applying
          ? t('outdated')
          : locked
            ? t('motionLocked')
            : badBounds
              ? t('motionRange')
              : problem}
      </div>
    </div>
    <button disabled={!view || applying} onclick={reset}>
      {t('placeReset')}
    </button>
    <button data-variant="primary" {disabled} onclick={() => void apply()}>
      {t('motionApply')}
    </button>
  </footer>
</dialog>

<style>
  dialog {
    width: min(1024px, 95vw);
    height: min(704px, 94vh);
    border: 1px solid var(--line);
    border-radius: 8px;
    color: var(--text);
    background: var(--surface-panel);
    padding: 0;
    overflow-wrap: anywhere;
    font-variant-numeric: tabular-nums;
  }
  dialog[open] {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr) auto;
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  header,
  footer {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 10px 16px;
  }
  h2 {
    margin: 0;
    font-size: 1.26em;
  }
  footer {
    border-top: 1px solid var(--line);
    min-height: 5.5em;
  }
  footer > div {
    flex: 1;
    max-height: 4.5em;
    overflow: auto;
  }
  .body {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
    overflow: auto;
    border-top: 1px solid var(--line);
  }
  form,
  .review {
    padding: 14px;
    min-width: 0;
    overflow: auto;
    scrollbar-gutter: stable;
  }
  .review {
    background: var(--surface-base);
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 7px;
    margin: 10px 0;
  }
  input[type='number'],
  textarea {
    display: block;
    width: 100%;
    margin-top: 4px;
  }
  fieldset {
    margin: 0;
    padding: 0;
    border: 0;
    min-width: 0;
  }
  summary {
    cursor: pointer;
    color: var(--accent);
    margin-top: 12px;
  }
  .warning,
  [role='status'] {
    color: var(--warn);
  }
  p {
    line-height: 1.4;
    color: var(--text-muted);
  }
  .message {
    padding: 12px;
    grid-column: 1/-1;
  }
  .stack {
    display: block;
    overflow-wrap: anywhere;
    padding-block: 4px;
  }
  .overlay,
  svg {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    pointer-events: none;
  }
  .overlay span {
    position: absolute;
    white-space: pre;
    font-size: 6cqh;
    line-height: 1.2;
    color: white;
    text-shadow: 0 1px 3px black;
    font-weight: 650;
  }
  svg {
    fill: none;
    stroke: #ffad45;
  }
  svg > * {
    vector-effect: non-scaling-stroke;
    stroke-width: 2px;
  }
  svg line {
    stroke-dasharray: 4 4;
  }
  svg rect {
    stroke: #76dbd1;
  }
  button {
    white-space: normal;
    max-width: 100%;
  }
  footer button {
    max-width: 26%;
  }
  @media (max-width: 750px), (max-height: 480px) {
    .body {
      display: block;
    }
    form,
    .review {
      overflow: visible;
    }
    header,
    footer {
      padding: 6px 10px;
    }
  }
</style>
