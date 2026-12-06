// Runs inside the existing identified 10k ASS/SSA desktop fixture lane.
import assert from 'node:assert/strict';
import { join } from 'node:path';
export async function batchPerformance({
  browser,
  status,
  evidence,
  extension,
}) {
  const baseline = await status();
  const result = await browser.execute(async () => {
    const b = window.__assBench;
    const times = {};
    let started = performance.now();
    document.querySelector('.cue-row').dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'a',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await b.wait(
      () =>
        document
          .querySelector('.cue-count')
          .textContent.includes('10000 selected') && b.ready(),
    );
    await b.frame();
    times.selectAllMs = performance.now() - started;
    document.querySelector('canvas[aria-label^="Audio waveform"]').focus();
    document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'k',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await b.wait(() =>
      document.querySelector('[data-action="shiftCues"]:not(:disabled)'),
    );
    const shift = document.querySelector('[data-action="shiftCues"]');
    started = performance.now();
    shift.click();
    await b.wait(
      () =>
        !document.querySelector(
          'dialog[aria-labelledby="action-browser-title"]',
        ),
    );
    const dialog = await b.wait(() =>
      document.querySelector('dialog[open][aria-labelledby="shift-title"]'),
    );
    await b.wait(() => dialog.querySelector('.apply:enabled'));
    await b.frame();
    times.previewMs = performance.now() - started;
    const rows = dialog.querySelectorAll('.change').length;
    b.button('Next').click();
    await b.wait(
      () =>
        document.querySelector('.change strong')?.textContent.trim() ===
        'Cue 101',
    );
    const before = await b.state();
    started = performance.now();
    document.querySelector('.timing-review .apply').click();
    await b.wait(
      async () =>
        (await b.state()).revision === before.revision + 1 && b.ready(),
    );
    await b.frame();
    times.acceptMs = performance.now() - started;
    await b.wait(
      () =>
        !document.querySelector('dialog[open][aria-labelledby="shift-title"]'),
    );
    const shifted = await b.state();
    if (
      !shifted.cues.every(
        (c, i) =>
          c.startMs === before.cues[i].startMs + 100 &&
          c.endMs === before.cues[i].endMs + 100 &&
          c.text === before.cues[i].text &&
          c.style === before.cues[i].style,
      )
    )
      throw new Error('Batch corrupted timings or source fields');
    if (
      !document
        .querySelector('.cue-count')
        .textContent.includes('10000 selected')
    )
      throw new Error('Acceptance lost selection');
    started = performance.now();
    b.button('Undo').click();
    await b.wait(
      async () =>
        (await b.state()).revision === before.revision + 2 && b.ready(),
    );
    await b.frame();
    times.undoMs = performance.now() - started;
    b.button('Redo').click();
    await b.wait(
      async () =>
        (await b.state()).revision === before.revision + 3 && b.ready(),
    );
    b.button('Undo').click();
    await b.wait(
      async () =>
        (await b.state()).revision === before.revision + 4 && b.ready(),
    );
    return { times, rows };
  });
  assert.equal(result.rows, 100);
  assert.deepEqual((await status()).cues, baseline.cues);
  await browser.saveScreenshot(
    join(evidence, `${extension}-batch-selection.png`),
  );
  const asyncResult = await browser.execute(async () => {
    const b = window.__assBench;
    const doc = await b.state();
    const media = await b.invoke('media_action', {
      action: { kind: 'status' },
      session: 0,
    });
    const request = {
      session: media.session,
      generation: doc.generation,
      revision: doc.revision,
      request: {
        scope: { kind: 'all' },
        change: { kind: 'shift', earlier: false, amountMs: 100 },
      },
    };
    const start = () =>
      b.wait(async () => {
        try {
          return await b.invoke('batch_timing_start', request);
        } catch (reason) {
          if (reason?.kind === 'workerBusy') return false;
          throw reason;
        }
      });
    const view = (id) =>
      b.invoke('batch_timing_view', { id, offset: 0, limit: 200 });
    // Background cue fixes may claim the shared slot as soon as it is released.
    const replaced = 'Timing proposal was replaced or has a different kind';
    const released = async (id, phase) => {
      try {
        return (await view(id)).phase === phase ? phase : false;
      } catch (reason) {
        if (String(reason) === replaced) return 'replaced';
        throw reason;
      }
    };
    const id = await start();
    const editor = document.querySelector('[aria-label="Subtitle text"]');
    const original = editor.value;
    let began = performance.now();
    b.input('Subtitle text', `${original}!`);
    await b.frame();
    const typingMs = performance.now() - began;
    began = performance.now();
    await b.invoke('batch_timing_cancel', { id });
    const cancellation = await b.wait(() => released(id, 'cancelled'));
    const cancellationMs = performance.now() - began;
    window.__vsfEditorInput.discard();
    await b.frame();
    const next = await start();
    const ready = await b.wait(async () => {
      const v = await view(next);
      if (v.error) throw new Error(v.error);
      return v.phase === 'reviewing' && v;
    });
    b.input('Subtitle text', `${original}!`);
    await b.frame();
    began = performance.now();
    window.__vsfEditorInput.commit();
    const invalidation = await b.wait(async () => {
      const path = await released(next, 'stale');
      return b.ready() ? path : false;
    });
    const invalidationMs = performance.now() - began;
    if ((await b.state()).revision !== doc.revision + 1)
      throw new Error('Invalidating edit was not accepted');
    let staleAccept;
    try {
      await b.invoke('batch_timing_accept', { id: next });
    } catch (reason) {
      const message = String(reason);
      if (message !== replaced && !message.includes('no longer current'))
        throw reason;
      staleAccept = message === replaced ? 'replaced' : 'noLongerCurrent';
    }
    if (!staleAccept) throw new Error('Stale batch accepted');
    b.button('Undo').click();
    await b.wait(
      async () => (await b.state()).revision === doc.revision + 2 && b.ready(),
    );
    return {
      paths: { cancellation, invalidation, staleAccept },
      typingMs,
      cancellationMs,
      invalidationMs,
      pageRows: ready.rows.length,
    };
  });
  assert.equal(asyncResult.pageRows, 200);
  Object.assign(result.times, {
    typingMs: asyncResult.typingMs,
    cancellationMs: asyncResult.cancellationMs,
    invalidationMs: asyncResult.invalidationMs,
  });
  for (const [name, value] of Object.entries(result.times))
    assert.ok(
      value < 1000,
      `${extension} batch ${name}: ${value} ms exceeds 1000 ms`,
    );
  assert.deepEqual((await status()).cues, baseline.cues);
  return { ...result, paths: asyncResult.paths };
}
