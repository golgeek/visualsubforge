<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import {
    defaultTiming,
    buildSnapIndex,
    snapBoundary,
    type SnapIndex,
    snapGuide,
    type SnapGuide,
    type TimingSettings,
  } from '../timing/magnetic-timing';
  import {
    bufferVisibility,
    cutDistances,
    gapMarks,
    type GapMark,
  } from './timeline-marks';
  import {
    hatch,
    drawTimelineMarks,
    cutMarkerTop,
    drawGuides,
    drawGaps,
  } from './draw-timeline-marks';
  import { bandSpans, type BandSpan } from './band-spans';
  import type { IssueSeverity } from '../quality/cue-issues';
  import { onMount } from 'svelte';
  import { devicePixelRatio } from 'svelte/reactivity/window';
  import '../ui/tokens.css';
  import {
    readCanvasPalette,
    watchCanvasPalette,
    type CanvasPalette,
  } from '../ui/canvas-palette';
  import {
    cueAt,
    edgeAt,
    rangeBoundaryAt,
    snapPointMs,
    waveformCursor,
  } from './waveform-hit';
  import {
    anchoredZoom,
    wheelSteps,
    wheelViewport,
  } from './waveform-navigation';
  import { windowPlatform, type Cue, type WaveformView } from '../client';
  import { clamp, orderedRange, timeToX, pointerTime } from './timeline';
  const waveText = $derived(interfaceText().getFixedT(null, 'waveform'));
  let {
    view,
    diagnostic,
    start,
    span,
    position,
    editCursor = null,
    boundCueId = null,
    duration,
    cues,
    documentCues,
    range,
    enabled = true,
    keepRangeOnPoint = false,
    onpoint,
    onclearrange,
    onrange,
    onwidth,
    onnavigate,
    selected = null,
    previewRange = null,
    oncontext,
    onselect,
    onfit,
    edgeActions,
    onfitcancel,
    onedge,
    ongesture,
    sceneCuts = [],
    timing = defaultTiming,
    timeStepMs = 1,
    editingCueId = null,
    externalGuide = null,
    cueNumbers = new Map(),
    issues = new Map(),
    gaps,
    warningTiming,
  }: {
    warningTiming?: TimingSettings;
    externalGuide?: SnapGuide | null;
    cueNumbers?: ReadonlyMap<number, number>;
    issues?: ReadonlyMap<string, IssueSeverity>;
    gaps?: readonly GapMark[];
    sceneCuts?: number[];
    timing?: TimingSettings;
    timeStepMs?: number;
    editingCueId?: number | null;
    view: WaveformView | null;
    diagnostic?: string;
    start: number;
    span: number;
    position: number | null;
    editCursor?: number | null;
    boundCueId?: number | null;
    duration: number;
    cues: Cue[];
    documentCues?: Cue[];
    range: [number, number] | null;
    enabled?: boolean;
    keepRangeOnPoint?: boolean;
    onpoint: (time: number) => void;
    onclearrange?: () => void;
    onselect?: (cueId: number) => void;
    edgeActions?:
      | {
          start: string | undefined;
          end: string | undefined;
          preview: (boundary: 'start' | 'end', id: number) => void;
        }
      | undefined;
    onfit?: (cueId: number, restoreBoundRange: boolean) => void;
    onfitcancel?: (() => void) | undefined;
    onedge?:
      | {
          begin: (id: number, current: () => boolean) => Promise<boolean>;
          preview: (
            boundary: 'start' | 'end',
            milliseconds: number,
            pointer: { bypass: boolean; millisecondsPerPixel: number },
          ) => void;
          finish: (commit: boolean) => void;
        }
      | undefined;
    ongesture?: (active: boolean) => void;
    onrange: (range: [number, number]) => void;
    onwidth: (width: number) => void;
    selected?: number | null;
    previewRange?: [number, number] | null;
    oncontext?: (
      x: number,
      y: number,
      cueId: number | null,
      inRange: boolean,
      clickedMs: number | null,
    ) => void;
    onnavigate?: (view: { start: number; span: number }) => void;
  } = $props();
  const snapId = $props.id();
  let canvas: HTMLCanvasElement;
  let width = $state(600);
  let height = $state(160);
  let gesture = $state.raw<{
    pointer: number;
    cues: Cue[];
    rangeIndex: () => SnapIndex | null;
    distancePx: number;
    anchorX: number;
    adjust: boolean;
    shifted: boolean;
    edge: { cue: Cue; boundary: 'start' | 'end' } | null;
    anchor: number;
    left: number;
    width: number;
    start: number;
    span: number;
    duration: number;
    preview: [number, number] | null;
    guides: SnapGuide[];
  } | null>(null);
  let edge = $state.raw<{
    pointer: number;
    cue: Cue;
    boundary: 'start' | 'end';
    x: number;
    width: number;
    span: number;
    ready: boolean;
    latest: PointerEvent;
    released: boolean;
  } | null>(null);
  let pan: { pointer: number; x: number; start: number; width: number } | null =
    null;
  let gain = $state(1);
  let hover = $state.raw<{ x: number; y: number } | null>(null);
  function locate(e: PointerEvent) {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  }
  const cursor = $derived(
    waveformCursor(hover, { start, span, width }, cues, range, {
      enabled,
      drag: edge ? 'edge' : gesture?.preview ? 'range' : null,
      canResize: !!onedge,
    }),
  );
  function finishEdge(commit: boolean) {
    const previous = edge;
    edge = null;
    if (!previous) return;
    if (canvas.hasPointerCapture(previous.pointer))
      canvas.releasePointerCapture(previous.pointer);
    ongesture?.(false);
    if (previous.ready) onedge?.finish(commit);
  }
  const displayedGaps = $derived(gaps ?? gapMarks(cues, timing.cueGapMs));
  const guides = $derived(
    gesture?.guides ?? (externalGuide ? [externalGuide] : []),
  );
  const showBuffers = $derived(
    !!gesture?.preview || editingCueId !== null || previewRange !== null,
  );
  const displayedRange = $derived(gesture?.preview ?? previewRange ?? range);
  // The parent receives fresh media-status objects on every poll. Compare the
  // position itself before invalidating this expensive canvas draw.
  const playhead = $derived(position);
  // Resolved once per theme or font change, not on every frame.
  const readPalette = () =>
    readCanvasPalette(getComputedStyle(document.documentElement));
  let palette = $state.raw<CanvasPalette>(readPalette());
  // Copy at device resolution. The transparent decorations go above the range.
  let cueLayer: HTMLCanvasElement;
  let decorationLayer: HTMLCanvasElement;
  let stagedCues: HTMLCanvasElement | undefined;
  let paintRows: Generator<void> | null = null;
  // Text shaping dominates dense overlapping intervals. Bound each frame
  // while retaining the original translucent paint order on a private raster.
  const labelsPerFrame = 128;
  let markedLayer: HTMLCanvasElement;
  let gapStrip: HTMLCanvasElement;
  // While a cue edge moves, its warning tags can change independently of the
  // surrounding hatch bands. Retain that intermediate raster for the edit.
  let editBands: HTMLCanvasElement | undefined;
  let bandsDirty = true;
  let gapGeometryDirty = true;
  let lastGaps: readonly GapMark[] | undefined;
  let lastCues: readonly Cue[] | undefined;
  // Quality reconciles its SvelteMap in place. Read visible keys in a tracked
  // derivation and keep the values that produced the last raster.
  const severities = $derived(
    issues.size ? cues.map((cue) => issues.get(String(cue.id))) : [],
  );
  let lastSeverities: typeof severities | undefined;
  let lastSelected: number | null = null;
  let checkCues = true;
  let cuesDirty = true;
  let decorationsDirty = true;
  let marksDirty = true;
  let animation: number | null = null;
  const x = (t: number) => timeToX(t, start, span, width);
  const plotHeight = $derived(Math.max(20, height - 12));
  const scale = $derived(devicePixelRatio.current || 1);

  // The upper ruler belongs to the cue canvas. Anchor both decoration rasters
  // at the first marked row on an integer backing pixel.
  const decorationTop = $derived(Math.floor(cutMarkerTop * scale));
  function resize(target: HTMLCanvasElement, top = 0) {
    const w = Math.round(width * scale);
    const h = Math.max(0, Math.round(height * scale) - top);
    if (target.width !== w) target.width = w;
    if (target.height !== h) target.height = h;
  }

  function needsStagedLabels() {
    if (cues.length <= labelsPerFrame) return false;
    let labels = 0;
    for (const cue of cues) {
      const left = Math.max(0, x(cue.startMs / 1000));
      const right = Math.min(width, x(cue.endMs / 1000));
      if (right <= left || (right - left <= 8 && cue.id !== selected)) continue;
      if (++labels > labelsPerFrame) return true;
    }
    return false;
  }

  function* drawCues(
    context: CanvasRenderingContext2D,
    repair: [number, number] | null,
    mode: 'full' | 'preview' | 'staged' = 'full',
  ) {
    const colors = palette;
    context.fillStyle = colors.background;
    context.fillRect(0, 0, width, height);
    // Include strokes extending past a cue's time interval. The device-aligned
    // copy keeps every intersecting cue, label and peak in its paint order.
    const fromMs = repair
      ? (start + ((repair[0] / scale - 2) * span) / width) * 1000
      : -Infinity;
    const toMs = repair
      ? (start + ((repair[1] / scale + 2) * span) / width) * 1000
      : Infinity;
    let labels = 0;
    let sliceStart = performance.now();
    let repeated = 0;
    for (const [index, cue] of cues.entries()) {
      if (cue.endMs < fromMs || cue.startMs > toMs) continue;
      const left = Math.max(0, x(cue.startMs / 1000));
      const right = Math.min(width, x(cue.endMs / 1000));
      if (right <= left) continue;
      if (mode === 'preview') {
        // A stack of coincident cues can blend the same large rectangle
        // thousands of times. Bound the temporary preview after saturation.
        // Never skip the selection, a stripe transition or the final label.
        const prev = cues[index - 1];
        const next = cues[index + 1];
        repeated =
          prev?.startMs === cue.startMs &&
          prev.endMs === cue.endMs &&
          prev.id !== selected &&
          severities[index - 1] === severities[index]
            ? repeated + 1
            : 1;
        if (
          repeated > labelsPerFrame &&
          cue.id !== selected &&
          next?.startMs === cue.startMs &&
          next.endMs === cue.endMs
        )
          continue;
      }
      context.fillStyle =
        cue.id === selected ? colors.cueFillSelected : colors.cueFill;
      context.fillRect(left, 20, right - left, plotHeight - 20);
      context.strokeStyle =
        cue.id === selected ? colors.cueLineSelected : colors.cueLine;
      context.lineWidth = cue.id === selected ? 2 : 1;
      context.strokeRect(
        left + 0.5,
        21,
        Math.max(0, right - left - 1),
        plotHeight - 22,
      );
      const severity = severities[index];
      if (severity) {
        context.fillStyle =
          severity === 'violation' ? colors.error : colors.warning;
        context.fillRect(
          left,
          21,
          Math.min(3, right - left),
          Math.max(0, plotHeight - 22),
        );
      }
      // An empty clip cannot contribute label pixels. Preserve even a partial
      // glyph in a narrow interval, and always issue the selected label.
      if (right - left <= 8 && cue.id !== selected) continue;
      if (mode === 'preview' && cue.id !== selected) {
        // Consecutive coincident intervals share their clip. Show the last
        // label in each run, reserving one slot for the selection. The staged
        // raster still paints every cue and label in source order.
        const next = cues[index + 1];
        if (
          labels >= labelsPerFrame - 1 ||
          (next?.startMs === cue.startMs && next.endMs === cue.endMs)
        )
          continue;
        labels++;
      }
      if (mode === 'staged') {
        if (
          labels === labelsPerFrame ||
          (labels > 0 &&
            labels % 16 === 0 &&
            performance.now() - sliceStart >= 6)
        ) {
          yield;
          labels = 0;
          sliceStart = performance.now();
        }
        labels++;
      }
      context.save();
      context.beginPath();
      context.rect(
        left + 4,
        plotHeight - 22,
        Math.max(0, right - left - 8),
        20,
      );
      context.clip();
      context.fillStyle = colors.cueText;
      context.font = `11px ${colors.fontFamily}`;
      context.fillText(
        cue.text.replaceAll('\n', ' ↵ ') || waveText('untitled'),
        left + 5,
        plotHeight - 7,
      );
      context.restore();
    }
    drawRulerAndPeaks(context);
  }

  function drawRulerAndPeaks(context: CanvasRenderingContext2D) {
    const colors = palette;
    context.font = `10px ${colors.fontFamily}`;
    context.fillStyle = colors.rulerText;
    context.strokeStyle = colors.rulerLine;
    const tick =
      Math.pow(10, Math.floor(Math.log10(span / 5))) *
      ([1, 2, 5, 10].find(
        (n) => n * Math.pow(10, Math.floor(Math.log10(span / 5))) >= span / 7,
      ) ?? 10);
    for (let t = Math.ceil(start / tick) * tick; t <= start + span; t += tick) {
      const px = x(t);
      context.beginPath();
      context.moveTo(px, 20);
      context.lineTo(px, plotHeight);
      context.stroke();
      context.fillText(`${t.toFixed(span < 5 ? 2 : 1)} s`, px + 3, 13);
    }
    const center = (plotHeight + 8) / 2;
    const amplitude = Math.max(10, (plotHeight - 58) / 2) * gain;
    context.save();
    context.beginPath();
    context.rect(0, 20, width, plotHeight - 20);
    context.clip();
    context.strokeStyle = colors.wave;
    context.lineWidth = 1;
    context.beginPath();
    if (view)
      for (const [i, peak] of view.peaks.entries()) {
        const px = x(view.startSeconds + i * view.secondsPerPeak);
        const next = x(view.startSeconds + (i + 1) * view.secondsPerPeak);
        context.moveTo(px, center - peak[1] * amplitude);
        context.lineTo(px, center - peak[0] * amplitude);
        if (next - px > 1) {
          context.lineTo(next, center - peak[0] * amplitude);
          context.lineTo(next, center - peak[1] * amplitude);
        }
      }
    context.stroke();
    context.restore();
  }

  function drawRange(context: CanvasRenderingContext2D) {
    const colors = palette;
    if (displayedRange) {
      context.fillStyle = colors.rangeFill;
      context.fillRect(
        x(displayedRange[0]),
        20,
        x(displayedRange[1]) - x(displayedRange[0]),
        plotHeight - 20,
      );
      context.strokeStyle = colors.rangeLine;
      for (const t of displayedRange) {
        context.beginPath();
        context.moveTo(x(t), 20);
        context.lineTo(x(t), plotHeight);
        context.stroke();
      }
    }
  }

  function drawBands(context: CanvasRenderingContext2D) {
    const colors = palette;
    const buffers = bufferVisibility(showBuffers);
    if (!buffers.cueBands && !buffers.shotBands) return;
    const dpr = scale;
    const deviceX = (seconds: number) => x(seconds) * dpr;
    function* cueIntervals(): Generator<BandSpan> {
      for (const cue of cues) {
        if (cue.id === editingCueId) continue;
        yield [
          deviceX((cue.startMs - timing.cueGapMs) / 1000),
          deviceX(cue.startMs / 1000),
        ];
        yield [
          deviceX(cue.endMs / 1000),
          deviceX((cue.endMs + timing.cueGapMs) / 1000),
        ];
      }
    }
    function* sceneIntervals(): Generator<BandSpan> {
      for (const cut of sceneCuts)
        yield [
          deviceX(cut - timing.sceneBeforeMs / 1000),
          deviceX(cut + timing.sceneAfterMs / 1000),
        ];
    }
    function paint(intervals: Iterable<BandSpan>, color: string) {
      for (const [left, right] of bandSpans(intervals, width * dpr))
        hatch(context, left / dpr, right / dpr, 20, plotHeight, color);
    }
    if (buffers.cueBands) paint(cueIntervals(), colors.cueBuffer);
    if (buffers.shotBands) paint(sceneIntervals(), colors.cutBuffer);
  }

  function paintBands(context: CanvasRenderingContext2D) {
    if (editingCueId === null) {
      if (editBands) {
        editBands.width = editBands.height = 0;
        editBands = undefined;
      }
      drawBands(context);
      return;
    }
    editBands ??= document.createElement('canvas');
    const bands = editBands.getContext('2d');
    if (!bands) {
      drawBands(context);
      return;
    }
    if (bandsDirty) {
      resize(editBands, decorationTop);
      bands.resetTransform();
      bands.clearRect(0, 0, editBands.width, editBands.height);
      bands.setTransform(scale, 0, 0, scale, 0, -decorationTop);
      drawBands(bands);
      bandsDirty = false;
    }
    context.save();
    context.resetTransform();
    context.drawImage(editBands, 0, 0);
    context.restore();
  }

  function drawDecorations(context: CanvasRenderingContext2D) {
    paintBands(context);
    drawTimelineMarks(context, palette, {
      edgeLabel: (ms, count) => waveText('edges', { ms, count }),
      width,
      height,
      start,
      span,
      cuts: sceneCuts,
      cues,
      timing: warningTiming ?? timing,
    });
    if (canCacheGapStrip()) paintGapStrip(context);
  }

  // Reopening and saving can deliver a fresh snapshot with the same visible
  // cues. Compare the fields that actually reach the raster, in paint order.
  function cuePixelsChanged(repairingPreview: boolean) {
    const old = lastCues;
    const oldSeverities = lastSeverities;
    const oldSelected = lastSelected;
    lastCues = cues;
    lastSeverities = severities;
    lastSelected = selected;
    if (
      repairingPreview ||
      !old ||
      !oldSeverities ||
      old.length !== cues.length
    )
      return true;
    if (
      old === cues &&
      oldSeverities === severities &&
      selected === oldSelected
    )
      return false;
    return cues.some((cue, i) => {
      const prior = old[i]!;
      return (
        prior.id !== cue.id ||
        prior.startMs !== cue.startMs ||
        prior.endMs !== cue.endMs ||
        prior.text !== cue.text ||
        (prior.id === oldSelected) !== (cue.id === selected) ||
        oldSeverities[i] !== severities[i]
      );
    });
  }

  // TimelineView replaces the edited cue on each edge preview. Its own gap
  // bands are excluded, but its cut-distance hatching and tags remain live.
  function changedPreview(): [Cue, Cue] | null {
    const old = lastCues;
    const editing = editingCueId;
    const next = cues;
    if (editing === null || !old || old.length !== next.length) return null;
    let changed: [Cue, Cue] | null = null;
    for (let i = 0; i < old.length; i++) {
      const prior = old[i]!;
      const cue = next[i]!;
      if (prior === cue) continue;
      if (prior.id !== editing || cue.id !== editing) return null;
      changed = [prior, cue];
    }
    return changed;
  }

  function previewWarningsChanged(preview: [Cue, Cue]) {
    const [prior, next] = preview;
    const changedEdges: number[] = [];
    if (prior.startMs !== next.startMs)
      changedEdges.push(prior.startMs, next.startMs);
    if (prior.endMs !== next.endMs) changedEdges.push(prior.endMs, next.endMs);
    return cutDistances(preview, sceneCuts, warningTiming ?? timing).some(
      (warning) => changedEdges.includes(warning.edgeMs),
    );
  }

  function reconcileCues(): [number, number] | null {
    checkCues = false;
    let repair: [number, number] | null = null;
    const preview = lastCues !== cues ? changedPreview() : null;
    if (lastCues !== cues) {
      bandsDirty ||= !preview;
      decorationsDirty ||= !preview || previewWarningsChanged(preview);
    }
    if (
      preview &&
      !cuesDirty &&
      selected === lastSelected &&
      lastSeverities?.length === severities.length &&
      lastSeverities.every((value, i) => value === severities[i])
    ) {
      const [prior, next] = preview;
      // An end move shifts only the right stroke and label clip (4 px inset).
      // A start move translates the label, so repaint its whole interval.
      const left =
        prior.startMs === next.startMs && prior.text === next.text
          ? x(Math.min(prior.endMs, next.endMs) / 1000) - 4
          : x(Math.min(prior.startMs, next.startMs) / 1000);
      const right = x(Math.max(prior.endMs, next.endMs) / 1000);
      repair = [
        Math.max(0, Math.floor((left - 2) * scale)),
        Math.min(cueLayer.width, Math.ceil((right + 2) * scale)),
      ];
    }
    const changed = cuePixelsChanged(repair !== null);
    cuesDirty ||= changed;
    return repair;
  }

  // Gap labels depend only on neighboring times and the warning policy.
  // Keep the opaque bottom strip when a text-only edit replaces every cue.
  function canCacheGapStrip() {
    const offset = plotHeight * scale;
    return (
      Number.isInteger(offset) &&
      offset < cueLayer.height &&
      width * scale >= cueLayer.width
    );
  }
  function paintGapStrip(context: CanvasRenderingContext2D) {
    const offset = plotHeight * scale;
    const old = lastGaps;
    if (
      gapGeometryDirty ||
      !old ||
      (old !== displayedGaps &&
        (old.length !== displayedGaps.length ||
          displayedGaps.some((gap, i) => {
            const prior = old[i]!;
            return (
              gap.fromMs !== prior.fromMs ||
              gap.toMs !== prior.toMs ||
              gap.milliseconds !== prior.milliseconds ||
              gap.severity !== prior.severity
            );
          })))
    ) {
      gapStrip ??= document.createElement('canvas');
      if (gapStrip.width !== decorationLayer.width)
        gapStrip.width = decorationLayer.width;
      if (gapStrip.height !== cueLayer.height - offset)
        gapStrip.height = cueLayer.height - offset;
      const strip = gapStrip.getContext('2d');
      if (!strip) {
        drawGaps(
          context,
          palette,
          displayedGaps,
          start,
          span,
          width,
          height,
          plotHeight,
        );
        return;
      }
      strip.setTransform(scale, 0, 0, scale, 0, -offset);
      strip.clearRect(
        0,
        plotHeight,
        gapStrip.width / scale,
        gapStrip.height / scale,
      );
      drawGaps(
        strip,
        palette,
        displayedGaps,
        start,
        span,
        width,
        height,
        plotHeight,
      );
      gapGeometryDirty = false;
    }
    lastGaps = displayedGaps;
    context.save();
    context.resetTransform();
    context.drawImage(gapStrip, 0, offset - decorationTop);
    context.restore();
  }

  function drawOverlay(context: CanvasRenderingContext2D) {
    const colors = palette;
    drawGuides(context, colors, guides, start, span, width, plotHeight);
    if (editCursor !== null) {
      context.save();
      context.strokeStyle = colors.accent;
      context.lineWidth = 2;
      context.setLineDash([4, 3]);
      context.beginPath();
      context.moveTo(x(editCursor), 0);
      context.lineTo(x(editCursor), height);
      context.stroke();
      context.restore();
    }
    if (playhead === null) return;
    context.strokeStyle = colors.playhead;
    context.lineWidth = 2;
    context.beginPath();
    context.moveTo(x(playhead), 18);
    context.lineTo(x(playhead), height);
    context.stroke();
  }
  function draw() {
    animation = null;
    if (!canvas || width <= 0 || height <= 0) return;
    cueLayer ??= document.createElement('canvas');
    markedLayer ??= document.createElement('canvas');
    decorationLayer ??= document.createElement('canvas');
    let repair = checkCues ? reconcileCues() : null;
    const stageLabels = cuesDirty && needsStagedLabels();
    if (cuesDirty && (paintRows || stageLabels)) {
      // An invalidation supersedes the unfinished raster, including a move
      // between dense and ordinary views. Rebuild it from current inputs.
      repair = null;
      paintRows = null;
      if (stageLabels) {
        stagedCues ??= document.createElement('canvas');
        resize(stagedCues);
        resize(cueLayer);
        const staged = stagedCues.getContext('2d');
        if (!staged) return;
        staged.setTransform(scale, 0, 0, scale, 0, 0);
        staged.clearRect(
          0,
          0,
          stagedCues.width / scale,
          stagedCues.height / scale,
        );
        paintRows = drawCues(staged, null, 'staged');
        scheduleDraw();
      }
    }
    if (paintRows && stagedCues && !stageLabels) {
      if (paintRows.next().done) {
        // Publish the complete raster atomically. A partially replayed stack
        // would temporarily erase later cues, their labels and issue stripes.
        const target = cueLayer.getContext('2d');
        if (!target) return;
        target.clearRect(0, 0, cueLayer.width, cueLayer.height);
        target.drawImage(stagedCues, 0, 0);
        paintRows = null;
        marksDirty = true;
      } else {
        scheduleDraw();
      }
    }
    if (cuesDirty) {
      resize(cueLayer);
      // A clipping path can change the antialiasing of the waveform itself.
      // Use the composition canvas as scratch and copy finished device pixels.
      const target = repair ? markedLayer : cueLayer;
      if (repair) resize(target);
      const context = target.getContext('2d');
      if (!context) return;
      context.save();
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, target.width / scale, target.height / scale);
      drawCues(context, repair, stageLabels ? 'preview' : 'full').next();
      context.restore();
      if (repair && repair[1] > repair[0]) {
        const cached = cueLayer.getContext('2d');
        if (!cached) return;
        const [left, right] = repair;
        const w = right - left,
          h = target.height;
        cached.clearRect(left, 0, w, h);
        cached.drawImage(target, left, 0, w, h, left, 0, w, h);
      }
      cuesDirty = false;
      marksDirty = true;
    }
    if (decorationsDirty) {
      resize(decorationLayer, decorationTop);
      const context = decorationLayer.getContext('2d');
      if (!context) return;
      context.clearRect(0, 0, decorationLayer.width, decorationLayer.height);
      context.save();
      context.setTransform(scale, 0, 0, scale, 0, -decorationTop);
      if (decorationLayer.height) drawDecorations(context);
      context.restore();
      decorationsDirty = false;
      marksDirty = true;
    }
    if (marksDirty) {
      resize(markedLayer);
      const context = markedLayer.getContext('2d');
      if (!context) return;
      context.clearRect(0, 0, markedLayer.width, markedLayer.height);
      context.drawImage(cueLayer, 0, 0);
      context.save();
      context.setTransform(scale, 0, 0, scale, 0, 0);
      drawRange(context);
      context.restore();
      if (decorationLayer.height)
        context.drawImage(decorationLayer, 0, decorationTop);
      // Partially covered strip edges must blend with the actual waveform.
      if (!canCacheGapStrip()) {
        context.save();
        context.setTransform(scale, 0, 0, scale, 0, 0);
        drawGaps(
          context,
          palette,
          displayedGaps,
          start,
          span,
          width,
          height,
          plotHeight,
        );
        context.restore();
      }
      marksDirty = false;
    }
    resize(canvas);
    const context = canvas.getContext('2d');
    if (!context) return;
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.drawImage(markedLayer, 0, 0);
    context.save();
    context.setTransform(scale, 0, 0, scale, 0, 0);
    drawOverlay(context);
    context.restore();
  }

  function scheduleDraw() {
    animation ??= requestAnimationFrame(draw);
  }
  $effect(() => {
    void start;
    void span;
    void palette;
    void waveText;
    void width;
    void height;
    void scale;
    gapGeometryDirty = true;
    bandsDirty = true;
    decorationsDirty = true;
    cuesDirty = true;
    scheduleDraw();
  });
  $effect(() => {
    void gain;
    void view;
    cuesDirty = true;
    scheduleDraw();
  });
  $effect(() => {
    void cues;
    void selected;
    void severities;
    checkCues = true;
    scheduleDraw();
  });
  $effect(() => {
    void showBuffers;
    void editingCueId;
    void timing;
    void sceneCuts;
    bandsDirty = true;
    decorationsDirty = true;
    scheduleDraw();
  });
  $effect(() => {
    void warningTiming;
    void displayedGaps;
    decorationsDirty = true;
    scheduleDraw();
  });
  $effect(() => {
    void displayedRange;
    marksDirty = true;
    scheduleDraw();
  });
  $effect(() => {
    void editCursor;
    void playhead;
    void guides;
    scheduleDraw();
  });
  onMount(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (!entry) return;
      cancel();
      width = entry.contentRect.width;
      height = entry.contentRect.height;
      onwidth(width);
    });
    observer.observe(canvas);
    // Pointer drags leave focus in the cue editor, which consumes Escape.
    // Cancel the active drag before the field can discard its draft.
    function cancelDrag(event: KeyboardEvent) {
      if (
        event.key !== 'Escape' ||
        event.isComposing ||
        !(gesture || edge || pan || pinch)
      )
        return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }
    window.addEventListener('keydown', cancelDrag, true);
    canvas.addEventListener('wheel', navigate, { passive: false });
    // WKWebView sends cumulative magnification, Chromium sends Ctrl+wheel.
    for (const name of ['gesturestart', 'gesturechange', 'gestureend'])
      canvas.addEventListener(name, magnify, { passive: false });
    const unwatch = watchCanvasPalette(document.documentElement, () => {
      palette = readPalette();
    });
    return () => {
      if (animation !== null) cancelAnimationFrame(animation);
      paintRows = null;
      unwatch();
      window.removeEventListener('keydown', cancelDrag, true);
      canvas.removeEventListener('wheel', navigate);
      for (const name of ['gesturestart', 'gesturechange', 'gestureend'])
        canvas.removeEventListener(name, magnify);
      observer.disconnect();
      cancel();
      for (const surface of [
        cueLayer,
        stagedCues,
        editBands,
        decorationLayer,
        markedLayer,
        gapStrip,
        canvas,
      ]) {
        if (surface) surface.width = surface.height = 0;
      }
    };
  });
  $effect(() => {
    if (!enabled && !edge) {
      cancel();
      return;
    }
    if (
      gesture &&
      (gesture.start !== start ||
        gesture.span !== span ||
        gesture.duration !== duration)
    )
      cancel();
  });
  let pinch: { start: number; span: number; anchor: number } | null = null;
  function magnify(event: Event) {
    if (!enabled || !onnavigate || duration <= 0) return;
    const { clientX, scale } = event as Event & {
      clientX?: number;
      scale?: number;
    };
    if (event.type === 'gesturestart') {
      cancel();
      const rect = canvas.getBoundingClientRect();
      pinch = {
        start,
        span,
        anchor:
          clientX === undefined ? 0.5 : (clientX - rect.left) / rect.width,
      };
      ongesture?.(true);
    }
    if (!pinch) return;
    event.preventDefault();
    if (scale !== undefined && Number.isFinite(scale) && scale > 0)
      onnavigate(
        anchoredZoom(
          pinch.start,
          pinch.span,
          duration,
          pinch.anchor,
          1 / scale,
        ),
      );
    if (event.type === 'gestureend') cancel();
  }
  function navigate(event: WheelEvent) {
    if (pinch) {
      event.preventDefault();
      return;
    }
    if (!enabled || !onnavigate) return;
    const rect = canvas.getBoundingClientRect();
    if (event.shiftKey) {
      event.preventDefault();
      gain = clamp(gain * 1.25 ** -wheelSteps(event), 0.125, 8);
      return;
    }
    const next = wheelViewport(start, span, duration, rect.width, {
      deltaX: event.deltaX,
      deltaY: event.deltaY,
      deltaMode: event.deltaMode,
      shiftKey: event.shiftKey,
      metaKey: event.metaKey,
      ctrlKey: event.ctrlKey,
      offsetX: event.clientX - rect.left,
    });
    if (!next) return;
    event.preventDefault();
    cancel();
    onnavigate(next);
  }
  let secondaryPointer: number | null = null;
  function releaseSecondary() {
    if (secondaryPointer !== null) {
      secondaryPointer = null;
      ongesture?.(false);
    }
  }
  function cancel() {
    if (pinch) {
      pinch = null;
      ongesture?.(false);
    }
    releaseSecondary();
    finishEdge(false);
    if (pan) {
      const { pointer } = pan;
      pan = null;
      if (canvas.hasPointerCapture(pointer))
        canvas.releasePointerCapture(pointer);
      ongesture?.(false);
    }
    const previous = gesture;
    gesture = null;
    if (previous) ongesture?.(false);
    if (previous && canvas.hasPointerCapture(previous.pointer))
      canvas.releasePointerCapture(previous.pointer);
  }
  // null means no press; a guarded-out press yields undefined and has no menu.
  let secondaryTarget: ReturnType<typeof captureMenuPoint> | null = null;
  function menuTarget(seconds: number | null, candidates: Cue[] | null) {
    return {
      cueId:
        candidates && seconds !== null
          ? (cueAt(candidates, selected, seconds)?.id ?? null)
          : null,
      inRange:
        seconds !== null &&
        !!range &&
        seconds >= range[0] &&
        seconds <= range[1],
    };
  }
  function captureMenuPoint(e: MouseEvent) {
    cancel();
    if (!enabled || duration <= 0) return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return;
    if (!document.activeElement?.closest('.editor'))
      canvas.focus({ preventScroll: true });
    const seconds = pointerTime(e.clientX, {
      left: rect.left,
      width: rect.width,
      start,
      span,
      duration,
    });
    const target = menuTarget(
      seconds,
      e.clientY - rect.top >= 20 ? cues : null,
    );
    onpoint(Math.round(seconds * 1000) / 1000);
    return { ...target, clickedMs: Math.round(seconds * 1000) };
  }
  function begin(e: PointerEvent) {
    if (!e.isPrimary) return;
    pendingEdgeClick = null;
    secondaryTarget = null;
    if (
      e.button === 2 ||
      (e.button === 0 && e.ctrlKey && windowPlatform() === 'macos')
    ) {
      e.preventDefault();
      secondaryTarget = captureMenuPoint(e);
      if (secondaryTarget) {
        secondaryPointer = e.pointerId;
        ongesture?.(true);
      }
      return;
    }
    if (
      gesture ||
      edge ||
      pan ||
      !enabled ||
      (e.button !== 0 && e.button !== 1) ||
      duration <= 0
    )
      return;
    const rect = canvas.getBoundingClientRect();
    if (rect.width <= 0) return;
    e.preventDefault();
    const mapping = {
      left: rect.left,
      width: rect.width,
      start,
      span,
      duration,
    };
    if (!document.activeElement?.closest('.editor'))
      canvas.focus({ preventScroll: true });
    canvas.setPointerCapture(e.pointerId);
    if (e.button === 1) {
      pan = { pointer: e.pointerId, x: e.clientX, start, width: rect.width };
      ongesture?.(true);
      return;
    }
    const seconds = pointerTime(e.clientX, mapping);
    const boundary = rangeBoundaryAt(
      e.clientX - rect.left,
      mapping,
      range,
      e.shiftKey,
    );
    const adjust = e.shiftKey || boundary !== null;
    const boundCue =
      boundCueId === null
        ? null
        : (documentCues ?? cues).find((cue) => cue.id === boundCueId);
    let hit: { cue: Cue; boundary: 'start' | 'end' } | null = null;
    if (onedge) {
      if (!adjust) hit = edgeAt(locate(e), mapping, cues);
      else if (boundCue && boundary) hit = { cue: boundCue, boundary };
    }
    // An edge drag transfers to TimingGesture, which excludes the selected cue.
    // Keep the gesture snapshot stable until its drag exceeds the click tolerance.
    const captureRange = buildSnapIndex.bind(
      null,
      cues,
      [...sceneCuts],
      { ...timing },
      null,
      timeStepMs,
    );
    let index: SnapIndex | null | undefined;
    gesture = {
      ...mapping,
      pointer: e.pointerId,
      cues,
      rangeIndex: () =>
        index === undefined ? (index = captureRange()) : index,
      distancePx: timing.snapDistancePx,
      anchor: adjust
        ? range
          ? range[boundary === 'start' ? 1 : 0]
          : (editCursor ?? seconds)
        : seconds,
      anchorX: e.clientX,
      adjust,
      shifted: e.shiftKey,
      edge: hit,
      preview: null,
      guides: [],
    };
    ongesture?.(true);
  }
  function snappedRange(
    e: PointerEvent,
    mapping: NonNullable<typeof gesture>,
  ): [number, number] {
    const raw = orderedRange(
      mapping.anchor,
      pointerTime(e.clientX, mapping),
      mapping.duration,
    );
    const tolerance =
      ((mapping.span * 1000) / mapping.width) * mapping.distancePx;
    const index = mapping.rangeIndex();
    const first = snapBoundary(
      index,
      Math.round(raw[0] * 1000),
      'start',
      Math.round(raw[1] * 1000),
      tolerance,
      Math.floor(mapping.duration * 1000),
      e.altKey || (mapping.adjust && raw[0] === mapping.anchor),
    );
    const last = snapBoundary(
      index,
      Math.round(raw[1] * 1000),
      'end',
      first.milliseconds,
      tolerance,
      Math.floor(mapping.duration * 1000),
      e.altKey || (mapping.adjust && raw[1] === mapping.anchor),
    );
    mapping.guides = [
      snapGuide(first, cueNumbers, interfaceText()),
      snapGuide(last, cueNumbers, interfaceText()),
    ].filter((guide): guide is SnapGuide => guide !== null);
    return [first.milliseconds / 1000, last.milliseconds / 1000];
  }
  function move(e: PointerEvent) {
    hover = locate(e);
    if (pan?.pointer === e.pointerId) {
      onnavigate?.({
        start: clamp(
          pan.start - ((e.clientX - pan.x) * span) / pan.width,
          0,
          Math.max(0, duration - span),
        ),
        span,
      });
      return;
    }
    if (edge?.pointer === e.pointerId) {
      edge.latest = e;
      if (edge.ready) {
        const delta = e.clientX - edge.x;
        const original =
          edge.cue[edge.boundary === 'start' ? 'startMs' : 'endMs'];
        onedge?.preview(
          edge.boundary,
          Math.round(
            clamp(
              original + (delta * edge.span * 1000) / edge.width,
              0,
              duration * 1000,
            ),
          ),
          {
            bypass: e.altKey || delta === 0,
            millisecondsPerPixel: (edge.span * 1000) / edge.width,
          },
        );
      }
      return;
    }
    if (!gesture || gesture.pointer !== e.pointerId) return;
    if (
      gesture.edge &&
      onedge &&
      (gesture.shifted || Math.abs(e.clientX - gesture.anchorX) > 3)
    ) {
      const captured = {
        pointer: gesture.pointer,
        cue: gesture.edge.cue,
        boundary: gesture.edge.boundary,
        x: gesture.shifted
          ? gesture.left +
            timeToX(
              gesture.edge.cue[
                gesture.edge.boundary === 'start' ? 'startMs' : 'endMs'
              ] / 1000,
              gesture.start,
              gesture.span,
              gesture.width,
            )
          : gesture.anchorX,
        width: gesture.width,
        span: gesture.span,
        ready: false,
        latest: e,
        released: false,
      };
      // Keep capture while transferring the pending click to the timing owner.
      // Below the threshold a release places the edit cursor.
      gesture = null;
      edge = captured;
      void onedge
        .begin(captured.cue.id, () => edge === captured)
        .then((ready) => {
          if (edge === captured) {
            captured.ready = ready;
            if (ready) {
              move(captured.latest);
              if (captured.released) finishEdge(true);
            } else finishEdge(false);
          } else if (ready) onedge?.finish(false);
        });
      return;
    }
    const preview =
      gesture.adjust || Math.abs(e.clientX - gesture.anchorX) > 3
        ? snappedRange(e, gesture)
        : null;
    gesture = { ...gesture, preview, guides: preview ? gesture.guides : [] };
  }
  function end(e: PointerEvent) {
    if (pan?.pointer === e.pointerId) {
      move(e);
      cancel();
      return;
    }
    if (gesture?.pointer === e.pointerId && gesture.edge) move(e);
    if (edge?.pointer === e.pointerId) {
      move(e);
      if (edge.ready) finishEdge(true);
      else edge.released = true;
      return;
    }
    const previous = gesture;
    if (!previous || previous.pointer !== e.pointerId) return;
    cancel();
    if (previous.shifted || Math.abs(e.clientX - previous.anchorX) > 3) {
      const next = snappedRange(e, previous);
      if (Math.round((next[1] - next[0]) * 1000) >= 40) onrange(next);
      else onclearrange?.();
      return;
    }
    const rawMs = Math.round(pointerTime(e.clientX, previous) * 1000);
    const pointMs =
      !timing.enabled || e.altKey
        ? rawMs
        : snapPointMs(
            rawMs,
            timing.snapCues ? previous.cues : [],
            timing.snapScenes ? sceneCuts : [],
            (previous.distancePx * previous.span * 1000) / previous.width,
          );
    const seconds = clamp(pointMs / 1000, 0, previous.duration);
    if (
      previous.edge &&
      ((onfit && previous.edge.boundary === 'end') ||
        edgeActions?.[previous.edge.boundary]) &&
      locate(e).y >= 20
    ) {
      const cue = previous.edge.cue;
      pendingEdgeClick = {
        cue,
        boundary: previous.edge.boundary,
        seconds,
        restoreBoundRange: boundCueId === cue.id,
      };
    } else placeClick(seconds);
  }
  type EdgeClick = {
    boundary: 'start' | 'end';
    cue: Cue;
    seconds: number;
    restoreBoundRange: boolean;
  };
  let pendingEdgeClick: EdgeClick | null = null;
  let previousEdgeClick: EdgeClick | null = null;
  let doubleEdgeClick: EdgeClick | null = null;
  function placeClick(seconds: number) {
    if (!keepRangeOnPoint) onclearrange?.();
    onpoint(seconds);
  }
  function pointerClick(e: MouseEvent) {
    const edgeClick = pendingEdgeClick;
    pendingEdgeClick = null;
    doubleEdgeClick = null;
    if (
      edgeClick &&
      previousEdgeClick?.cue === edgeClick.cue &&
      previousEdgeClick.boundary === edgeClick.boundary &&
      e.detail === 2
    ) {
      // The first click placed the edit cursor. A recognized second click
      // belongs to the edge gesture and must not seek the same point again.
      doubleEdgeClick = previousEdgeClick;
    } else if (edgeClick) placeClick(edgeClick.seconds);
    previousEdgeClick = edgeClick;
  }
  const pluginHelp = $derived(
    edgeActions?.start || edgeActions?.end
      ? waveText('pluginHelp', {
          start: edgeActions.start || 'VSF',
          end: edgeActions.end || waveText('builtinEnd'),
        })
      : '',
  );
  function activate(e: MouseEvent) {
    if (!enabled || e.button !== 0 || e.shiftKey || duration <= 0) return;
    if (e.ctrlKey && windowPlatform() === 'macos') return;
    const rect = canvas.getBoundingClientRect();
    const point = { x: e.clientX - rect.left, y: e.clientY - rect.top };
    if (point.y < 20) return;
    const hit = edgeAt(point, { start, span, width: rect.width }, cues);
    if (hit) {
      if (
        doubleEdgeClick?.cue === hit.cue &&
        doubleEdgeClick.boundary === hit.boundary
      ) {
        if (edgeActions?.[hit.boundary])
          edgeActions.preview(hit.boundary, hit.cue.id);
        else if (hit.boundary === 'end')
          onfit?.(hit.cue.id, doubleEdgeClick.restoreBoundRange);
      }
      return;
    }
    const seconds = pointerTime(e.clientX, {
      left: rect.left,
      width: rect.width,
      start,
      span,
      duration,
    });
    const cue = cueAt(cues, selected, seconds);
    if (cue) onselect?.(cue.id);
  }
  function contextMenu(e: MouseEvent) {
    e.preventDefault();
    // Menu admission can occur before pointerup on a secondary click.
    releaseSecondary();
    const press = secondaryTarget;
    secondaryTarget = null;
    if (press === undefined) return;
    if (press) {
      oncontext?.(
        e.clientX,
        e.clientY,
        press.cueId,
        press.inRange,
        press.clickedMs,
      );
      return;
    }
    openCursorMenu();
  }
  function openCursorMenu() {
    if (!enabled || duration <= 0) return;
    cancel();
    const rect = canvas.getBoundingClientRect();
    const target = menuTarget(editCursor, documentCues ?? cues);
    oncontext?.(rect.left, rect.top, target.cueId, target.inRange, null);
  }
  function cancelPointer(e: PointerEvent) {
    if (secondaryPointer === e.pointerId && e.type === 'pointercancel') {
      releaseSecondary();
      secondaryTarget = null;
    }
    if (edge?.pointer === e.pointerId && !edge.released) finishEdge(false);
    if (pan?.pointer === e.pointerId) cancel();
    if (gesture?.pointer === e.pointerId) cancel();
  }
</script>

<svelte:window
  onpointerup={(e) => {
    if (e.pointerId === secondaryPointer) releaseSecondary();
  }}
  onblur={() => {
    secondaryTarget = null;
    cancel();
  }}
/>
<canvas
  bind:this={canvas}
  onkeydown={(e) => {
    secondaryTarget = null;
    if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      e.stopPropagation();
      releaseSecondary();
      if (!e.repeat) openCursorMenu();
      return;
    }
    if (e.key === 'Escape' && onfitcancel && !e.defaultPrevented) {
      e.preventDefault();
      onfitcancel();
      return;
    }
    if (
      e.key === 'Escape' &&
      enabled &&
      range &&
      !gesture &&
      !edge &&
      !previewRange &&
      !e.isComposing &&
      !e.defaultPrevented &&
      onclearrange
    ) {
      e.preventDefault();
      onclearrange();
    }
  }}
  aria-label={pluginHelp
    ? waveText('pluginCanvas', { help: pluginHelp })
    : waveText('canvas')}
  aria-describedby={guides.length ? snapId : undefined}
  title={[
    diagnostic,
    pluginHelp
      ? waveText('pluginHint', { help: pluginHelp })
      : waveText('hint'),
  ]
    .filter(Boolean)
    .join('\n')}
  tabindex="0"
  onclick={pointerClick}
  ondblclick={activate}
  oncontextmenu={contextMenu}
  onpointerdown={begin}
  style:cursor
  onpointerenter={(e) => (hover = locate(e))}
  onpointerleave={() => (hover = null)}
  onpointermove={move}
  onpointerup={end}
  onpointercancel={cancelPointer}
  onlostpointercapture={cancelPointer}
></canvas>

<span id={snapId} class="snap-description" role="status"
  >{guides
    .map((guide) => waveText('snapped', { target: guide.label }))
    .join('; ')}</span
>

<style>
  .snap-description {
    position: absolute;
    width: 1px;
    height: 1px;
    padding: 0;
    margin: -1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
    border: 0;
  }
  canvas {
    display: block;
    width: 100%;
    height: 100%;
    min-height: 0;
    touch-action: none;
  }
</style>
