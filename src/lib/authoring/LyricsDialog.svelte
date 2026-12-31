<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import {
    lyricReview,
    type Cue,
    type MediaAction,
    type MediaStatus,
    type DocumentSnapshot,
    type LyricSegment,
  } from '../client';
  import { boundaries, mark, splitLyric } from './lyrics';
  import LyricWave from './LyricWave.svelte';
  let {
    waveformGeneration,
    doc,
    cue,
    status,
    settled,
    oncommand,
    onapply,
    onclose,
  }: {
    waveformGeneration: number | null;
    doc: DocumentSnapshot;
    cue: Cue;
    status: MediaStatus;
    settled: number | null;
    oncommand: (action: MediaAction) => Promise<boolean>;
    onapply: (
      doc: DocumentSnapshot,
      cue: Cue,
      text: string,
    ) => Promise<boolean>;
    onclose: () => Promise<void>;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'styles'));
  const original = untrack(() => doc);
  const source = untrack(() => cue);
  const session = untrack(() => status.session);
  const locked = !!source.assignment?.locked;
  const duration = (source.endMs - source.startMs) / 10;
  let dialog: HTMLDialogElement;
  let input = $state<HTMLInputElement>();
  let parts = $state<LyricSegment[]>([]);
  let index = $state(0);
  let loading = $state(true);
  let applying = $state(false);
  let pending = $state(false);
  let playing = $state(false);
  let issue = $state('');
  let slider = $state(0);
  let alive = true;
  const times = $derived(boundaries(parts));
  const total = $derived(times.at(-1)?.end ?? 0);
  const current = $derived(parts[index]);
  const timing = $derived(times[index]);
  const stale = $derived(
    doc !== original || cue.id !== source.id || status.session !== session,
  );
  const busy = $derived(stale || loading || pending || applying);
  const playCs = $derived(
    settled === null
      ? null
      : Math.round((settled * 1000 - source.startMs) / 10),
  );
  const clock = $derived(playing ? (playCs ?? 0) : slider);
  const canTap = $derived(
    !locked &&
      !busy &&
      playing &&
      !!timing &&
      playCs !== null &&
      playCs >= timing.start &&
      playCs <= duration,
  );
  const review = (draft: LyricSegment[] | null) =>
    lyricReview(original.generation, original.revision, source.id, draft);
  onMount(() => {
    dialog.showModal();
    void review(null)
      .then((view) => {
        if (alive) parts = view.segments;
      })
      .catch(() => {
        issue = t('lyricUnsupported');
      })
      .finally(() => {
        loading = false;
      });
    return () => {
      alive = false;
      if (playing && status.session === session)
        void oncommand({ kind: 'stopRun' }).catch(() => {});
    };
  });
  function choose(i: number) {
    index = i;
    issue = '';
    if (!playing) slider = times[i]?.start ?? 0;
  }
  function move(end: number) {
    if (locked || busy) return;
    parts = mark(parts, index, end);
    if (!playing) slider = end;
  }
  function tap() {
    if (!canTap || playCs === null) return;
    move(playCs);
    if (index + 1 < parts.length) choose(index + 1);
  }
  function split() {
    if (!current || locked || !input) return;
    const pair = splitLyric(current, input.selectionStart ?? 0);
    if (!pair) {
      issue = t('lyricCursor');
      input.focus();
      return;
    }
    parts.splice(index, 1, ...pair);
    choose(index + 1);
    input.focus();
    input.setSelectionRange(0, 0);
  }
  function join() {
    const next = parts[index + 1];
    if (!current || !next || locked) return;
    parts.splice(index, 2, {
      ...current,
      text: current.text + next.text,
      cs: current.cs + next.cs,
    });
    choose(index);
  }
  function rest() {
    if (!current || locked) return;
    const cs = Math.min(10, Math.floor(current.cs / 2));
    current.cs -= cs;
    parts.splice(index, 0, { cs, text: '', sweep: false });
    choose(index);
  }
  function key(event: KeyboardEvent) {
    if (
      event.isComposing ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      event.repeat ||
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLSelectElement
    )
      return;
    if (event.key.toLowerCase() === 't') {
      event.preventDefault();
      event.stopPropagation();
      tap();
    }
  }
  async function playback(loop: boolean) {
    if (pending || session !== status.session) return false;
    pending = true;
    issue = '';
    try {
      const ok = await oncommand(
        loop
          ? {
              kind: 'startRun',
              start: source.startMs / 1000,
              end: source.endMs / 1000,
              looping: true,
              audition: 'whole',
            }
          : { kind: 'stopRun' },
      );
      if (!ok) {
        issue = t('lyricPlayback');
        return false;
      }
      if (!alive && loop) {
        if (session === status.session) await oncommand({ kind: 'stopRun' });
        return false;
      }
      if (!loop) slider = Math.min(duration, Math.max(0, clock));
      playing = loop;
      return true;
    } catch {
      issue = t('lyricPlayback');
      return false;
    } finally {
      pending = false;
    }
  }
  async function close() {
    if (applying || pending) return;
    if (playing && status.session === session) await playback(false);
    await onclose();
  }
  async function apply() {
    if (busy || !current) return;
    applying = true;
    issue = '';
    try {
      if (playing && !(await playback(false))) return;
      const view = await review($state.snapshot(parts));
      if (!alive || stale) return;
      if (
        view.text === source.text ||
        (await onapply(original, source, view.text))
      )
        await onclose();
      else issue = t('outdated');
    } catch {
      issue = t('lyricInvalid');
    } finally {
      applying = false;
    }
  }
</script>

<dialog
  bind:this={dialog}
  aria-label={t('lyricTitle')}
  onkeydown={key}
  oncancel={(e) => {
    e.preventDefault();
    void close();
  }}
>
  <header>
    <h2>{t('lyricTitle')}</h2>
    <button disabled={pending || applying} onclick={() => void close()}>
      {t('blockClose')}
    </button>
  </header>
  <div class="body">
    {#if current && timing}
      <div class="sample" aria-label={t('lyricPreview')} role="group">
        {#each parts as part, i (i)}
          {const start = $derived(times[i]!.start)}
          {const percent = $derived(
            clock < start
              ? 0
              : part.sweep && part.cs
                ? Math.min(100, ((clock - start) * 100) / part.cs)
                : 100,
          )}
          <span style:--filled={percent + '%'}>{part.text}</span>{/each}
      </div>
      <div class="scrub">
        <input
          type="range"
          min="0"
          max={Math.max(total, duration, 1)}
          aria-label={t('lyricPreview')}
          disabled={playing}
          value={clock}
          oninput={(e) => (slider = e.currentTarget.valueAsNumber)}
        />
        <span>{clock * 10} ms</span>
      </div>
      <div class="actions">
        <button
          aria-disabled={busy || !status.loaded || duration <= 0}
          onclick={() => {
            if (!busy && status.loaded && duration > 0) void playback(!playing);
          }}
        >
          {playing ? t('lyricStop') : t('lyricLoop')}
        </button>
        <button aria-disabled={!canTap} onclick={tap}>{t('lyricTap')}</button>
        <strong class={{ warning: total !== duration }}>
          {total * 10} / {duration * 10} ms · {total === duration
            ? t('lyricFits')
            : total > duration
              ? t('lyricOver', { ms: (total - duration) * 10 })
              : t('lyricGap', { ms: (duration - total) * 10 })}
        </strong>
      </div>
      <div class="strip" role="group" aria-label={t('lyricSegments')}>
        {#each parts as part, i (i)}
          <button
            aria-pressed={i === index}
            disabled={busy}
            onclick={() => choose(i)}
          >
            <b>{part.text || t('lyricSilence')}</b><small>
              {part.cs * 10} ms
            </small>
          </button>
        {/each}
      </div>
      <fieldset disabled={busy}>
        <label class="words">
          {t('lyricText', { number: index + 1 })}
          <input
            bind:this={input}
            type="text"
            bind:value={current.text}
            oninput={() => (issue = '')}
          />
        </label>
        <div class="edit">
          <button
            disabled={locked || parts.length >= 512}
            onmousedown={(e) => e.preventDefault()}
            onclick={split}
          >
            {t('lyricSplit')}
          </button>
          <button
            disabled={locked || index + 1 === parts.length}
            onclick={join}
          >
            {t('lyricJoin')}
          </button>
          <button disabled={locked || parts.length >= 512} onclick={rest}>
            {t('lyricRest')}
          </button>
          <label>
            <input type="checkbox" bind:checked={current.sweep} />{t(
              'lyricSweep',
            )}
          </label>
        </div>
        <div class="edit">
          <label>
            {t('lyricDuration')}<input
              type="number"
              min="0"
              max="214748364"
              disabled={locked}
              value={current.cs}
              onchange={(event) => {
                const el = event.currentTarget;
                if (el.value && el.validity.valid)
                  current.cs = el.valueAsNumber;
                el.value = String(current.cs);
              }}
            />
          </label>
          <button
            disabled={locked || current.cs <= 0}
            onclick={() => move(timing.end - 1)}
          >
            −10 ms
          </button>
          <button disabled={locked} onclick={() => move(timing.end + 1)}>
            +10 ms
          </button>
        </div>
        <div>{t('lyricBoundary')} · {timing.end * 10} ms</div>
        <LyricWave
          generation={stale ? null : waveformGeneration}
          startMs={source.startMs}
          endMs={source.endMs}
          {times}
          selected={timing}
          {clock}
          {locked}
          label={t('lyricBoundary')}
          onmove={move}
        />
      </fieldset>
      <p>{locked ? t('lyricLock') : t('lyricHint')}</p>
    {/if}
  </div>
  <footer>
    <div role="status">
      {stale && !applying ? t('outdated') : loading ? t('lyricLoading') : issue}
    </div>
    <button
      data-variant="primary"
      disabled={busy || !current}
      onclick={() => void apply()}
    >
      {t('lyricApply')}
    </button>
  </footer>
</dialog>

<style>
  dialog {
    width: min(780px, 95vw);
    height: min(644px, 92vh);
    border: 1px solid var(--line);
    background: var(--surface-panel);
    color: var(--text);
    padding: 0;
    border-radius: 9px;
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
  footer,
  .actions,
  .edit,
  .scrub {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  header,
  footer {
    justify-content: space-between;
    padding: 10px 16px;
  }
  h2 {
    margin: 0;
    font-size: 1.28em;
  }
  footer {
    border-top: 1px solid var(--line);
    min-height: 4.5em;
  }
  footer button,
  header button {
    max-width: 48%;
    flex-shrink: 0;
  }
  [role='status'] {
    max-height: 4em;
    overflow: auto;
    color: var(--warn);
  }
  .body {
    overflow: auto;
    scrollbar-gutter: stable;
    padding: 0 16px 10px;
  }
  .sample {
    background: #101923;
    color: white;
    height: 4.1em;
    padding: 12px;
    line-height: 1.5;
    text-align: center;
    align-content: center;
    overflow: auto;
    font-weight: 650;
    font-size: 1.55em;
    border-radius: 4px;
    white-space: pre-wrap;
  }
  .sample span {
    background: linear-gradient(
      to right,
      #ffaf47 var(--filled),
      white var(--filled)
    );
    background-clip: text;
    color: transparent;
  }
  .scrub {
    padding-block: 6px;
  }
  .scrub span {
    flex-basis: 10em;
    text-align: right;
  }
  input[type='range'] {
    margin-inline: 0;
  }
  .scrub input {
    flex: 1;
    min-width: 0;
  }
  .actions,
  .edit {
    flex-wrap: wrap;
    margin-block: 10px;
  }
  .actions button {
    min-width: min(10em, 100%);
  }
  .actions strong {
    flex: 1 1 16em;
    text-align: right;
    line-height: 1.3;
    min-height: 2.6em;
    align-content: center;
  }
  .warning {
    color: var(--warn);
  }
  .strip {
    display: flex;
    gap: 5px;
    height: 5.4em;
    overflow: auto;
    padding: 3px;
  }
  .strip button {
    flex: none;
    min-width: 5.5em;
    text-align: left;
    background: var(--surface-field);
  }
  .strip b,
  .strip small {
    display: block;
    max-width: 14em;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: pre;
  }
  .strip button[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--selection);
  }
  fieldset {
    margin: 10px 0 0;
    padding: 0;
    border: 0;
    min-width: 0;
  }
  .words input {
    display: block;
    width: 100%;
    margin-top: 4px;
  }
  input[type='number'] {
    width: 8em;
    margin-inline-start: 5px;
  }
  button {
    white-space: normal;
    max-width: 100%;
  }
  p,
  small {
    color: var(--text-muted);
  }
  @media (max-height: 460px) {
    header,
    footer {
      padding: 5px 10px;
    }
  }
</style>
