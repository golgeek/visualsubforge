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
