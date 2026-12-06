import { expect, test } from '@playwright/test';

test('keyboard preview updates reading rates and adjacent spacing before one Undoable ASS edit', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&assAudition');
  const host = page.locator('#test');
  await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
  const row = page.locator('[data-cue-id="2"]');
  await row.dblclick();
  const start = page.getByRole('button', { name: /^Cue start boundary/ });
  await start.focus();
  await page.keyboard.down('ArrowLeft');
  const preview = page.getByLabel('Timing preview', { exact: true });
  await expect(preview).toContainText('3.010 s');
  await expect(preview).toContainText('RS 4.8');
  await expect(preview).toContainText('4.0 CPS');
  await expect(preview).toContainText('990 ms gap before');
  await expect(host).not.toHaveAttribute('data-accepted-edits', /.+/);
  await expect(row).toContainText('00:00:05,000');
  await page.keyboard.up('ArrowLeft');
  await expect(preview).toHaveCount(0);
  await expect(row).toContainText('00:00:04,990');
  await expect(host).toHaveAttribute('data-accepted-edits', '1');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(row).toContainText('00:00:05,000');
  await page
    .getByRole('checkbox', { name: 'Cue metrics', exact: true })
    .uncheck();
  await start.focus();
  await page.keyboard.down('ArrowLeft');
  await expect(page.locator('footer')).toContainText('00:00:04,990');
  await expect(preview).toHaveCount(0);
  await expect(host).toHaveAttribute('data-metric-requests', '1');
  await page.keyboard.press('Escape');
  await page.keyboard.up('ArrowLeft');
});

test('pointer preview measures the newest snapped edge only and Escape drops the result', async ({
  page,
}) => {
  await page.setViewportSize({ width: 3000, height: 900 });
  await page.goto('/tests/frontend/cue-editor/?groupMenu&assAudition');
  const host = page.locator('#test');
  await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
  const row = page.locator('[data-cue-id="1"]');
  await row.dblclick();
  await expect(page.locator('footer')).toContainText('Range 1.000–4.000 s');
  await host.evaluate((element) => (element.dataset.holdMetric = 'true'));
  const canvas = page.getByLabel(/^Audio waveform:/);
  const bounds = (await canvas.boundingBox())!;
  const x = (time: number) => bounds.x + (time / 12) * bounds.width;
  const y = bounds.y + 12;
  await page.keyboard.down('Shift');
  await page.mouse.move(x(3.8), y);
  await page.mouse.down();
  await page.mouse.move(x(4.01), y);
  const preview = page.getByLabel('Timing preview', { exact: true });
  await expect(preview).toContainText('3.010 s');
  await expect(host).toHaveAttribute('data-metric-requests', '1');
  const pendingWidth = (await preview.boundingBox())!.width;
  await page.mouse.move(x(4.2), y);
  await page.mouse.move(x(4.3), y);
  await expect(preview).toContainText('3.300 s');
  await expect(host).toHaveAttribute('data-metric-requests', '1');
  await host.evaluate((element) => {
    delete element.dataset.holdMetric;
    element.dispatchEvent(new Event('release-timing-metric'));
  });
  await expect(host).toHaveAttribute('data-metric-requests', '2');
  await expect(host).toHaveAttribute('data-last-metric', /"endMs":4300/);
  await expect(preview).toContainText('700 ms gap after');
  await expect(preview).toContainText('RS 3.2');
  expect((await preview.boundingBox())!.width).toBe(pendingWidth);
  await expect(row).toContainText('00:00:04,000');
  await host.evaluate((element) => (element.dataset.holdMetric = 'true'));
  await page.mouse.move(x(4.4), y);
  await expect(host).toHaveAttribute('data-metric-requests', '3');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await host.dispatchEvent('release-timing-metric');
  await expect(preview).toHaveCount(0);
  await expect(host).not.toHaveAttribute('data-accepted-edits', /.+/);
  await expect(row).toContainText('00:00:04,000');
});
