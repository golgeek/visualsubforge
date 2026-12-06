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
  await expect(preview).toContainText('3.400 s');
  await expect(preview).toContainText('700 ms gap after');
  await expect(preview).toContainText('RS 3.2');
  await expect(preview).toContainText('Updating…');
  await expect(preview.locator('.timing-readings')).toHaveClass(/updating/);
  expect((await preview.boundingBox())!.width).toBe(pendingWidth);
  await host.evaluate((element) => {
    delete element.dataset.holdMetric;
    element.dispatchEvent(new Event('release-timing-metric'));
  });
  await expect(preview).toContainText('600 ms gap after');
  await expect(preview).toContainText('RS 3.1');
  await expect(preview).not.toContainText('Updating…');
  await host.evaluate((element) => (element.dataset.holdMetric = 'true'));
  await page.mouse.move(x(4.5), y);
  await expect(host).toHaveAttribute('data-metric-requests', '4');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await host.dispatchEvent('release-timing-metric');
  await expect(preview).toHaveCount(0);
  await expect(host).not.toHaveAttribute('data-accepted-edits', /.+/);
  await expect(row).toContainText('00:00:04,000');
});

test('moving a start across another cue exposes the overlap after it', async ({
  page,
}) => {
  await page.setViewportSize({ width: 3000, height: 900 });
  await page.goto('/tests/frontend/cue-editor/?groupMenu&assAudition');
  await expect(page.locator('#test')).toHaveAttribute(
    'data-midpoint-enabled',
    'true',
  );
  const row = page.locator('[data-cue-id="3"]');
  await row.dblclick();
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const bounds = (await page.getByLabel(/^Audio waveform:/).boundingBox())!;
  const x = (time: number) => bounds.x + (time / 20) * bounds.width;
  const y = bounds.y + 12;
  await page.keyboard.down('Shift');
  await page.mouse.move(x(9.2), y);
  await page.mouse.down();
  await page.mouse.move(x(4.5), y);
  const preview = page.getByLabel('Timing preview', { exact: true });
  await expect(preview).toContainText('7000 ms overlap after');
  await expect(preview).not.toContainText('gap before');
  await page.keyboard.press('Escape');
  await page.mouse.up();
  await page.keyboard.up('Shift');
  await expect(preview).toHaveCount(0);
  await expect(row).toContainText('00:00:09,000');
});

for (const [width, layoutMode] of [
  [1280, 'normal'],
  [850, 'narrow'],
] as const) {
  test(`the readout fits both overlaps and pending status at ${width}px`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto(
      `/tests/frontend/cue-editor/?groupMenu&assAudition&metricLayout=${layoutMode}`,
    );
    const host = page.locator('#test');
    await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
    await page.evaluate(async () => {
      await document.fonts.ready;
    });
    const row = page.locator('[data-cue-id="2"]');
    await row.dblclick();
    await page.getByRole('button', { name: /^Cue start boundary/ }).focus();
    await page.keyboard.down('ArrowLeft');
    const preview = page.getByLabel('Timing preview', { exact: true });
    await expect(preview).toContainText('fast acceptable');
    await expect(preview).toContainText('2510 ms overlap before');
    await expect(preview).toContainText('3000 ms overlap after');

    await host.evaluate((element) => (element.dataset.holdMetric = 'true'));
    await page.keyboard.down('ArrowLeft');
    await expect(host).toHaveAttribute('data-metric-requests', '2');
    await expect(preview).toContainText('Updating…');
    const layout = await preview.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      const clipped: string[] = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const content = node.textContent?.trim();
        if (!content) continue;
        const range = document.createRange();
        range.selectNodeContents(node);
        if (
          [...range.getClientRects()].some(
            (rect) =>
              rect.left < bounds.left - 1 ||
              rect.right > bounds.right + 1 ||
              rect.top < bounds.top - 1 ||
              rect.bottom > bounds.bottom + 1,
          )
        )
          clipped.push(content);
      }
      return {
        width: element.clientWidth,
        contentWidth: element.scrollWidth,
        clipped,
      };
    });
    if (layoutMode === 'narrow') expect(layout.width).toBeLessThan(360);
    expect(layout.contentWidth, JSON.stringify(layout)).toBeLessThanOrEqual(
      layout.width,
    );
    expect(layout.clipped).toEqual([]);
    await expect(preview).toContainText(/overlap before.*overlap after/s);

    await page.keyboard.press('Escape');
    await page.keyboard.up('ArrowLeft');
    await host.dispatchEvent('release-timing-metric');
    await expect(preview).toHaveCount(0);
    await expect(row).toContainText('00:00:05,000');
  });
}
