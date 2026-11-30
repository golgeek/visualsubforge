import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
const run = promisify(execFile);
export const time = (ms) =>
  `${[Math.floor(ms / 3600000), Math.floor(ms / 60000) % 60, Math.floor(ms / 1000) % 60].map((n) => String(n).padStart(2, '0')).join(':')},${String(ms % 1000).padStart(3, '0')}`;
export async function identity(path) {
  const bytes = await readFile(path);
  const info = await stat(path, { bigint: true });
  let hash = 0xcbf29ce484222325n;
  for (const offset of [
    0,
    Math.floor(bytes.length / 2),
    Math.max(0, bytes.length - 65536),
  ]) {
    for (const byte of bytes.subarray(offset, offset + 65536))
      hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x100000001b3n);
  }
  return {
    size: bytes.length,
    modified: `${info.mtimeNs / 1000000000n}.${String(info.mtimeNs % 1000000000n).padStart(9, '0')}`,
    sampleHash: hash.toString(16).padStart(16, '0'),
  };
}

export async function makeVideos(root, stem, segments) {
  const small = join(root, `${stem}-small.mkv`),
    large = join(root, `${stem}-large.mkv`);
  const inputs = segments.flatMap(([color, duration]) => [
    '-f',
    'lavfi',
    '-i',
    `color=c=${color}:s=160x90:r=24:d=${duration}`,
  ]);
  await run(
    process.env.VSF_FFMPEG ?? 'ffmpeg',
    [
      '-v',
      'error',
      '-nostdin',
      ...inputs,
      '-filter_complex',
      `${segments.map((_, i) => `[${i}:v]`).join('')}concat=n=${segments.length}:v=1:a=0[out]`,
      '-map',
      '[out]',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-threads',
      '1',
      small,
    ],
    { timeout: 30000 },
  );
  await run(
    process.env.VSF_FFMPEG ?? 'ffmpeg',
    [
      '-v',
      'error',
      '-nostdin',
      '-f',
      'lavfi',
      '-i',
      "nullsrc=s=64x64:r=5/7,geq=lum='16+219*mod(N,2)':cb=128:cr=128",
      '-frames:v',
      '10001',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-g',
      '1',
      '-threads',
      '1',
      large,
    ],
    { timeout: 60000 },
  );
  return { small, large };
}

// An automatic cue preview can still be using the worker after Undo. Keep the
// original session and revision so a stale request still fails immediately.
export function startTimingProposal(invoke, until, request) {
  return until('timing proposal worker admission', async () => {
    try {
      return await invoke('timing_fix_start', request);
    } catch (error) {
      if (error.cause?.kind === 'workerBusy') return false;
      throw error;
    }
  });
}

// Start and measure in the same WebView call so driver latency does not move
// the edit or cancellation outside the 10k calculation.
export function measureTimingInteraction(browser, until, request, draft) {
  return until('10k timing worker admission', () =>
    browser.execute(
      async (request, draft) => {
        const invoke = window.__TAURI__.core.invoke;
        let id;
        try {
          id = await invoke('timing_fix_start', request);
        } catch (reason) {
          if (reason?.kind === 'workerBusy') return false;
          throw new Error(reason?.message ?? String(reason), { cause: reason });
        }
        const input = document.querySelector('[aria-label="Subtitle text"]');
        const start = performance.now();
        input.value = draft;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const typingMs = performance.now() - start;
        const cancelStart = performance.now();
        await invoke('timing_fix_cancel', { id });
        let view;
        do {
          view = await invoke('timing_fix_view', {
            section: 'changes',
            id,
            offset: 0,
            limit: 100,
          });
          if (performance.now() - cancelStart > 1000)
            throw new Error('Timing cancellation exceeded budget');
        } while (view.phase === 'cancelling');
        return {
          typingMs,
          cancellationMs: performance.now() - cancelStart,
          phase: view.phase,
        };
      },
      request,
      draft,
    ),
  );
}
