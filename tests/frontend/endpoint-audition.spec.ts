import { expect, test } from '@playwright/test';
import { expectTransportToFit } from './stable-layout';

test('Shift-drag retargets an ASS end audition by 10 ms and one Undo restores the bound cue', async ({
  page,
}) => {
  await page.setViewportSize({ width: 3000, height: 900 });
  await page.goto('/tests/frontend/cue-editor/?groupMenu&assAudition');
  const fixture = page.locator('#test');
  await expect(fixture).toHaveAttribute('data-midpoint-enabled', 'true');
  const row = page.locator('[data-cue-id="1"]');
  await row.dblclick();
  await expect(page.locator('footer')).toContainText('Range 1.000–4.000 s');
  const dispatch = (detail: string) =>
    fixture.evaluate(
      (node, action) =>
        node.dispatchEvent(
          new CustomEvent('fixture-audition-action', { detail: action }),
        ),
      detail,
    );
  await dispatch('playSelectionEnd');
  await expect(fixture).toHaveAttribute(
    'data-audition',
    JSON.stringify({
      kind: 'startRun',
      start: 1,
      end: 4,
      looping: false,
      audition: 'end',
    }),
  );
  const canvas = page.getByLabel(/^Audio waveform:/);
  const bounds = (await canvas.boundingBox())!;
  // List activation fits 12 s. Start in the cue body and hold Shift to
  // move its nearer endpoint. The wide view resolves each 10 ms ASS tick.
  const x = (time: number) => bounds.x + (time / 12) * bounds.width;
  await page.keyboard.down('Shift');
  await page.mouse.move(x(3.8), bounds.y + 12);
  await page.mouse.down();
  await page.mouse.move(x(4.01), bounds.y + 12);
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(row).toContainText('00:00:04,010');
  await expect(fixture).toHaveAttribute('data-accepted-edits', '1');
  await expect(fixture).toHaveAttribute(
    'data-retarget',
    JSON.stringify({ kind: 'retargetRun', start: 1, end: 4.01 }),
  );
  await expect(page.locator('footer')).toContainText('Range 1.000–4.010 s');
  // Waveform edits preserve text focus. The explicit Undo control targets
  // document history while the native text accelerator belongs to the editor.
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(row).toContainText('00:00:04,000');
  await expect(fixture).toHaveAttribute('data-remaining-undo', '0');
  await expect(fixture).toHaveAttribute(
    'data-retarget',
    JSON.stringify({ kind: 'retargetRun', start: 1, end: 4 }),
  );
  await expect(page.locator('footer')).toContainText('Range 1.000–4.000 s');
});

for (const loop of [false, true]) {
  test(
    'activating outside a paused ' +
      (loop ? 'loop keeps its run' : 'one-shot previews the cue'),
    async ({ page }) => {
      await page.goto('/tests/frontend/cue-editor/?groupMenu&assAudition');
      const host = page.locator('#test');
      const dispatch = (detail: string) =>
        host.evaluate(
          (el, d) =>
            el.dispatchEvent(
              new CustomEvent('fixture-audition-action', { detail: d }),
            ),
          detail,
        );
      await page.locator('[data-cue-id="1"]').dblclick();
      await dispatch(loop ? 'playRange' : 'restartPlayback');
      await expect(host).toHaveAttribute('data-run', 'running');
      await dispatch('play');
      await expect(host).toHaveAttribute('data-run', 'paused');
      await page.locator('[data-cue-id="2"]').dblclick();
      await expect(host).toHaveAttribute('data-run', loop ? 'paused' : 'idle');
      await expect(host).toHaveAttribute('data-last-seek', loop ? '1' : '5');
      await expect(page.locator('.transport output')).toHaveText(
        '00:00:05,000',
      );
      await expect(
        page.getByLabel('Subtitle text', { exact: true }),
      ).toBeFocused();
      if (!loop) {
        await dispatch('diagnostics');
        await expect(
          page.getByRole('complementary', { name: 'Playback diagnostics' }),
        ).toContainText('Paused frame PTS 5.000000 s');
      }
    },
  );
}
test('late retarget after one-shot completion preserves cue preview and editor focus', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&assAudition');
  const host = page.locator('#test');
  await page.locator('[data-cue-id="1"]').dblclick();
  await host.evaluate((el) =>
    el.dispatchEvent(
      new CustomEvent('fixture-audition-action', { detail: 'restartPlayback' }),
    ),
  );
  await expect(host).toHaveAttribute('data-run', 'running');
  await host.evaluate((el) => (el.dataset.hold = 'retargetRun'));
  const canvas = page.getByLabel(/^Audio waveform:/),
    box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.06, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.48, box.y + 10);
  await page.mouse.up();
  await expect(host).toHaveAttribute('data-waiting-for', 'retargetRun');
  await host.evaluate((el) => {
    el.dataset.finishedRun = 'true';
    el.dataset.hold = 'previewPoint';
  });
  await expect(host).toHaveAttribute('data-observed-idle', 'true');
  await page.locator('[data-cue-id="2"]').dblclick();
  await expect(host).toHaveAttribute('data-waiting-for', 'previewPoint');
  // Move the active row above a one-row viewport while its preview is pending.
  const row = page.locator('[data-cue-id="2"]');
  const list = page.locator('.cue-list');
  await list.evaluate((el) => {
    const rowHeight = el
      .querySelector('.cue-row')!
      .getBoundingClientRect().height;
    // Override the layout minimum so only the final row fits in this fixture.
    el.style.minHeight = '0';
    el.style.maxHeight = rowHeight + 'px';
    el.scrollTop = el.scrollHeight;
  });
  await expect(row).not.toBeInViewport();
  await host.dispatchEvent('release-retargetRun');
  await host.dispatchEvent('release-previewPoint');
  await expect(row).toBeInViewport();
  await expect(page.getByLabel('Subtitle text', { exact: true })).toBeFocused();
  await expect(host).toHaveAttribute('data-retargets', '1');
});

for (const looping of [false, true]) {
  test(
    'point during ' +
      (looping
        ? 'range loop keeps bounds and button clears loop'
        : 'one-shot clears range and keeps playing'),
    async ({ page }) => {
      await page.goto('/tests/frontend/cue-editor/?groupMenu&assAudition');
      const host = page.locator('#test');
      await page.locator('[data-cue-id="1"]').dblclick();
      await host.evaluate(
        (el, detail) =>
          el.dispatchEvent(
            new CustomEvent('fixture-audition-action', { detail }),
          ),
        looping ? 'playRange' : 'restartPlayback',
      );
      await expect(host).toHaveAttribute('data-run', 'running');
      await page
        .getByLabel(/^Audio waveform:/)
        .click({ position: { x: 12, y: 9 } });
      if (looping) {
        await expect(page.locator('footer')).toContainText(
          'Range 1.000–4.000 s',
        );
        const toggle = page.getByRole('button', {
          name: 'Clear loop',
          exact: true,
        });
        await expect(toggle).toHaveAttribute('aria-pressed', 'true');
        await toggle.click();
        await expect(host).toHaveAttribute('data-cleared-loop', 'true');
        await expect(
          page.getByRole('button', { name: 'Loop range', exact: true }),
        ).toHaveAttribute('aria-pressed', 'false');
      } else
        await expect(page.locator('footer')).not.toContainText('Range 1.000');
      await expect(host).not.toHaveAttribute('data-retargets', /.+/);
      await expect(host).toHaveAttribute('data-run', 'running');
    },
  );
}

test('narrow transport keeps the resume clock, edit cursor and restart target separate', async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 900 });
  await page.goto('/tests/frontend/cue-editor/?groupMenu&assAudition&tracks');
  const host = page.locator('#test');
  const strip = page.locator('.transport');
  const button = (name: string) =>
    strip.getByRole('button', { name, exact: true });
  await expect(button('Play')).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  const positions = () =>
    strip.evaluate((bar) => {
      const bounds = bar.getBoundingClientRect();
      return [...bar.querySelectorAll('button, output, input, select')].map(
        (el) => {
          const box = el.getBoundingClientRect();
          if (
            box.left < bounds.left ||
            box.right > bounds.right ||
            box.bottom > bounds.bottom
          )
            throw new Error('Transport control outside strip');
          if (el.matches('.controls button') && el.scrollWidth > el.clientWidth)
            throw new Error('Clipped label: ' + el.textContent);
          return [box.left, box.top - bounds.top, box.width, box.height];
        },
      );
    });
  await expect(strip.getByLabel('Audio track')).toHaveValue('1');
  await expectTransportToFit(page);
  const initial = await positions();
  await expect(button('First 500 ms')).toBeDisabled();
  await expect(button('Last 500 ms')).toHaveAccessibleDescription(
    'Select a time range',
  );
  await button('First 500 ms').focus();
  await expect(page.getByRole('tooltip')).toContainText('Select a time range');
  await page.locator('[data-cue-id="1"]').dblclick();
  await button('Play cue').click();
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await expect(editor).toBeFocused();
  await host.evaluate((el) => (el.dataset.hold = 'pause'));
  await editor.press('Alt+Space');
  await expect(host).toHaveAttribute('data-waiting-for', 'pause');
  expect(await positions()).toEqual(initial);
  await host.evaluate((el) => delete el.dataset.hold);
  await host.dispatchEvent('release-pause');
  await expect(button('Resume')).toBeEnabled();
  await expect(editor).toBeFocused();
  const canvas = page.getByLabel(/^Audio waveform:/);
  await canvas.click({ position: { x: 20, y: 10 }, modifiers: ['Alt'] });
  await expect(button('Play from cursor')).toBeEnabled();
  await expect(strip.locator('output')).toHaveText('00:00:01,000');
  const cursor = strip.locator('.clocks b');
  await expect(cursor).not.toHaveText('00:00:01,000');
  const point = await cursor.innerText();
  await button('Resume').focus();
  await page.keyboard.press('Enter');
  await expect(button('Pause')).toBeFocused();
  await expect(strip.locator('output')).toHaveText('00:00:01,000');
  await button('Play from cursor').click();
  await expect(strip.locator('output')).toHaveText(point);
  await button('Loop to end').click();
  await expect(button('Clear loop')).toHaveAttribute('aria-pressed', 'true');
  await expect(host).toHaveAttribute(
    'data-audition',
    /"end":null,"looping":true/,
  );
  expect(await positions()).toEqual(initial);
  await button('Clear loop').click();
  await expect(button('Loop to end')).toHaveAttribute('aria-pressed', 'false');
  await button('Stop').click();
  await expect(button('Play')).toBeEnabled();
  expect(await positions()).toEqual(initial);
});

test('free range auditions reuse endpoint and playhead replay commands', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&assAudition');
  const host = page.locator('#test');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await expect(button('Play')).toBeEnabled();
  const canvas = page.getByLabel(/^Audio waveform:/);
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.06, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.48, box.y + 10);
  await page.mouse.up();
  await expect(page.locator('footer')).toContainText('Free');
  await button('Play range').click();
  await expect(host).toHaveAttribute('data-audition', /"audition":"whole"/);
  const range = JSON.parse((await host.getAttribute('data-audition'))!);
  for (const [label, audition] of [
    ['First 500 ms', 'start'],
    ['Last 500 ms', 'end'],
  ] as const) {
    await button(label).click();
    await expect(host).toHaveAttribute(
      'data-audition',
      JSON.stringify({ ...range, audition }),
    );
  }
  await expect(page.locator('.transport output')).toHaveText('00:00:03,800');
  await button('Replay 2 s').click();
  await expect(host).toHaveAttribute(
    'data-audition',
    JSON.stringify({
      kind: 'startRun',
      start: 3.8 - 2,
      end: null,
      looping: false,
      audition: 'whole',
    }),
  );
});

test('replay explains a pending seek and becomes available when the playhead settles', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&assAudition&seeking');
  const replay = page.getByRole('button', { name: 'Replay 2 s' });
  await expect(replay).toBeDisabled();
  await expect(replay).toHaveAccessibleDescription(
    'Wait for the playhead to settle',
  );
  await page.locator('#test').evaluate((el) => (el.dataset.settled = '4'));
  await expect(replay).toBeEnabled();
});

test('resuming follow preserves the waveform and zoom controls at laptop width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 800 });
  await page.goto('/tests/frontend/cue-editor/?groupMenu&assAudition');
  const wave = page.getByRole('region', { name: 'Waveform' });
  const jump = wave.getByRole('button', { name: 'Jump to waveform playhead' });
  const canvas = wave.getByLabel(/^Audio waveform:/);
  const zoom = wave.getByRole('button', { name: 'Zoom in waveform' });
  const geometry = async () => [
    await canvas.boundingBox(),
    await zoom.boundingBox(),
  ];
  await page.locator('[data-cue-id="1"]').dblclick();
  await expect(jump).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const before = await geometry();
  await jump.click();
  await expect(jump).toBeHidden();
  expect(await geometry()).toEqual(before);
});
