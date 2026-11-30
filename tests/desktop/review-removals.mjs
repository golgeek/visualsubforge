import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { time } from './timing-fixtures.mjs';

export async function prepareRemovals(original, revised, count) {
  const cue = (index, text) =>
    `${index + 1}\n${time(index * 1000)} --> ${time(index * 1000 + 500)}\n${text}\n\n`;
  const last = cue(count, 'The remaining line.');
  await writeFile(
    original,
    Array.from({ length: count }, (_, i) => cue(i, 'Opening ' + i)).join('') +
      last,
  );
  await writeFile(revised, last);
}

export async function reviewRemovals({
  browser,
  menu,
  until,
  ready,
  status,
  record,
  count,
}) {
  await menu('openSubtitles');
  await until(
    'survivor opened',
    async () => (await status()).cues.length === 1,
  );
  await ready();
  await browser.execute(() => {
    let last = performance.now();
    window.reviewFrameGap = 0;
    function frame(at) {
      window.reviewFrameGap = Math.max(window.reviewFrameGap, at - last);
      last = at;
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
  await menu('compareOriginal');
  async function inspect(index) {
    const result = await until('removal ' + index, () =>
      browser.execute((index) => {
        const pane = document.querySelector('.original[aria-label="Original"]');
        const panels = pane?.querySelectorAll('.compare');
        if (!panels?.[0]?.textContent.includes('Opening ' + index)) return null;
        return {
          panels: panels.length,
          elements: pane.querySelectorAll('*').length,
          checkboxes: document.querySelectorAll(
            'input[aria-label^="Checked removed cue"]',
          ).length,
          maxFrameGapMs: window.reviewFrameGap,
        };
      }, index),
    );
    await record({ count, originalIndex: index, ...result });
    assert.equal(result.panels, 1);
    assert.ok(result.elements < 100);
    assert.ok(result.checkboxes <= 3);
  }
  await inspect(0);
  await (await browser.$('[aria-label="Last removed cue"]')).click();
  await inspect(count - 1);
  await (await browser.$('[aria-label="First removed cue"]')).click();
  await inspect(0);
}
