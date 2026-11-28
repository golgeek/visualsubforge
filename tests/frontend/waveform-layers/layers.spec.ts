import { expect, test } from '@playwright/test';
import type {} from './fixture.svelte';

for (const dpr of [1, 2]) {
  test.describe('waveform layers at DPR ' + dpr, () => {
    test.use({ deviceScaleFactor: dpr });
    test('incremental pixels match a fresh mount and only decoration inputs repaint', async ({
      page,
    }) => {
      await page.goto('/tests/frontend/waveform-layers/');
      await page.evaluate(() => window.waveLayers.paint());
      for (const [name, repaint] of [
        ['buffers', true],
        ['range', false],
        ['guide', false],
        ['editing', true],
        ['edge', true],
        ['shrink', false],
        ['fixedWarning', true],
        ['moveFarEnd', false],
        ['commit', true],
        ['cues', true],
        ['timing', true],
        ['warningTiming', true],
        ['cuts', true],
        ['gaps', true],
        ['start', true],
        ['span', true],
        ['width', true],
        ['height', true],
        ['theme', true],
        ['font', true],
      ] as const) {
        const paints = await page.evaluate(
          (name) => window.waveLayers.step(name),
          name,
        );
        expect(paints, name).toBe(repaint ? 1 : 0);
        expect(
          await page.evaluate(() => window.waveLayers.differentPixels()),
          name,
        ).toBe(0);
      }
    });
  });
}
test('waveform invalidates decorations when the mounted DPR changes', async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== 'chromium',
    'Runtime device emulation uses Chromium CDP',
  );
  await page.goto('/tests/frontend/waveform-layers/');
  await page.evaluate(() => window.waveLayers.paint());
  const before = await page.evaluate(() => window.waveLayers.paints);
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', {
    width: 800,
    height: 600,
    deviceScaleFactor: 2,
    mobile: false,
  });
  await expect(page.locator('main canvas')).toHaveAttribute('width', '640');
  expect(await page.evaluate(() => window.waveLayers.paints)).toBeGreaterThan(
    before,
  );
  expect(await page.evaluate(() => window.waveLayers.differentPixels())).toBe(
    0,
  );
});
