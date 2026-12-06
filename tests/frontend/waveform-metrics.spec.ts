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
  const visual = preview.locator('.timing-display');
  await expect(visual).toContainText('3.010 s');
  await expect(visual).toContainText('RS 4.8');
  await expect(visual).toContainText('4.0 CPS');
  await expect(visual).toContainText('before +0.99 s');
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
  const visual = preview.locator('.timing-display');
  const announcement = preview.locator('.timing-announcement');
  await expect(visual).toHaveText('3.010 s');
  await expect(announcement).toContainText('Measuring…');
  await expect(host).toHaveAttribute('data-metric-requests', '1');
  await page.mouse.move(x(4.2), y);
  await page.mouse.move(x(4.3), y);
  await expect(visual).toHaveText('3.300 s');
  await expect(host).toHaveAttribute('data-metric-requests', '1');
  await host.evaluate((element) => {
    delete element.dataset.holdMetric;
    element.dispatchEvent(new Event('release-timing-metric'));
  });
  await expect(host).toHaveAttribute('data-metric-requests', '2');
  await expect(host).toHaveAttribute('data-last-metric', /"endMs":4300/);
  await expect(visual).toContainText('after +0.70 s');
  await expect(visual).toContainText('RS 3.2');
  await expect(row).toContainText('00:00:04,000');
  await host.evaluate((element) => (element.dataset.holdMetric = 'true'));
  await page.mouse.move(x(4.4), y);
  await expect(host).toHaveAttribute('data-metric-requests', '3');
  await expect(visual).toContainText('3.400 s');
  await expect(visual).toContainText('after +0.70 s');
  await expect(visual).toContainText('RS 3.2');
  await expect(visual).not.toContainText('Updating…');
  await expect(announcement).toContainText('Updating…');
  await expect(preview.locator('.timing-readings')).toHaveClass(/updating/);
  await host.evaluate((element) => {
    delete element.dataset.holdMetric;
    element.dispatchEvent(new Event('release-timing-metric'));
  });
  await expect(visual).toContainText('after +0.60 s');
  await expect(visual).toContainText('RS 3.1');
  await expect(announcement).not.toContainText('Updating…');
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
  const visual = preview.locator('.timing-display');
  await expect(visual).toContainText('after −7.00 s');
  await expect(visual).not.toContainText('before');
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
  test(`the held readout stays inside the waveform ruler at ${width}px`, async ({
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
    const visual = preview.locator('.timing-display');
    const announcement = preview.locator('.timing-announcement');
    await expect(visual.locator('.timing-rs')).toBeVisible();
    await expect(
      visual.getByText('before −2.51 s', { exact: true }),
    ).toBeVisible();
    await expect(
      visual.getByText('after −3.00 s', { exact: true }),
    ).toBeVisible();
    if (layoutMode === 'narrow') {
      await expect(visual.locator('.timing-rating')).toBeHidden();
      await expect(visual.locator('.timing-cps')).toBeHidden();
    } else {
      await expect(visual.locator('.timing-rating')).toBeVisible();
      await expect(visual.locator('.timing-cps')).toBeVisible();
    }

    await host.evaluate((element) => (element.dataset.holdMetric = 'true'));
    await page.keyboard.down('ArrowLeft');
    await expect(host).toHaveAttribute('data-metric-requests', '2');
    await expect(preview).toHaveAttribute('aria-live', 'off');
    await expect(preview).toHaveCSS('pointer-events', 'none');
    await expect(visual).toHaveAttribute('aria-hidden', 'true');
    await expect(visual).not.toContainText(/Measuring|Updating/);
    await expect(announcement).toContainText(
      /2510 ms overlap before.*3000 ms overlap after/s,
    );
    await expect(announcement).toContainText('Updating…');
    await expect(announcement).toContainText(/fast acceptable/i);
    await expect(announcement).toContainText('characters per second');
    await expect
      .poll(() => preview.ariaSnapshot())
      .toMatch(/2510 ms overlap before.*3000 ms overlap after.*Updating…/s);
    const waveform = (await page.getByLabel(/^Audio waveform:/).boundingBox())!;
    const layout = await preview.evaluate((element) => {
      const bounds = element.getBoundingClientRect();
      const display = element.querySelector('.timing-display')!;
      const walker = document.createTreeWalker(display, NodeFilter.SHOW_TEXT);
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
        top: bounds.top,
        bottom: bounds.bottom,
        height: bounds.height,
        width: element.clientWidth,
        contentWidth: element.scrollWidth,
        clipped,
      };
    });
    if (layoutMode === 'narrow') expect(waveform.width).toBeLessThan(360);
    expect(layout.top).toBeGreaterThanOrEqual(waveform.y);
    expect(layout.bottom).toBeLessThanOrEqual(waveform.y + 20);
    expect(layout.height).toBeLessThanOrEqual(20);
    expect(layout.contentWidth, JSON.stringify(layout)).toBeLessThanOrEqual(
      layout.width,
    );
    expect(layout.clipped).toEqual([]);
    await expect(visual).toContainText(/before −2\.51 s.*after −3\.00 s/s);

    await page.keyboard.press('Escape');
    await page.keyboard.up('ArrowLeft');
    await host.dispatchEvent('release-timing-metric');
    await expect(preview).toHaveCount(0);
    await expect(row).toContainText('00:00:05,000');
  });
}
