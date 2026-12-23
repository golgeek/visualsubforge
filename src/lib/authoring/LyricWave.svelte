<script lang="ts">
  import { waveformView } from '../client';

  let {
    generation,
    startMs,
    endMs,
    times,
    selected,
    clock,
    locked,
    label,
    onmove,
  }: {
    generation: number | null;
    startMs: number;
    endMs: number;
    times: readonly { start: number; end: number }[];
    selected: { start: number; end: number };
    clock: number;
    locked: boolean;
    label: string;
    onmove: (end: number) => void;
  } = $props();

  // Read just the phrase once from the completed timeline analysis. Never
  // request peaks while scrubbing, tapping, or listening to a loop.
  let peaks = $state('');
  const duration = $derived((endMs - startMs) / 10);
  const span = $derived(Math.max(duration, times.at(-1)?.end ?? 0, 1));
  const offset = $derived(selected.start / span);
  $effect(() => {
    const key = generation;
    const start = startMs / 1000;
    const end = endMs / 1000;
    peaks = '';
    if (key === null || end <= start) return;
    let live = true;
    void waveformView(key, start, end, 1024)
      .then((view) => {
        if (!live || view.generation !== key || view.error || view.running)
          return;
        const x = (i: number) =>
          Math.round(
            ((view.startSeconds - start + i * view.secondsPerPeak) * 1000) /
              (end - start),
          );
        peaks = view.peaks
          .map(([lo, hi], i) => {
            const top = Math.round(24 - 22 * hi),
              bottom = Math.round(24 - 22 * lo);
            return `M${x(i)} ${top}V${bottom}H${x(i + 1)}V${top}Z`;
          })
          .join('');
      })
      .catch(() => {
        /* The time ruler still works if audio is unavailable. */
      });
    return () => {
      live = false;
    };
  });
</script>

<div class="phrase">
  <div class="plot" aria-hidden="true">
    <div
      class="chosen"
      style:left={offset * 100 + '%'}
      style:width={((selected.end - selected.start) * 100) / span + '%'}
    ></div>
    <svg
      viewBox="0 0 1000 48"
      preserveAspectRatio="none"
      style:width={(duration * 100) / span + '%'}
    >
      <path d="M0 24H1000" stroke="var(--line-strong)" />
      {#if peaks}<path
          class="audio"
          d={peaks}
          fill="var(--wave)"
          stroke="var(--wave)"
        />{/if}
    </svg>
    {#each times as time, i (i)}
      <i style:left={(time.end * 100) / span + '%'}></i>
    {/each}
    <i
      class="clock"
      style:left={Math.max(0, Math.min(1, clock / span)) * 100 + '%'}
    ></i>
  </div>
  <input
    type="range"
    min={selected.start}
    max={span}
    aria-label={label}
    aria-valuetext={selected.end * 10 + ' ms'}
    value={selected.end}
    disabled={locked}
    style:left={`calc(${offset * 100}% - ${offset * 14}px)`}
    style:width={`calc(${(1 - offset) * 100}% + ${offset * 14}px)`}
    oninput={(e) => onmove(e.currentTarget.valueAsNumber)}
  />
</div>

<style>
  .phrase {
    position: relative;
    margin-top: 4px;
    height: 52px;
    background: var(--surface-field);
    border: 1px solid var(--line-strong);
    border-radius: 5px;
  }
  .plot {
    position: absolute;
    inset: 2px 7px;
    pointer-events: none;
  }
  .chosen,
  svg,
  i {
    position: absolute;
    top: 0;
    bottom: 0;
    height: 100%;
  }
  .chosen {
    background: var(--selection);
  }
  i {
    width: 1px;
    background: var(--text-muted);
  }
  .clock {
    background: var(--text);
    width: 2px;
  }
  input[type='range'] {
    position: absolute;
    inset-block: 0;
    appearance: none;
    margin: 0;
    padding: 0;
    min-width: 0;
    background: transparent;
    border: 0;
    height: 100%;
    cursor: ew-resize;
  }
  input[type='range']:focus-visible {
    outline: 2px solid var(--accent);
  }
  input[type='range']::-webkit-slider-thumb {
    appearance: none;
    width: 14px;
    height: 48px;
    background: var(--accent);
    clip-path: polygon(0 0, 100% 0, 60% 20%, 60% 100%, 40% 100%, 40% 20%);
  }
  input[type='range']::-moz-range-thumb {
    width: 14px;
    height: 48px;
    background: var(--accent);
    border: 0;
  }
</style>
