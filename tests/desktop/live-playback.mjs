// Optional media portion of the live benchmark. Only normal UI actions drive
// playback and waveform navigation. The separate split test seeks via IPC.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { previewAcknowledged } from './preview-acknowledgement.mjs';

export async function makeClip(root, { multipleTracks = false } = {}) {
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
      ...(multipleTracks
        ? [
            '-f',
            'lavfi',
            '-i',
            'sine=frequency=660:sample_rate=48000:duration=12',
            '-f',
            'lavfi',
            '-i',
            'sine=frequency=880:sample_rate=48000:duration=12',
            '-map',
            '0:v',
            '-map',
            '1:a',
            '-map',
            '2:a',
            '-map',
            '3:a',
            '-metadata:s:a:0',
            'title=Français',
            '-metadata:s:a:1',
            'title=日本語',
          ]
        : []),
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
    // Observe and pause in the WebView in one turn. External driver round
    // trips can take longer than the remainder of cue 2 on a software GPU.
    const followed = await browser.execute(async (session) => {
      const start = performance.now();
      // Preserve diagnostics across WebKit's script error boundary, which
      // can otherwise reduce an exception to a single "@" in the receipt.
      const samples = [];
      while (performance.now() - start < 8000) {
        await new Promise((resolve) => setTimeout(resolve, 75));
        const m = await window.__TAURI__.core.invoke('media_action', {
          action: { kind: 'status' },
          session: 0,
        });
        if (m.session !== session || m.error || m.subtitlePreviewError)
          throw new Error(
            m.error || m.subtitlePreviewError || 'Media replaced',
          );
        if (m.paused || m.seeking || m.positionSeconds === null) continue;
        const row = document.querySelector('.cue-row.selected.active');
        const secondCue =
          document.querySelector('[aria-label="Subtitle text"]')?.value ===
          'Je suis là. 2';
        samples.push({
          elapsedMs: Math.round(performance.now() - start),
          position: m.positionSeconds,
          activeSelection: Boolean(row),
          secondCue,
          focus: document.activeElement?.tagName,
        });
        if (m.positionSeconds >= 4.71)
          return {
            failure: 'Playback passed cue 2 without following it',
            samples,
          };
        if (m.positionSeconds < 3.4 || !row || !secondCue) continue;
        const observed = {
          samples,
          positionSeconds: m.positionSeconds,
          status:
            document
              .querySelector('[aria-label="Live plugin feedback"] span')
              ?.textContent.trim() ?? null,
          cps:
            row.querySelectorAll('.plugin-value')[2]?.textContent.trim() ??
            null,
        };
        await window.__TAURI__.event.emit('workspace-action', 'play');
        return observed;
      }
      return {
        failure: 'Timed out waiting for playback to follow cue 2',
        samples,
      };
    }, session);
    if (followed.failure)
      assert.fail(
        `${mode}: ${followed.failure} ${JSON.stringify(followed.samples)}`,
      );
    if (followed.status && followed.status !== '…')
      assert.match(followed.status, /CPS:\s+8\.1\s/);
    if (columns || (followed.cps && followed.cps !== '…'))
      assert.equal(followed.cps, '8.1');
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
    assert.ok(
      end.positionSeconds >= 3.1 && end.positionSeconds < 4.71,
      `Paused at ${end.positionSeconds}s (${mode}, requested at ${followed.positionSeconds}s, after ${elapsedMs}ms)`,
    );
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

// Exercise the real public split action after all timed samples. Leave the
// source and the ten thousand accepted cues exactly as the test found them.
export async function splitAtCursor({
  invoke,
  browser,
  status,
  until,
  ready,
  click,
  evidence,
}) {
  const before = await status();
  // A double-click snaps to cue start. Seek inside the selected cue instead.
  const media = () =>
    invoke('media_action', { action: { kind: 'status' }, session: 0 });
  const { session } = await media();
  await invoke('media_action', {
    action: { kind: 'seek', seconds: 1.8 },
    session,
  });
  // The direct seek bypasses the editor's media session. Wait for its poll
  // to show the same paused position before capturing the palette context.
  await until('player and video scrubber paused for timed split', async () => {
    const m = await media();
    assert.equal(m.session, session);
    if (
      !previewAcknowledged(m, session, before) ||
      !m.paused ||
      !(Math.abs(m.positionSeconds - 1.8) < 0.06)
    )
      return false;
    return browser.execute((seconds) => {
      const scrubber = document.querySelector(
        'canvas[aria-label="Video scrubber"][aria-disabled="false"]',
      );
      return (
        !!scrubber &&
        Math.abs(Number(scrubber.getAttribute('aria-valuenow')) - seconds) <
          0.001
      );
    }, m.positionSeconds);
  });
  await ready();
  await browser.execute(() => {
    document
      .querySelector('canvas[aria-label^="Audio waveform:"]')
      .focus({ preventScroll: true });
    document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'k',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
  });
  await until('registered timed split', () =>
    browser.execute(() => {
      const split = [
        ...document.querySelectorAll('button[id^="palette-plugin-"]'),
      ].find((button) =>
        button.textContent.includes('Split cue at paused cursor'),
      );
      if (!split || split.disabled) return false;
      split.click();
      return true;
    }),
  );
  await until('both split parts', () =>
    browser.execute(() => {
      const dialog = document.querySelector('dialog.compact[open]');
      const error = dialog?.querySelector('[role="alert"]');
      if (error) throw new Error(error.textContent);
      return (
        dialog?.textContent.includes('New second part') &&
        dialog.textContent.includes('First part')
      );
    }),
  );
  const preview = await browser.execute(() => {
    const dialog = document.querySelector('dialog.compact[open]');
    const bottom = dialog.getBoundingClientRect().bottom;
    const texts = [
      ...dialog.querySelectorAll('article .comparison > div:last-child pre'),
    ];
    return {
      proposed: texts.map((text) => text.textContent.trim()),
      visible: texts.every(
        (text) => text.getBoundingClientRect().bottom <= bottom,
      ),
    };
  });
  await browser.saveScreenshot(join(evidence, 'live-split.png'));
  assert.deepEqual(preview.proposed, ['Léa,', 'attends-moi ! 1']);
  assert.ok(preview.visible, 'The split preview clipped the proposed dialogue');
  assert.deepEqual(await status(), before);
  await click('Apply all changes');
  await ready();
  const after = await status();
  assert.equal(after.revision, before.revision + 1);
  assert.deepEqual(after.cues.slice(2), before.cues.slice(1));
  const [first, second] = after.cues;
  assert.equal(first.text, 'Léa,');
  assert.equal(first.startMs, 1000);
  assert.equal(second.text, 'attends-moi ! 1');
  assert.equal(second.endMs, 2550);
  assert.ok(first.endMs < second.startMs);
  assert.ok(Math.abs(second.startMs - 1800) < 100);
  await click('Undo');
  await ready();
  const undone = await status();
  assert.deepEqual(undone.cues, before.cues);
  assert.equal(undone.dirty, before.dirty);
  assert.equal(
    await browser.execute(
      () => document.querySelector('[aria-label="Subtitle text"]').value,
    ),
    before.cues[0].text,
  );
  return { first, second, restored: undone.cues.length };
}

// Check recycled rows during native playback independently of playhead
// following. Keep the cue editor focused while scrolling the virtual list.
export async function scrollDuringPlayback({
  browser,
  invoke,
  menu,
  until,
  ready,
}) {
  await browser.execute(() => {
    const follow = document.querySelector(
      'input[aria-label="Follow playhead"]',
    );
    if (follow.checked) follow.click();
    document.querySelector('[aria-label="Subtitle text"]').focus();
  });
  const check = () =>
    invoke('media_action', { action: { kind: 'status' }, session: 0 });
  await menu('play');
  const before = await until('video playing', async () => {
    const s = await check();
    return s.runState === 'running' && s;
  });
  const seen = await browser.execute(async () => {
    const list = document.querySelector('.cue-list');
    const editor = document.querySelector('[aria-label="Subtitle text"]');
    const first = document.querySelector('.cue-row');
    const height = first.getBoundingClientRect().height;
    const widths = [...first.querySelectorAll('.plugin-value')].map(
      (e) => e.getBoundingClientRect().width,
    );
    const frame = () => new Promise((r) => requestAnimationFrame(r));
    const results = [];
    for (let id of [476, 10000, 5000, 10000, 1]) {
      const start = performance.now();
      list.scrollTop = id === 10000 ? list.scrollHeight : (id - 1) * height;
      const top = list.scrollTop;
      let pending = false;
      while (true) {
        await frame();
        if (list.scrollTop !== top || document.activeElement !== editor)
          throw new Error(
            'Scroll or editor focus lost at ' +
              id +
              ' ' +
              list.scrollTop +
              '/' +
              top,
          );
        const row = document.querySelector(
          '[data-cue-id="' + id + '"].cue-row',
        );
        if (performance.now() - start > 3000)
          throw new Error(
            'Columns unavailable at ' + id + ' ' + row?.textContent,
          );
        if (!row) continue;
        const cells = [...row.querySelectorAll('.plugin-value')];
        if (
          cells.length !== 8 ||
          row.getBoundingClientRect().height !== height ||
          cells.some((e, i) => e.getBoundingClientRect().width !== widths[i])
        )
          throw new Error('Layout shifted at ' + id);
        const data = cells.map((c) => c.textContent.trim());
        if (data.includes('…')) {
          pending = true;
          continue;
        }
        const cps = (
          ((id % 2 ? 'Léa, attends-moi ! ' + id : 'Je suis là. ' + id).length *
            1000) /
          (1550 + ((id - 1) % 5) * 60)
        ).toFixed(1);
        if (data[2] !== cps)
          throw new Error(
            'Incorrect CPS at ' + id + ' ' + cps + ' != ' + data[2],
          );
        results.push({
          id,
          pending,
          data,
          top,
          height,
          widths,
          elapsed: performance.now() - start,
        });
        break;
      }
    }
    return results;
  });
  const after = await check();
  assert.equal(after.runState, 'running');
  assert.ok(after.positionSeconds > before.positionSeconds);
  assert.deepEqual(seen[1].data, seen[3].data);
  assert.equal(seen[1].data[6], '—', 'Last cue cannot have a following gap');
  await menu('stopPlayback');
  await until(
    'stopped after scrolling',
    async () => (await check()).runState === 'idle',
  );
  await ready();
  await browser.execute(() => {
    const follow = document.querySelector(
      'input[aria-label="Follow playhead"]',
    );
    if (!follow.checked) follow.click();
  });
  return { seen, start: before.positionSeconds, end: after.positionSeconds };
}
