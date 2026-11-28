// Opt-in benchmark. Instrument the production functions only in this Vite build.
import { performance } from 'node:perf_hooks';
import { writeFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import os from 'node:os';
import { chromium } from '@playwright/test';
import { build, preview } from 'vite';
import * as timing from '../src/lib/timing/magnetic-timing.ts';
import {
  durationMs,
  width,
  makeCues,
  cuts,
  offset,
} from '../tests/frontend/magnetic-benchmark/corpus.ts';

const root = 'tests/frontend/magnetic-benchmark';
const outDir = 'target/magnetic-benchmark';
const policy = { ...timing.defaultTiming, enabled: true };
const warm = 5,
  samples = 50;
const counts = [10000, 50000, 100000];
const stats = (values) => {
  const ordered = values.toSorted((a, b) => a - b);
  const at = (q) =>
    Number(ordered[Math.ceil(q * ordered.length) - 1].toFixed(6));
  return { median: at(0.5), p95: at(0.95), max: at(1) };
};
const head = execFileSync('git', ['rev-parse', 'HEAD'], {
  encoding: 'utf8',
}).trim();
const receipt = {
  head,
  cpu: os.cpus()[0].model,
  os: os.version(),
  arch: os.arch(),
  node: process.version,
  browser: '',
  rows: [],
};
function record(row) {
  receipt.rows.push(row);
  console.log(JSON.stringify(row));
  writeFileSync(
    `${outDir}/receipt.json`,
    JSON.stringify(receipt, null, 2) + '\n',
  );
}

function measureNode(count) {
  const cues = makeCues(count);
  const cue = cues[count / 2];
  const buildIndex = timing['buildSnapIndex'];
  const index = buildIndex?.(cues, cuts, policy, cue.id, 10);
  const values = [];
  for (let i = 0; i < warm + samples; i++) {
    const pointer = cue.endMs + (offset(i) * durationMs) / width;
    const t = performance.now();
    const result = buildIndex
      ? timing.snapBoundary(
          index,
          pointer,
          'end',
          cue.startMs,
          80000,
          durationMs,
        )
      : timing.snapBoundary(
          pointer,
          'end',
          cue.startMs,
          cue.id,
          cues,
          cuts,
          policy,
          80000,
          durationMs,
          false,
          10,
        );
    const elapsed = performance.now() - t;
    if (!result.target) throw new Error('Missing Node snap');
    if (i >= warm) values.push(elapsed);
  }
  record({ runtime: 'node', count, gesture: 'edge', snap: stats(values) });
}

const instrumentation = {
  name: 'time-magnetic-benchmark',
  enforce: 'pre',
  transform(source, id) {
    if (!id.endsWith('/src/lib/timing/magnetic-timing.ts')) return;
    for (const name of ['snapBoundary', 'buildSnapIndex']) {
      const signature = 'export function ' + name + '(';
      if (!source.includes(signature)) continue;
      source = source.replace(signature, 'function measured_' + name + '(');
      source += `\nexport function ${name}(...args) {
        const start = performance.now();
        const result = measured_${name}(...args);
        globalThis.snapBench.${name}.push(performance.now()-start);
        ${name === 'snapBoundary' ? 'if (result.target) globalThis.snapBench.hits++;' : ''}
        return result;
      }\n`;
    }
    return source;
  },
};

// This runs in the page. Capture/bubble brackets the component's pointerdown.
// A task posted from rAF runs after the frame's callbacks and rendering steps.
function installRecorder() {
  const data = (globalThis.snapBench = {
    snapBoundary: [],
    buildSnapIndex: [],
    starts: [],
    moves: [],
    hits: 0,
    armed: false,
  });
  let began = 0;
  window.addEventListener(
    'pointerdown',
    () => {
      data.buildSnapIndex.length = 0;
      began = performance.now();
    },
    true,
  );
  window.addEventListener('pointerdown', () => {
    data.starts.push({
      start: performance.now() - began,
      build: data.buildSnapIndex.slice(),
    });
  });
  window.addEventListener(
    'pointermove',
    () => {
      if (!data.armed) return;
      data.snapBoundary.length = 0;
      data.hits = 0;
      began = performance.now();
    },
    true,
  );
  window.addEventListener('pointermove', () => {
    if (!data.armed) return;
    const start = began;
    const snaps = data.snapBoundary.slice();
    const hits = data.hits;
    requestAnimationFrame(() =>
      setTimeout(() => {
        data.moves.push({ frame: performance.now() - start, snaps, hits });
        data.armed = false;
      }, 0),
    );
  });
}

async function measureDrag(browser, url, count, gesture) {
  const page = await browser.newPage({
    viewport: { width: 1100, height: 400 },
  });
  try {
    await page.addInitScript(installRecorder);
    await page.goto(url + '?count=' + count);
    const canvas = page.locator('canvas');
    await canvas.waitFor();
    const rect = await canvas.boundingBox();
    if (rect.width !== width) throw new Error('Unexpected waveform width');
    const edge = gesture === 'edge';
    const handle = await page
      .locator('[aria-label^="Cue end boundary"]')
      .boundingBox();
    const x = edge ? handle.x + handle.width / 2 : rect.x + 350;
    const y = edge ? handle.y + handle.height / 2 : rect.y + 10;
    await page.evaluate(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    // Collect real pointerdown samples separately from the continuous drag.
    for (let i = 0; i < warm + samples; i++) {
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.up();
    }
    await page.mouse.down();
    for (let i = 0; i < warm + samples; i++) {
      await page.evaluate(() => {
        globalThis.snapBench.armed = true;
      });
      await page.mouse.move(edge ? x + offset(i) : rect.x + 500 + offset(i), y);
      await page.waitForFunction(() => !globalThis.snapBench.armed);
    }
    await page.mouse.up();
    const { starts, moves } = await page.evaluate(() => globalThis.snapBench);
    const measured = moves.slice(warm);
    if (
      measured.length !== samples ||
      measured.some(
        (m) => m.snaps.length !== (edge ? 1 : 2) || m.hits !== m.snaps.length,
      )
    )
      throw new Error('Missing production snap calls for ' + gesture);
    const captures = starts.slice(warm, warm + samples);
    if (
      captures.length !== samples ||
      captures.some(
        (s) => s.build.length !== (timing['buildSnapIndex'] ? 1 : 0),
      )
    )
      throw new Error('Unexpected capture count');
    record({
      runtime: 'chromium',
      count,
      gesture,
      start: stats(captures.map((s) => s.start)),
      build: captures[0].build.length
        ? stats(captures.map((s) => s.build[0]))
        : null,
      snap: stats(measured.map((m) => m.snaps.reduce((a, b) => a + b, 0))),
      frame: stats(measured.map((m) => m.frame)),
    });
  } finally {
    await page.close();
  }
}

mkdirSync(outDir, { recursive: true });
for (const count of counts) measureNode(count);
await build({
  plugins: [instrumentation],
  build: {
    outDir,
    emptyOutDir: false,
    rollupOptions: { input: root + '/index.html' },
  },
});
const server = await preview({
  build: { outDir },
  preview: {
    host: '127.0.0.1',
    port: 0,
    headers: {
      'Cross-Origin-Opener-Policy': 'same-origin',
      'Cross-Origin-Embedder-Policy': 'require-corp',
    },
  },
});
try {
  const browser = await chromium.launch();
  try {
    receipt.browser = browser.version();
    console.log(receipt.cpu, receipt.os, receipt.browser);
    const url = `http://127.0.0.1:${server.httpServer.address().port}/${root}/`;
    for (const count of counts)
      for (const gesture of ['edge', 'range'])
        await measureDrag(browser, url, count, gesture);
  } finally {
    await browser.close();
  }
} finally {
  await server.close();
}
