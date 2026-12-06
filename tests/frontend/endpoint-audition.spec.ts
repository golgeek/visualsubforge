import { expect, test } from '@playwright/test';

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
