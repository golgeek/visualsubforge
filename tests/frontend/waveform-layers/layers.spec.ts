import { expect, test } from '@playwright/test';
import type {} from './fixture.svelte';

for (const dpr of [1, 2]) {
  test.describe('waveform layers at DPR ' + dpr, () => {
    test.use({ deviceScaleFactor: dpr });
    test('dense fit-to-file edge capture rebuilds decorations once and preserves fresh pixels', async ({
      page,
    }, testInfo) => {
      await page.goto('/tests/frontend/waveform-layers/');
      await page.evaluate(() => window.waveLayers.paint());
      for (const [step, paints] of [
        ['dense', 1],
        ['editing', 1],
        ['range', 0],
        ['guide', 0],
      ] as const) {
        expect(
          await page.evaluate((step) => window.waveLayers.step(step), step),
          step,
        ).toBe(paints);
        expect(
          await page.evaluate(() => window.waveLayers.differentPixels()),
          step,
        ).toBe(0);
        if (step === 'editing' && dpr === 1) {
          const box = (await page.locator('main canvas').boundingBox())!;
          await testInfo.attach('dense-edge-crop.png', {
            body: await page.screenshot({
              clip: { x: box.x + 80, y: box.y + 36, width: 160, height: 64 },
            }),
            contentType: 'image/png',
          });
        }
      }
    });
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

test('dense overlapping labels paint in document order across bounded frames', async ({
  page,
}) => {
  await page.goto('/tests/frontend/waveform-layers/');
  await page.evaluate(() => window.waveLayers.paint());
  const result = await page.evaluate(() =>
    window.waveLayers.denseLabelFrames(),
  );
  expect(result.complete).toBe(true);
  expect(result.maximum).toBeLessThanOrEqual(128);
  expect(result.firstFrame).toEqual([1, 9998, 9999]);
  expect(result.previewRects).toBeGreaterThan(0);
  expect(result.previewRects).toBeLessThan(150);
  expect(result.overlapLabels).toBe(1);
});

test('new cues and viewport retire unfinished dense painting', async ({
  page,
}) => {
  await page.goto('/tests/frontend/waveform-layers/');
  await page.evaluate(() => window.waveLayers.paint());
  const result = await page.evaluate(() =>
    window.waveLayers.denseLabelFrames(true),
  );
  expect(result.complete).toBe(true);
  expect(await page.evaluate(() => window.waveLayers.differentPixels())).toBe(
    0,
  );
});

test('waveform instructions include assigned handlers and native gestures', async ({
  page,
}) => {
  await page.goto('/tests/frontend/waveform-layers/');
  const canvas = page.locator('main canvas');
  for (const [start, end] of [
    [false, false],
    [true, false],
    [true, true],
    [false, true],
    [false, false],
  ]) {
    await page.evaluate(
      ([start, end]) =>
        window.waveLayers.setHandlers(
          start ? 'VSS start' : undefined,
          end ? 'VSS end' : undefined,
        ),
      [start, end],
    );
    for (const attribute of ['title', 'aria-label']) {
      const hint = await canvas.getAttribute(attribute);
      expect(hint).toMatch(
        /click to place.*cue body to edit.*Drag to mark.*pan.*zoom.*amplitude/i,
      );
      expect(hint?.includes('VSS start')).toBe(start);
      expect(hint?.includes('VSS end')).toBe(end);
      expect(hint?.includes('fit reading speed')).toBe(!end);
    }
  }
});
