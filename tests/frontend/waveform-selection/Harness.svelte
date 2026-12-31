<script lang="ts">
  import { onMount, tick } from 'svelte';
  import Waveform from '../../../src/lib/timeline/Waveform.svelte';
  import { defaultTiming } from '../../../src/lib/timing/magnetic-timing';
  import type { Cue } from '../../../src/lib/client';

  let sceneCuts = $state<number[]>([]);
  let timing = $state({ ...defaultTiming });
  let host: HTMLDivElement;
  let mounted = $state(true);
  let width = $state(600);
  let start = $state(0);
  let span = $state(10);
  let duration = $state(60);
  let enabled = $state(true);
  let range = $state<[number, number] | null>([1, 2]);
  let results = $state<string[]>([]);
  let complete = $state(false);
  let ranges: [number, number][] = [];
  let seeks: number[] = [];
  let clearRequests = 0;
  let boundCueId = $state<number | null>(null);
  let editCursor = $state<number | null>(null);
  let menuOpens = 0;
  let cues = $state<Cue[]>([]);
  let position = $state<number | null>(null);
  let issues = $state.raw<ReadonlyMap<string, 'violation'>>(new Map());
  let selected = $state<number | null>(null);
  let selections: number[] = [];
  let activeGesture = false;
  let testEdges = $state(false);
  let edgeHooks = $state(false);
  const edgeCalls: string[] = [];
  const edges: {
    id: number;
    boundary?: string;
    ms?: number;
    commit?: boolean;
  }[] = [];

  function assert(condition: boolean, message: string) {
    if (!condition) throw new Error(message);
  }
  function canvas(): HTMLCanvasElement {
    const element = host.querySelector('canvas');
    if (!element) throw new Error('Missing waveform canvas');
    return element;
  }
  async function paint() {
    await tick();
    await new Promise<void>((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
    );
  }
  async function reset() {
    mounted = false;
    await tick();
    sceneCuts = [];
    timing = { ...defaultTiming };
    ranges = [];
    seeks = [];
    clearRequests = 0;
    boundCueId = null;
    editCursor = null;
    menuOpens = 0;
    cues = [];
    selected = null;
    selections = [];
    activeGesture = false;
    range = [1, 2];
    start = 0;
    span = 10;
    duration = 60;
    enabled = true;
    width = 600;
    position = null;
    issues = new Map();
    mounted = true;
    await paint();
    // Handler/lifecycle coverage only. Synthetic events cannot acquire OS capture.
    const element = canvas();
    let captured: number | null = null;
    element.setPointerCapture = (id) => {
      captured = id;
    };
    element.hasPointerCapture = (id) => captured === id;
    element.releasePointerCapture = () => {
      captured = null;
    };
  }
  async function pointer(
    type: string,
    x: number,
    pointerId = 1,
    button = 0,
    shiftKey = false,
    altKey = false,
  ) {
    const element = canvas();
    element.dispatchEvent(
      new PointerEvent(type, {
        pointerId,
        button,
        shiftKey,
        altKey,
        isPrimary: pointerId === 1,
        bubbles: true,
        clientX: element.getBoundingClientRect().left + x,
        clientY: element.getBoundingClientRect().top + 40,
      }),
    );
    await tick();
  }
  async function checkCueLayer() {
    await reset();
    range = null;
    cues = [
      { id: 1, startMs: 1000, endMs: 2000, text: 'Sample one' },
      { id: 2, startMs: 2500, endMs: 3500, text: 'Sample two' },
    ];
    selected = 1;
    sceneCuts = [2.1];
    const draws: string[] = [];
    const original = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (label, ...args) {
      if (label.startsWith('Sample ')) draws.push(label);
      original.call(this, label, ...args);
    };
    try {
      for (const zoom of [4, 10, 25]) {
        span = zoom;
        await paint();
        const baseline = canvas().toDataURL();
        assert(draws.includes('Sample one'), 'Zoom must draw selected label');
        draws.length = 0;
        position = 3;
        await paint();
        assert(canvas().toDataURL() !== baseline, 'Playhead must move');
        position = null;
        await paint();
        assert(
          canvas().toDataURL() === baseline,
          'Restoring playhead must restore every pixel',
        );
        assert(
          draws.length === 0,
          'Moving only the playhead must reuse cue pixels',
        );
      }
      const element = canvas();
      const context = element.getContext('2d')!;
      const copy = context.drawImage.bind(context);
      let presentations = 0;
      const previousWidth = element.width;
      const previousHeight = element.height;
      try {
        // A dimension write clears the canvas even when assigned the same value.
        for (const dimension of ['width', 'height'] as const) {
          Object.defineProperty(element, dimension, {
            configurable: true,
            get: () => (dimension === 'width' ? previousWidth : previousHeight),
            set: () => {
              throw new Error('Resized a fixed viewport during playback');
            },
          });
        }
        context.drawImage = (...args: unknown[]) => {
          presentations++;
          Reflect.apply(copy, context, args);
        };
        position = 0.5;
        await tick();
        position = 1.5;
        await tick();
        position = 2.5;
        await paint();
        assert(
          presentations === 1,
          'Multiple playhead updates before a frame must paint once',
        );
      } finally {
        context.drawImage = copy;
        Reflect.deleteProperty(element, 'width');
        Reflect.deleteProperty(element, 'height');
      }
      position = null;
      draws.length = 0;
      cues = cues.map((cue) => ({ ...cue }));
      await paint();
      assert(
        draws.length === 0,
        'Equivalent cue snapshots must reuse the layer',
      );
      cues = Array.from({ length: 512 }, (_, i) => ({
        id: i + 1,
        startMs: 1010,
        endMs: 1011,
        text: 'Sample ' + (i + 1),
      }));
      selected = 100;
      draws.length = 0;
      await paint();
      assert(
        draws.length === 1 && draws[0] === 'Sample 100',
        'Only the selected label draws when every clip is empty',
      );
      // Coincident cues exercise the original paint order. The last cue's
      // issue stripe and the selected label still draw when their bounds fit.
      cues = cues.map((cue) => ({ ...cue, endMs: 5010 }));
      selected = 512;
      issues = new Map([['512', 'violation']]);
      draws.length = 0;
      await paint();
      assert(draws.includes('Sample 512'), 'Dense selected cue lost its label');
      const x = Math.ceil((canvas().width * 1.01) / span);
      const stripe = () =>
        context
          .getImageData(x + 1, Math.round((40 * canvas().width) / width), 1, 1)
          .data.join(',');
      const marked = stripe();
      const markedImage = canvas().toDataURL();
      issues = new Map();
      await paint();
      assert(
        marked !== stripe() && markedImage !== canvas().toDataURL(),
        'Dense issue stripe must update',
      );
      // The last backing pixel may be only partly covered by each of the two
      // background fills (waveform, then gap strip). Preserve both blends.
      cues = [];
      sceneCuts = [];
      width = 600 + 0.65 / devicePixelRatio;
      await paint();
      const surface = canvas();
      const bounds = surface.getBoundingClientRect();
      const reference = document.createElement('canvas');
      reference.width = surface.width;
      reference.height = surface.height;
      const expected = reference.getContext('2d')!;
      expected.scale(devicePixelRatio, devicePixelRatio);
      expected.fillRect(0, 0, bounds.width, bounds.height);
      expected.fillRect(0, bounds.height - 12, bounds.width, 12);
      const edgeAlpha = (ctx: CanvasRenderingContext2D) =>
        ctx.getImageData(surface.width - 1, surface.height - 2, 1, 1).data[3];
      assert(
        edgeAlpha(surface.getContext('2d')!) === edgeAlpha(expected),
        'Fractional gap-strip edge lost a background blend',
      );
    } finally {
      CanvasRenderingContext2D.prototype.fillText = original;
    }
  }

  async function run() {
    try {
      await reset();
      cues = [{ id: 1, startMs: 1000, endMs: 2000, text: 'Hover' }];
      await tick();
      await pointer('pointerenter', 90);
      assert(
        getComputedStyle(canvas()).cursor === 'crosshair',
        'A cue body is a point placement target',
      );
      await checkCueLayer();
      results.push(
        'PASS: waveform layers preserve zoomed cue pixels and reuse them while the playhead moves',
      );
      await reset();
      cues = [{ id: 1, startMs: 1000, endMs: 2000, text: 'Selected' }];
      selected = 1;
      await tick();
      await pointer('pointerdown', 90, 1, 2);
      await pointer('pointerup', 90, 1, 2);
      assert(
        !ranges.length &&
          !clearRequests &&
          range?.[0] === 1 &&
          range?.[1] === 2 &&
          seeks.length === 1,
        'Right-click preserves the range and seeks once',
      );
      const secondaryTarget = seeks[0];
      await pointer('pointerdown', 90);
      await pointer('pointerup', 90);
      assert(
        seeks[1] === secondaryTarget,
        'Both buttons seek to the same pixel time',
      );
      results.push('PASS: right-click seeks and preserves the range');

      await reset();
      await pointer('pointerdown', 180);
      await pointer('pointermove', 300);
      assert(
        !ranges.length && range?.[0] === 1 && range?.[1] === 2,
        'Drag preview must not publish an accepted range',
      );
      await pointer('pointerup', 360);
      await pointer('pointerup', 360);
      assert(
        ranges.length === 1 && ranges[0]?.[0] === 3 && ranges[0]?.[1] === 6,
        'Release must include final coordinates and publish exactly once',
      );
      results.push('PASS: range preview commits final coordinates once');

      for (const cancellation of [
        'Escape',
        'window blur',
        'pointercancel',
        'lostpointercapture',
        'resize',
        'viewport',
        'zoom',
        'duration',
        'disabled',
        'unmount',
      ]) {
        await reset();
        await pointer('pointerdown', 180);
        await pointer('pointermove', 300);
        if (cancellation === 'Escape')
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        else if (cancellation === 'window blur')
          window.dispatchEvent(new Event('blur'));
        else if (cancellation === 'resize') width = 500;
        else if (cancellation === 'viewport') start = 10;
        else if (cancellation === 'zoom') span = 5;
        else if (cancellation === 'duration') duration = 30;
        else if (cancellation === 'disabled') enabled = false;
        else if (cancellation === 'unmount') mounted = false;
        else await pointer(cancellation, 300);
        await paint();
        if (mounted) {
          await pointer('pointermove', 360);
          await pointer('pointerup', 360);
        }
        assert(
          !ranges.length &&
            !seeks.length &&
            range?.[0] === 1 &&
            range?.[1] === 2,
          `${cancellation}: cancelled drag must preserve the original range`,
        );
        results.push(`PASS: ${cancellation} cancels without a later commit`);
      }

      await reset();
      await pointer('pointerdown', 180);
      await pointer('pointermove', 300, 2);
      await pointer('pointercancel', 300, 2);
      await pointer('pointerup', 300, 2);
      assert(
        !ranges.length && !seeks.length,
        'Foreign pointer must not control the gesture',
      );
      await pointer('pointerup', 360);
      assert(
        ranges.length === 1 && ranges[0]?.[0] === 3 && ranges[0]?.[1] === 6,
        'Original pointer must still commit after unrelated input',
      );
      results.push(
        'PASS: unrelated pointer cannot move, cancel or commit selection',
      );

      await reset();
      await pointer('pointerdown', 180);
      await pointer('pointerup', 181);
      assert(
        !ranges.length &&
          range === null &&
          clearRequests === 1 &&
          seeks.length === 1 &&
          seeks[0] === 3.017,
        'Empty-space click must clear the range and seek',
      );
      results.push(
        'PASS: empty-space click clears the selected range and seeks',
      );
      await reset();
      canvas().focus();
      canvas().dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      );
      assert(
        range === null && !seeks.length && clearRequests === 1,
        'Escape on the waveform clears the range without seeking or clearing the loop',
      );
      results.push('PASS: focused Escape clears only the range');
      await reset();
      enabled = false;
      position = 1.5;
      await tick();
      canvas().focus();
      const keyboardMenu = new MouseEvent('contextmenu', {
        cancelable: true,
        bubbles: true,
      });
      canvas().dispatchEvent(keyboardMenu);
      assert(
        keyboardMenu.defaultPrevented && menuOpens === 0 && !seeks.length,
        'A disabled waveform must consume the keyboard menu without opening or seeking',
      );
      results.push('PASS: disabled waveform suppresses the keyboard menu');
      await pointer('pointerdown', 180);
      await pointer('pointerup', 360);
      assert(
        !ranges.length && !seeks.length,
        'Disabled waveform rejects new selection and seek',
      );
      results.push('PASS: disabled waveform cannot start a gesture');
      await reset();
      const wheel = (deltaX: number, deltaY: number, ctrlKey = false) => {
        const element = canvas();
        const event = new WheelEvent('wheel', {
          deltaX,
          deltaY,
          ctrlKey,
          bubbles: true,
          cancelable: true,
          clientX: element.getBoundingClientRect().left + 300,
        });
        element.dispatchEvent(event);
        return event;
      };
      await pointer('pointerdown', 180);
      await pointer('pointermove', 300);
      assert(
        wheel(60, 0).defaultPrevented,
        'Wheel must prevent page scrolling',
      );
      await tick();
      await pointer('pointerup', 360);
      assert(
        start === 0.375 && span === 10 && !ranges.length && !seeks.length,
        'Pan must cancel drag without changing range or seeking',
      );
      results.push(
        'PASS: wheel pans and cancels pending selection without seeking',
      );
      const anchor = start + span / 2;
      wheel(0, -100, true);
      await tick();
      assert(
        span < 10 &&
          Math.abs(start + span / 2 - anchor) < 1e-10 &&
          !seeks.length,
        'Zoom must preserve pointer anchor and transport',
      );
      results.push('PASS: wheel zoom preserves pointer anchor and transport');
      const pinchStart = start,
        pinchSpan = span;
      for (const [name, scale] of [
        ['gesturestart', 1],
        ['gesturechange', 2],
        ['gestureend', 2],
      ] as const) {
        const event = new Event(name, { cancelable: true });
        Object.assign(event, {
          scale,
          clientX: canvas().getBoundingClientRect().left + 150,
        });
        canvas().dispatchEvent(event);
        await tick();
      }
      assert(
        span === pinchSpan / 2 &&
          Math.abs(start + span / 4 - (pinchStart + pinchSpan / 4)) < 1e-9 &&
          !activeGesture,
        'Cumulative WebKit pinch preserves anchor and releases paging',
      );
      results.push(
        'PASS: WebKit gesture magnification keeps the pointer anchor',
      );
      enabled = false;
      await tick();
      const priorStart = start;
      const priorSpan = span;
      assert(
        !wheel(60, -100).defaultPrevented,
        'Disabled navigation must not consume wheel',
      );
      await tick();
      assert(
        start === priorStart && span === priorSpan,
        'Disabled navigation changed viewport',
      );
      results.push('PASS: disabled waveform ignores wheel navigation');
      await reset();
      cues = [
        { id: 1, startMs: 2000, endMs: 4000, text: 'First' },
        { id: 2, startMs: 3000, endMs: 5000, text: 'Overlap' },
      ];
      await tick();
      await pointer('pointerdown', 150);
      assert(activeGesture, 'Pointer down freezes paging');
      await pointer('pointerup', 150);
      assert(
        !selections.length &&
          !activeGesture &&
          range === null &&
          seeks.at(-1) === 2.5,
        'A point click leaves list focus alone',
      );
      await pointer('pointerdown', 150);
      await pointer('pointerup', 150);
      assert(
        !selections.length && seeks.at(-1) === 2.5,
        'A repeated point click is still a point',
      );
      results.push('PASS: point clicks clear range without cue activation');
      function activate(x: number) {
        const rect = canvas().getBoundingClientRect();
        canvas().dispatchEvent(
          new MouseEvent('dblclick', {
            bubbles: true,
            clientX: rect.left + x,
            clientY: rect.top + 40,
          }),
        );
      }
      selected = 1;
      await tick();
      activate(210);
      assert(
        selections.at(-1) === 1,
        'Selected overlapping cue wins activation',
      );
      selected = null;
      await tick();
      activate(210);
      assert(
        selections.at(-1) === 2,
        'Last painted overlapping cue wins otherwise',
      );
      const count = selections.length;
      activate(240);
      assert(
        selections.length === count,
        'Double-click on edge has no plugin hook',
      );
      results.push(
        'PASS: double-click activates the selected or topmost cue body',
      );
      await pointer('pointerdown', 150);
      await pointer('pointerup', 360);
      assert(
        ranges.length === 1 && range?.[0] === 2.5 && range?.[1] === 6,
        'Drag in a cue marks a free range',
      );
      await pointer('pointerdown', 305, 1, 0, true);
      await pointer('pointerup', 310, 1, 0, true);
      assert(
        range?.[0] === 2.5 && range?.[1] === 5.167,
        'Shift moves only nearer free endpoint',
      );
      results.push(
        'PASS: drag and Shift adjust the free range independently of cues',
      );
      span = 1;
      await paint();
      await pointer('pointerdown', 200);
      await pointer('pointerup', 218);
      assert(range === null, 'Drop free range shorter than 40 ms');
      await pointer('pointerdown', 200);
      await pointer('pointerup', 224);
      assert(ranges.at(-1)?.[1] === 0.373, 'Keep 40 ms free range');
      results.push('PASS: 40 ms minimum applies to free ranges');
      start = 2;
      await tick();
      await pointer('pointerdown', 200, 1, 1);
      await pointer('pointermove', 260, 1, 1);
      await pointer('pointerup', 260, 1, 1);
      assert(start === 1.9 && !activeGesture, 'Middle drag pans independently');
      results.push('PASS: middle drag pans without changing the range');
      for (const theme of ['dark', 'light']) {
        await reset();
        document.documentElement.dataset.theme = theme;
        range = null;
        sceneCuts = [5];
        await paint();
        const element = canvas(),
          ctx = element.getContext('2d')!;
        const scale = element.width / element.getBoundingClientRect().width;
        const pixel = (x: number, y: number) =>
          Array.from(
            ctx.getImageData(Math.floor(x * scale), Math.floor(y * scale), 1, 1)
              .data,
          ).join(',');
        const cut = pixel(300, 40);
        assert(
          Array.from({ length: 30 }, (_, i) => pixel(300, 40 + i)).every(
            (value) => value === cut,
          ),
          'Cut must be solid, not dashed',
        );
        assert(cut !== pixel(303, 40), 'Cut must contrast with background');
        cues = [
          { id: 1, startMs: 1000, endMs: 2000, text: '' },
          { id: 2, startMs: 3000, endMs: 4000, text: '' },
        ];
        await paint();
        assert(
          pixel(150, 149) !== pixel(270, 149),
          'Gap lane must paint neutral gaps',
        );
        timing = { ...defaultTiming, enabled: true, cueGapMs: 1500 };
        await paint();
        assert(
          pixel(150, 149) !== pixel(270, 149),
          'Gap lane must paint below-minimum warning',
        );
        sceneCuts = [];
        cues = [{ id: 500, startMs: 5000, endMs: 6000, text: '' }];
        timing = { ...defaultTiming, enabled: true };
        await paint();
        await pointer('pointerdown', 60);
        await pointer('pointermove', 294);
        assert(
          !!host
            .querySelector('[role="status"]')
            ?.textContent?.includes('80 ms before #12'),
          'Snap label must name original cue number and legal endpoint',
        );
        canvas().dispatchEvent(
          new PointerEvent('pointermove', {
            pointerId: 1,
            isPrimary: true,
            button: 0,
            bubbles: true,
            altKey: true,
            clientX: canvas().getBoundingClientRect().left + 294,
          }),
        );
        await tick();
        assert(
          !canvas().getAttribute('aria-describedby'),
          'Alt bypass clears snap label',
        );
        window.dispatchEvent(new Event('blur'));
        await paint();
        results.push(
          `PASS: ${theme} solid cuts, gap lane, named snap guide and Alt bypass`,
        );
      }
      await reset();
      testEdges = true;
      cues = [{ id: 5, startMs: 2000, endMs: 4000, text: 'Unselected' }];
      await paint();
      await pointer('pointerdown', 123);
      await pointer('pointermove', 126);
      assert(!edges.length, 'Three pixels of movement remain a click');
      await pointer('pointerup', 126);
      assert(
        seeks.at(-1) === 2.1 && !edges.length,
        'Clicking near an edge places a point without editing',
      );
      selected = 5;
      range = [2, 4];
      await tick();
      await pointer('pointerdown', 120);
      await pointer('pointerup', 120);
      assert(
        seeks.at(-1) === 2 && !edges.length,
        'Clicking a selected start edge seeks without timing edits',
      );
      await pointer('pointerdown', 240);
      await pointer('pointerup', 240);
      assert(
        seeks.at(-1) === 4 && !edges.length,
        'Clicking a cue end boundary seeks without timing edits',
      );
      results.push(
        'PASS: cue-edge clicks and three-pixel movement preserve ordinary selection and seeking',
      );
      edgeHooks = true;
      await tick();
      for (const x of [120, 240]) {
        for (const detail of [1, 2]) {
          await pointer('pointerdown', x);
          await pointer('pointerup', x);
          canvas().dispatchEvent(
            new MouseEvent('click', { bubbles: true, detail }),
          );
        }
        activate(x);
      }
      assert(
        edgeCalls.join(',') === 'start5,end5' && !edges.length,
        'Double-click launched more than one edge handler',
      );
      edgeHooks = false;
      await tick();
      results.push(
        'PASS: start and end double-clicks each invoke one chosen handler',
      );
      await pointer('pointerdown', 123);
      await paint();
      await pointer('pointermove', 183);
      await pointer('pointerup', 183);
      assert(
        edges[0]?.id === 5 &&
          edges.at(-1)?.commit === true &&
          edges.at(-2)?.ms === 3000 &&
          !ranges.length,
        'Nearby edge starts boundary gesture and commits once',
      );
      await pointer('pointerdown', 130);
      await pointer('pointermove', 190);
      await pointer('pointerup', 190);
      assert(
        ranges.length === 1,
        'Near miss outside six pixels remains range selection',
      );
      await pointer('pointerdown', 120);
      await pointer('pointermove', 130);
      await paint();
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
      await tick();
      assert(edges.at(-1)?.commit === false, 'Escape cancels an edge gesture');
      results.push(
        'PASS: unselected edges, six-pixel near misses and Escape use boundary callbacks',
      );
      await reset();
      testEdges = true;
      selected = 5;
      cues = [{ id: 5, startMs: 2000, endMs: 2400, text: 'ASS line' }];
      start = 2;
      span = 1;
      range = [2, 2.4];
      await paint();
      const priorEdges = edges.length;
      await pointer('pointerdown', 240, 1, 0, true);
      await pointer('pointermove', 246, 1, 0, true);
      await pointer('pointerup', 246, 1, 0, true);
      assert(
        range?.[1] === 2.41 && edges.length === priorEdges,
        'Free range equal to cue times stays free under Shift',
      );
      range = [2, 2.4];
      boundCueId = 5;
      await tick();
      await pointer('pointerdown', 246, 1, 0, true);
      await pointer('pointerup', 246, 1, 0, true);
      assert(
        edges.at(-2)?.boundary === 'end' &&
          edges.at(-2)?.ms === 2410 &&
          edges.at(-1)?.commit === true,
        'Bound Shift-click requests the 10 ms cue end change',
      );
      results.push(
        'PASS: equal free and bound ranges have distinct Shift endpoint behavior',
      );
      await reset();
      sceneCuts = [3.1];
      timing = { ...defaultTiming, enabled: true };
      await tick();
      await pointer('pointerdown', 185);
      await pointer('pointerup', 185);
      assert(seeks.at(-1) === 3.1, 'Point snaps to the cut itself');
      await pointer('pointerdown', 185, 1, 0, false, true);
      await pointer('pointerup', 185, 1, 0, false, true);
      assert(seeks.at(-1) === 3.083, 'Alt bypasses magnetic point snap');
      results.push(
        'PASS: point snapping and Alt bypass preserve millisecond targeting',
      );
      complete = true;
    } catch (error) {
      results.push(`FAIL: ${String(error)}`);
    }
  }
  onMount(() => {
    void run();
  });
</script>

<h1>Waveform selection interaction regression</h1>
<p>
  Production component; synthetic pointer/keyboard events and real layout
  lifecycle. No native capture or audio claim.
</p>
<div bind:this={host} style:width={`${width}px`} style="height: 160px;">
  {#if mounted}
    <Waveform
      view={null}
      {sceneCuts}
      {timing}
      cueNumbers={new Map([[500, 12]])}
      {start}
      {span}
      {duration}
      {enabled}
      {position}
      {cues}
      {selected}
      {editCursor}
      {boundCueId}
      {issues}
      edgeActions={edgeHooks
        ? {
            start: 'VSS general',
            end: 'VSS general',
            preview: (boundary, id) => edgeCalls.push(boundary + id),
          }
        : undefined}
      onedge={testEdges
        ? {
            begin: async (id, current) => {
              if (!current()) return false;
              edges.push({ id });
              return true;
            },
            preview: (boundary, ms) => edges.push({ id: 5, boundary, ms }),
            finish: (commit) => edges.push({ id: 5, commit }),
          }
        : undefined}
      oncontext={() => menuOpens++}
      onselect={(id) => selections.push(id)}
      ongesture={(active) => (activeGesture = active)}
      {range}
      onpoint={(value) => {
        seeks.push(value);
        editCursor = value;
      }}
      onclearrange={() => {
        clearRequests++;
        range = null;
        boundCueId = null;
      }}
      onrange={(value) => {
        ranges.push(value);
        range = value;
      }}
      onwidth={() => {}}
      onnavigate={(next) => {
        start = next.start;
        span = next.span;
      }}
    />
  {/if}
</div>
<ul>
  {#each results as result (result)}<li>{result}</li>{/each}
</ul>
{#if complete}<strong>
    PASS: all {results.length} interaction checks
  </strong>{/if}
