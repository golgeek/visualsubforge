import { expect, test } from '@playwright/test';

for (const run of ['idle', 'playing', 'pausedRun']) {
  test(`snapped edit cursor and raw frame preview stay independent during ${run}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 2600, height: 900 });
    await page.goto('/tests/frontend/cue-editor/?groupMenu&snapPreview&' + run);
    const fixture = page.locator('#test');
    await expect(fixture).toHaveAttribute('data-midpoint-enabled', 'true');
    await page.getByLabel('Snap', { exact: true }).check();
    const zoom = page.getByRole('button', { name: 'Zoom in waveform' });
    for (let i = 0; i < 4; i++) await zoom.click();
    // 1,250 CSS pixels across 1.25 s gives one millisecond per pixel.
    const canvas = page.getByLabel(/^Audio waveform:/);
    await canvas.evaluate((el) => {
      el.style.width = '1250px';
    });
    const overview = page.getByLabel('Timeline minimap');
    await expect(overview).toHaveAttribute('aria-valuenow', '1.375');
    await canvas.click({ position: { x: 724, y: 10 } });
    await fixture.dispatchEvent('fixture-show-diagnostics');
    const diagnostics = page.getByRole('complementary', {
      name: 'Playback diagnostics',
    });
    await expect(diagnostics).toContainText('Edit cursor 2.100 s');
    if (run === 'idle') {
      await expect(fixture).toHaveAttribute('data-last-seek', '2.099');
      await expect(diagnostics).toContainText('Paused frame PTS 2.000000 s');
    } else {
      expect(await fixture.getAttribute('data-last-seek')).toBeNull();
      await expect(page.locator('.transport output')).toHaveText(
        '00:00:02,000',
      );
      await expect(diagnostics).toContainText(
        run === 'playing' ? 'Transport running' : 'Transport paused',
      );
    }
  });
}
