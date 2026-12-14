import { mount, tick, unmount, type ComponentProps } from 'svelte';
import Waveform from '../../../src/lib/timeline/Waveform.svelte';
import { gapMarks } from '../../../src/lib/timeline/timeline-marks';
import { defaultTiming } from '../../../src/lib/timing/magnetic-timing';

const live = document.querySelector('main')!;
const fresh = document.querySelector('aside')!;
function size(width: number, height: number) {
  for (const host of [live, fresh]) {
    host.style.width = width + 'px';
    host.style.height = height + 'px';
  }
}
size(320, 120);

const props = $state<ComponentProps<typeof Waveform>>({
  view: {
    generation: 1,
    running: false,
    error: null,
    durationSeconds: 60,
    containerOriginSeconds: 0,
    audioStreamIndex: 0,
    startSeconds: 0,
    secondsPerPeak: 0.137,
    peaks: Array.from({ length: 80 }, (_, i) => [-0.65, 0.35 + (i % 5) / 10]),
  },
  start: 0,
  span: 10,
  duration: 60,
  position: 1.3,
  range: [1, 2],
  externalGuide: null,
  cues: [
    { id: 1, startMs: 700, endMs: 2800, text: 'Before' },
    { id: 2, startMs: 2020, endMs: 3190, text: 'Moving cue' },
    { id: 3, startMs: 2720, endMs: 3800, text: 'Overlapping label' },
  ],
  selected: 2,
  issues: new Map([['3', 'violation']]),
  sceneCuts: [3.2, 7.7],
  timing: { ...defaultTiming },
  gaps: [{ fromMs: 3800, toMs: 4500, milliseconds: 700, severity: 'neutral' }],
  onpoint() {},
  onrange() {},
  onwidth() {},
});

// drawTimelineMarks sets a solid dash pattern once per decoration paint.
// Dashed snap guides use a nonempty pattern.
let paints = 0;
const original = CanvasRenderingContext2D.prototype.setLineDash;
CanvasRenderingContext2D.prototype.setLineDash = function (segments) {
  if (Array.isArray(segments) && segments.length === 0) paints++;
  original.call(this, segments);
};
mount(Waveform, { target: live, props });

const steps = {
  dense() {
    props.duration = props.span = 10_000;
    props.cues = Array.from({ length: 10_000 }, (_, i) => ({
      id: i + 1,
      startMs: i * 1000,
      endMs: i * 1000 + 10,
      text: 'Caption',
    }));
    props.sceneCuts = Array.from({ length: 1250 }, (_, i) => i * 8 + 2.303);
  },
  buffers() {
    props.previewRange = [1, 2];
  },
  range() {
    props.previewRange = [1.287, 3.72];
  },
  guide() {
    props.externalGuide = { milliseconds: 3170, label: 'Test guide' };
  },
  editing() {
    props.editingCueId = 2;
  },
  edge() {
    props.cues = props.cues.map((c) =>
      c.id === 2 ? { ...c, endMs: 3580 } : c,
    );
  },
  shrink() {
    props.cues = props.cues.map((c) =>
      c.id === 2 ? { ...c, startMs: 2470 } : c,
    );
  },
  fixedWarning() {
    props.cues = props.cues.map((c) =>
      c.id === 2 ? { ...c, startMs: 3120 } : c,
    );
  },
  moveFarEnd() {
    props.cues = props.cues.map((c) =>
      c.id === 2 ? { ...c, endMs: 3700 } : c,
    );
  },
  commit() {
    props.editingCueId = null;
    props.range = props.previewRange!;
    props.previewRange = null;
    props.externalGuide = null;
  },
  cues() {
    props.cues = props.cues.map((c) => ({ ...c, endMs: c.endMs + 170 }));
  },
  timing() {
    props.timing = { ...defaultTiming, sceneBeforeMs: 210 };
  },
  warningTiming() {
    props.warningTiming = { ...defaultTiming, sceneAfterMs: 450 };
  },
  cuts() {
    props.sceneCuts = [2.29, 3.81];
  },
  gaps() {
    props.gaps = [
      { fromMs: 2210, toMs: 2410, milliseconds: -200, severity: 'violation' },
    ];
  },
  start() {
    props.start = 0.182;
  },
  span() {
    props.span = 6.1;
  },
  width() {
    size(330.6875, 120);
  },
  height() {
    size(330.6875, 134.3125);
  },
  theme() {
    document.documentElement.dataset.theme = 'light';
  },
  font() {
    document.documentElement.style.setProperty('--font-mono', 'serif');
    document.fonts.dispatchEvent(new Event('loadingdone'));
  },
};
async function paint() {
  await tick();
  // ResizeObserver runs after rAF and can schedule a second paint.
  for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
}
function pixels(canvas: HTMLCanvasElement) {
  return canvas
    .getContext('2d')!
    .getImageData(0, 0, canvas.width, canvas.height).data;
}
async function denseLabelFrames(replace = false) {
  const paintText = CanvasRenderingContext2D.prototype.fillText;
  const stroke = CanvasRenderingContext2D.prototype.strokeRect;
  let previewRects = 0;
  let overlapLabels = 0;
  let perFrame = 0;
  let maximum = 0;
  const labels: number[] = [];
  let firstFrame: number[] | undefined;
  CanvasRenderingContext2D.prototype.strokeRect = function (...args) {
    if (!firstFrame) previewRects++;
    stroke.call(this, ...args);
  };
  CanvasRenderingContext2D.prototype.fillText = function (text, ...args) {
    if (!firstFrame && text === '-4000 ms') overlapLabels++;
    if (text.startsWith('Dense label ')) {
      labels.push(Number(text.slice('Dense label '.length)));
      perFrame++;
    }
    paintText.call(this, text, ...args);
  };
  try {
    props.cues = Array.from({ length: 10000 }, (_, index) => ({
      id: index + 1,
      startMs: index === 9999 ? 2000 : 1000,
      endMs: index === 9999 ? 6000 : 5000,
      text: 'Dense label ' + index,
    }));
    props.view = null;
    props.sceneCuts = [];
    props.selected = 2;
    props.gaps = gapMarks(props.cues, defaultTiming.cueGapMs);
    await tick();
    const deadline = performance.now() + 15000;
    while (performance.now() < deadline) {
      await new Promise(requestAnimationFrame);
      maximum = Math.max(maximum, perFrame);
      perFrame = 0;
      if (!labels.length) continue;
      firstFrame ??= [...labels];
      if (replace) {
        const beforeReplacement = labels.length;
        props.cues = [
          { id: 81, text: 'Replacement', startMs: 850, endMs: 1700 },
        ];
        props.start = 0.25;
        props.span = 3;
        props.selected = 81;
        props.gaps = [];
        await paint();
        return {
          maximum,
          previewRects,
          overlapLabels,
          firstFrame,
          complete:
            beforeReplacement < 10000 && labels.length === beforeReplacement,
        };
      }
      if (labels.length >= 10000 + firstFrame.length) break;
    }
    const finalLabels = labels.slice(firstFrame?.length ?? 0);
    return {
      maximum,
      previewRects,
      overlapLabels,
      firstFrame,
      complete:
        finalLabels.length === 10000 &&
        finalLabels.every((id, index) => id === index),
    };
  } finally {
    CanvasRenderingContext2D.prototype.fillText = paintText;
    CanvasRenderingContext2D.prototype.strokeRect = stroke;
  }
}

const fixture = {
  setHandlers(start?: string, end?: string) {
    props.edgeActions = { start, end, preview() {} };
  },
  denseLabelFrames,
  paint,
  async step(name: keyof typeof steps) {
    const before = paints;
    steps[name]();
    await paint();
    return paints - before;
  },
  get paints() {
    return paints;
  },
  async differentPixels() {
    const reference = mount(Waveform, { target: fresh, props });
    try {
      await paint();
      const a = live.querySelector('canvas')!,
        b = fresh.querySelector('canvas')!;
      if (a.width !== b.width || a.height !== b.height)
        throw Error(
          `Canvas dimensions differ: ${a.width}×${a.height} vs ${b.width}×${b.height}`,
        );
      const incremental = pixels(a),
        rebuilt = pixels(b);
      let different = 0;
      for (let i = 0; i < incremental.length; i += 4) {
        if ([0, 1, 2, 3].some((c) => incremental[i + c] !== rebuilt[i + c]))
          different++;
      }
      return different;
    } finally {
      await unmount(reference);
    }
  },
};
declare global {
  interface Window {
    waveLayers: typeof fixture;
  }
}
window.waveLayers = fixture;
