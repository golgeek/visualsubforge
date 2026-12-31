import { expect, test } from '@playwright/test';
import { expectStableUnderPointer } from './stable-under-pointer';

// The short refresh can race a font reflow. Exercise independent page loads
// on both engines, with no retries masking an intermittent layout change.
for (const [trial, delay] of [1000, ...Array<number>(10).fill(70)].entries()) {
  test(
    'a deep finding keeps its place through selection and resolution at ' +
      delay +
      ' ms' +
      (trial > 1 ? ' (sample ' + trial + ')' : ''),
    async ({ page }) => {
      await page.setViewportSize({ width: 1350, height: 850 });
      await page.goto('/tests/frontend/quality-checking/?anchor=' + delay);
      const dock = page.getByRole('complementary', { name: 'Review panel' });
      const row = dock.getByRole('button', { name: /^Cue 35 ·/ });
      await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await expectStableUnderPointer(
        page,
        row,
        () => row.click(),
        async () => {
          await expect(row).toBeFocused();
          await expect(dock.locator('.findings')).toHaveAttribute(
            'aria-busy',
            'false',
          );
          if (delay === 1000)
            await expect(page.locator('.activity-slot')).toBeVisible();
          await expect(row.locator('..')).toHaveAttribute(
            'aria-current',
            'true',
          );
          await expect(page.locator('#test')).toHaveAttribute(
            'data-read-state',
            'done',
          );
        },
      );
      const top = (await row.boundingBox())!.y;
      // Sample the occupied slot across paints, including the hand-off to
      // the next finding. An end-point check alone misses a one-frame jump.
      const refresh = await dock.evaluateHandle((panel, top) => {
        let frame = 0;
        let drift = 0;
        const sample = () => {
          const slot =
            panel.querySelector('.finding[data-index="34"] .primary') ??
            panel.querySelector('.finding[data-index="35"] .primary');
          drift = slot
            ? Math.max(drift, Math.abs(slot.getBoundingClientRect().top - top))
            : Infinity;
          frame = requestAnimationFrame(sample);
        };
        sample();
        return () => {
          cancelAnimationFrame(frame);
          return drift;
        };
      }, top);
      await page
        .getByLabel('Subtitle text', { exact: true })
        .fill('Resolved finding');
      await expect(row).toBeVisible();
      expect(Math.abs((await row.boundingBox())!.y - top)).toBeLessThanOrEqual(
        1,
      );
      await page.getByLabel('Subtitle text', { exact: true }).press('Tab');
      if (delay === 1000) {
        await expect(dock.locator('.findings')).toHaveAttribute(
          'aria-busy',
          'true',
        );
        await expect(row).toBeEnabled();
      }
      await expect(row).toHaveCount(0);
      const next = dock.getByRole('button', { name: /^Cue 36 ·/ });
      await expect(next).toBeVisible();
      const drift = await refresh.evaluate((finish) => finish());
      await refresh.dispose();
      expect(drift).toBeLessThanOrEqual(1);
      expect(Math.abs((await next.boundingBox())!.y - top)).toBeLessThanOrEqual(
        1,
      );
    },
  );
}
