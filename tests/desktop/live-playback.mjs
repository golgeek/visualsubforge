// Optional media portion of the live benchmark. Only normal UI actions drive
// playback and waveform navigation. Read-only IPC observes the native player.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { previewAcknowledged } from './preview-acknowledgement.mjs';

export async function makeClip(root) {
  const path = join(root, 'dialogue.mkv');
  await promisify(execFile)(
    process.env.VSF_FFMPEG ?? 'ffmpeg',
    [
      '-v',
      'error',
      '-nostdin',
      '-f',
      'lavfi',
      '-i',
      'testsrc2=s=640x360:r=24:d=12',
      '-f',
      'lavfi',
      '-i',
      'sine=frequency=440:sample_rate=48000:duration=12',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-threads',
      '1',
      '-c:a',
      'pcm_s16le',
      path,
    ],
    { timeout: 30000 },
  );
  return path;
}

export async function openClip({ browser, invoke, menu, until, ready }) {
  const media = async () => {
    const m = await invoke('media_action', {
      action: { kind: 'status' },
      session: 0,
    });
    assert.equal(m.error, null);
    assert.equal(m.subtitlePreviewError, null);
    return m;
  };
  assert.ok(
    (await media()).available,
    'Build with desktop-e2e,media-prototype for VSF_LIVE_PLAYBACK.',
  );
  await menu('openMedia');
  const { session } = await until('video and audio loaded', async () => {
    const m = await media();
    return (
      m.loaded &&
      m.videoOutputConfigured &&
      m.audioTrack !== null &&
      m.paused &&
      !m.seeking &&
      m
    );
  });
  await ready();
  await until('waveform peaks loaded', () =>
    browser.execute(
      () =>
        !document.querySelector('.wave-message') &&
        !!document.querySelector('canvas[aria-label^="Audio waveform:"]')
          ?.width,
    ),
  );
  return async function playTrial({ mode, columns, settled, manual, click }) {
    // Read the accepted revision once, outside the timed interval.
    const expected = await browser.execute(async () => {
      const { generation, revision } = await window.__TAURI__.core.invoke(
        'document_action',
        { action: { kind: 'status' }, generation: 0, revision: 0 },
      );
      return { generation, revision };
    });
    const check = async () => {
      const m = await media();
      assert.equal(m.session, session);
      return m;
    };
    const seek = async (second) => {
      await click('Fit');
      await ready();
      const elapsed = await browser.execute(async (second) => {
        const wave = document.querySelector(
          'canvas[aria-label^="Audio waveform:"]',
        );
        wave.focus({ preventScroll: true });
        const r = wave.getBoundingClientRect();
        // Fit shows the 12s clip. Click inside the cue body, away from edges.
        const x = r.left + (r.width * (second ? 3.9 : 1.8)) / 12;
        const start = performance.now();
        wave.dispatchEvent(
          new MouseEvent('dblclick', {
            bubbles: true,
            cancelable: true,
            detail: 2,
            clientX: x,
            clientY: r.bottom - 8,
          }),
        );
        const text = second ? 'Je suis là. 2' : 'Léa, attends-moi ! 1';
        while (
          document.querySelector('[aria-label="Subtitle text"]').value !== text
        ) {
          await new Promise((resolve) => requestAnimationFrame(resolve));
          if (performance.now() - start > 3000)
            throw new Error('Waveform navigation stalled at ' + text);
        }
        return performance.now() - start;
      }, second);
      await ready();
      const m = await until('native preview at clicked cue', async () => {
        const m = await check();
        return (
          previewAcknowledged(m, session, expected) &&
          m.paused &&
          Math.abs(m.positionSeconds - (second ? 3.1 : 1)) < 0.06 &&
          m
        );
      });
      if (mode !== 'off') {
        const data = await settled(columns);
        if (second) {
          assert.match(data.status, /CPS:\s+8\.1\s/);
          if (columns) assert.equal(data.cells[2], '8.1');
        } else {
          assert.equal(data.status, manual.status);
          if (columns) assert.deepEqual(data.cells, manual.cells);
        }
      }
      return { elapsed, m };
    };
    const geometry = await browser.execute(() => {
      const wave = document.querySelector(
        'canvas[aria-label^="Audio waveform:"]',
      );
      const zoom = document.querySelector('[aria-label="Zoom in waveform"]');
      const fit = [...document.querySelectorAll('.wave .panelbar button')].find(
        (button) => button.textContent.trim() === 'Fit',
      );
      return {
        width: wave.clientWidth,
        height: wave.clientHeight,
        sameRow:
          zoom.getBoundingClientRect().top === fit.getBoundingClientRect().top,
      };
    });
    if (geometry.width >= 680) {
      assert.ok(geometry.sameRow, 'Zoom controls wrapped onto a second row');
      assert.ok(geometry.height >= 48, 'Waveform ruler overlaps cue text');
    }
    const second = await seek(true);
    const first = await seek(false);
    await browser.execute(() => {
      const wave = document.querySelector(
        'canvas[aria-label^="Audio waveform:"]',
      );
      wave.focus({ preventScroll: true });
      wave.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Escape',
          bubbles: true,
          cancelable: true,
        }),
      );
      const follow = document.querySelector(
        'input[aria-label="Follow playhead"]',
      );
      if (!follow.checked) follow.click();
      document.querySelector('button[aria-label="Jump to playhead"]')?.click();
    });
    await until('cue range cleared', () =>
      browser.$('button[aria-label="Play from cursor"]').isEnabled(),
    );
    const start = performance.now();
    await menu('play');
    const followed = await until(
      'playback followed the second cue',
      async () => {
        const m = await check();
        if (m.paused || m.seeking || m.positionSeconds === null) return false;
        assert.ok(
          m.positionSeconds < 4.71,
          'Playback passed cue 2 without following it',
        );
        if (m.positionSeconds < 3.4) return false;
        return browser.execute(() => {
          const row = document.querySelector('.cue-row.selected.active');
          if (
            !row ||
            document.querySelector('[aria-label="Subtitle text"]').value !==
              'Je suis là. 2'
          )
            return null;
          return {
            status:
              document
                .querySelector('[aria-label="Live plugin feedback"] span')
                ?.textContent.trim() ?? null,
            cps:
              row.querySelectorAll('.plugin-value')[2]?.textContent.trim() ??
              null,
          };
        });
      },
    );
    if (followed.status && followed.status !== '…')
      assert.match(followed.status, /CPS:\s+8\.1\s/);
    if (columns || (followed.cps && followed.cps !== '…'))
      assert.equal(followed.cps, '8.1');
    await menu('play');
    const end = await until('paused on second cue', async () => {
      const m = await check();
      return (
        previewAcknowledged(m, session, expected) &&
        m.paused &&
        m.runState === 'paused' &&
        m
      );
    });
    const elapsedMs = performance.now() - start;
    assert.ok(end.positionSeconds >= 3.1 && end.positionSeconds < 4.71);
    const paused = mode === 'off' ? null : await settled(columns);
    if (paused) {
      assert.match(paused.status, /CPS:\s+8\.1\s/);
      if (columns) assert.equal(paused.cells[2], '8.1');
    }
    await menu('stopPlayback');
    await until(
      'transport stopped',
      async () => (await check()).runState === 'idle',
    );
    await ready();
    await seek(false);
    const delta = (key) =>
      end[key] === null || first.m[key] === null
        ? null
        : end[key] - first.m[key];
    // On Linux the counter advances on a successful renderer callback.
    // Only the macOS backend currently counts buffer swaps.
    const renderedFrames = delta('renderedFrames');
    if (end.swapCounterAvailable || process.platform === 'linux')
      assert.ok(
        renderedFrames > 0,
        'No native frames rendered during playback',
      );
    return {
      geometry,
      waveformNavigationMs: [second.elapsed, first.elapsed],
      elapsedMs,
      followed,
      before: first.m,
      after: end,
      paused,
      renderedFrames,
      swaps: end.swapCounterAvailable ? renderedFrames : null,
      decoderDrops: delta('decoderDrops'),
      outputDrops: delta('outputDrops'),
    };
  };
}
