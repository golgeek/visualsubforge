import { openTimingDetails } from './commands.mjs';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readFile, writeFile } from 'node:fs/promises';
import { acceptReview, setReviewScope } from './review.mjs';

export async function shiftReview({
  browser,
  menu,
  status,
  until,
  path,
  evidence,
  record,
}) {
  const times = [8, 12, 4, 6, 3, 1];
  const original = [
    '[Script Info]',
    'ScriptType: v4.00+',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...times.map(
      (second, index) =>
        `Dialogue: 0,0:00:${String(second).padStart(2, '0')}.00,0:00:${String(second + 1).padStart(2, '0')}.00,Default,,0,0,0,,${[1, 3].includes(index) ? 'Match' : 'Other'} ${index + 1}`,
    ),
    '',
  ].join('\n');
  await writeFile(path, original, { flag: 'wx' });
  await menu('openSubtitles');
  const baseline = await until('six unsorted ASS file rows', async () => {
    const snapshot = await status();
    return snapshot.cues.length === 6 && snapshot;
  });
  assert.deepEqual(
    baseline.cues.map((cue) => cue.startMs),
    times.map((s) => s * 1000),
  );
  const rowEvent = (id, type, ctrlKey = false) =>
    browser.execute(
      (id, type, ctrlKey) => {
        const row = document.querySelector(`[data-cue-id="${id}"]`);
        row.focus();
        row.dispatchEvent(
          new MouseEvent(type, { bubbles: true, cancelable: true, ctrlKey }),
        );
      },
      id,
      type,
      ctrlKey,
    );
  const panel = 'dialog[open][aria-labelledby="shift-title"]';
  async function closeShift() {
    const dialog = await browser.$(panel);
    const close = await dialog.$('button=Close');
    await close.click();
    await until('shift closed and workspace ready', () =>
      browser.execute(
        (selector) =>
          !document.querySelector(selector) &&
          document.querySelector('main').getAttribute('aria-busy') === 'false',
        panel,
      ),
    );
  }
  async function checkRows(scope, expected) {
    await until(
      `shift ${scope} scope showing cues ${expected.join(', ')}`,
      () =>
        browser.execute(
          (selector, scope, expected) => {
            const dialog = document.querySelector(selector);
            return (
              !!dialog &&
              dialog.querySelector('[aria-label="Review scope"]').value ===
                scope &&
              dialog.textContent.includes(
                expected.length +
                  (expected.length === 1 ? ' cue in scope' : ' cues in scope'),
              ) &&
              !dialog.querySelector('.apply')?.disabled &&
              JSON.stringify(
                [...dialog.querySelectorAll('.change strong')].map((el) =>
                  el.textContent.trim(),
                ),
              ) === JSON.stringify(expected.map((id) => 'Cue ' + id))
            );
          },
          panel,
          scope,
          expected,
        ),
    );
  }
  async function openContext(id) {
    await rowEvent(id, 'contextmenu');
    const action = await browser.$(
      '[role="menuitem"][aria-label^="Shift / Align Cues"]',
    );
    await until(
      'list shift action enabled',
      async () => (await action.isExisting()) && (await action.isEnabled()),
    );
    await action.click();
  }
  await until('ready cue rows', () =>
    browser.execute(
      () =>
        !!document.querySelector('[data-cue-id="2"][aria-disabled="false"]'),
    ),
  );
  await rowEvent(2, 'click');
  await until('single selected cue', () =>
    browser.execute(
      () =>
        document.querySelector(
          '[data-cue-id="2"][aria-pressed="true"][aria-disabled="false"]',
        ) !== null,
    ),
  );
  await rowEvent(4, 'click', true);
  await until('disjoint selection', () =>
    browser.execute(
      () =>
        document.querySelectorAll('.cue-row[aria-pressed="true"]').length === 2,
    ),
  );
  await openContext(2);
  await checkRows('selected', [2, 4]);
  const offset = await browser.$(
    panel + ' [aria-label="Shift offset in milliseconds"]',
  );
  await offset.setValue('-13');
  await until('ASS precision rejection', () =>
    browser.execute(
      () =>
        document
          .querySelector('dialog[open] [role="alert"]')
          ?.textContent.includes('10') &&
        document.querySelector('dialog[open] .apply').disabled,
    ),
  );
  assert.deepEqual(await status(), baseline);
  await offset.setValue('-120');
  await checkRows('selected', [2, 4]);
  await browser.saveScreenshot(join(evidence, 'shift-disjoint.png'));
  await acceptReview(browser, status, until);
  const shifted = await status();
  assert.deepEqual(
    shifted.cues,
    baseline.cues.map((c, i) =>
      [1, 3].includes(i)
        ? { ...c, startMs: c.startMs - 120, endMs: c.endMs - 120 }
        : c,
    ),
  );
  await (await browser.$('button=Undo')).click();
  await until(
    'one Undo restores all six cues',
    async () => (await status()).revision === shifted.revision + 1,
  );
  assert.deepEqual((await status()).cues, baseline.cues);
  await openContext(3);
  await checkRows('selected', [3]);
  await closeShift();

  const filter = await browser.$(
    '[aria-label="Filter cues by text or number"]',
  );
  await filter.setValue('Match');
  await until('filtered table', () =>
    browser.execute(() => document.querySelectorAll('.cue-row').length === 2),
  );
  await rowEvent(2, 'click');
  await until('filtered primary cue', () =>
    browser.execute(
      () =>
        document.querySelector(
          '[data-cue-id="2"][aria-pressed="true"][aria-disabled="false"]',
        ) !== null,
    ),
  );
  const dockReady = () =>
    browser.execute(
      () =>
        !!document.querySelector(
          '[aria-label="Review panel"] .results[aria-busy="false"]',
        ) &&
        document.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
  await menu('fixGaps');
  await openTimingDetails(browser);
  await until('Fix ready beside the filtered list', dockReady);
  await menu('shiftCues');
  await checkRows('following', [2, 3, 4, 5, 6]);
  await setReviewScope(browser, 'filtered');
  await checkRows('filtered', [2, 4]);
  await closeShift();
  await until('Fix ready again after closing Shift', dockReady);
  assert.deepEqual((await status()).cues, baseline.cues);
  const editedCue = baseline.cues[1];
  const editedText = editedCue.text + ' (edited)';
  const beforeDraft = await status();
  await browser.execute(async (text) => {
    const editor = document.querySelector('[aria-label="Subtitle text"]');
    editor.value = text;
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await window.__TAURI__.event.emit('workspace-action', 'shiftCues');
  }, editedText);
  const draftReview = await browser.$(panel);
  const draftButton = await draftReview.$('button=Apply cue draft');
  await until(
    'unapplied cue edit blocks Shift',
    async () =>
      (await draftButton.isExisting()) &&
      (await draftButton.isEnabled()) &&
      !(await (await browser.$(panel + ' .apply')).isEnabled()),
  );
  assert.equal((await status()).revision, beforeDraft.revision);
  await draftButton.click();
  await checkRows('following', [2, 3, 4, 5, 6]);
  const edited = await status();
  assert.equal(edited.revision, beforeDraft.revision + 1);
  assert.deepEqual(
    edited.cues,
    baseline.cues.map((cue) =>
      cue.id === editedCue.id ? { ...cue, text: editedText } : cue,
    ),
  );
  await acceptReview(browser, status, until);
  const shiftedIds = new Set(baseline.cues.slice(1).map((cue) => cue.id));
  assert.deepEqual(
    (await status()).cues,
    edited.cues.map((cue) =>
      shiftedIds.has(cue.id)
        ? { ...cue, startMs: cue.startMs + 100, endMs: cue.endMs + 100 }
        : cue,
    ),
  );
  async function undoTo(revision, cues) {
    await (await browser.$('button=Undo')).click();
    await until(
      'Undo revision ' + revision,
      async () => (await status()).revision === revision,
    );
    assert.deepEqual((await status()).cues, cues);
  }
  await undoTo(edited.revision + 2, edited.cues);
  await undoTo(edited.revision + 3, baseline.cues);
  assert.equal(await readFile(path, 'utf8'), original);
  await record({
    step: 'Disjoint list-context shift, ASS precision rejection, exact endpoints by ID and one Undo. Outside-row context, native menu event, filtered rows and unsorted file suffix. Fix resumes after closing Shift. Menu event with unapplied edit, Apply cue draft, shift exact IDs and Undo back to edited cues.',
    cues: baseline.cues.map((c) => c.id),
    shiftedIds: [2, 4],
    offsetMs: -120,
  });
}
