import { expect, test, type Page } from '@playwright/test';

async function owner(page: Page) {
  const path = '/tests/frontend/workspace-lifecycle/gesture-seek.ts';
  await page.goto(path);
  return page.evaluateHandle(async (url) => {
    const fixture: typeof import('./gesture-seek') = await import(url);
    return fixture.gestureSeek();
  }, path);
}

for (const when of ['before', 'during'] as const) {
  test(
    'direct edge refuses stopped preview failure ' +
      when +
      ' the gesture and accepts a fresh rounded frame',
    async ({ page }) => {
      const unit = await owner(page);
      const blocked = await unit.evaluate(async (u, when) => {
        const point = u.media.placePoint(1.02, 'waveform');
        const pending = when === 'during' ? u.apply() : null;
        u.respond();
        await point;
        await u.media.poll();
        await (pending ?? u.apply());
        return { ...u.observed(), oldFrame: u.media.pausedCursorMs };
      }, when);
      expect(blocked).toEqual({
        cursors: [],
        previews: 1,
        oldFrame: 9000,
        error: expect.stringContaining('Waveform seek failed or changed'),
      });
      const retry = await unit.evaluate(async (u) => {
        await u.media.placePoint(1.02, 'waveform');
        await u.media.poll();
        await u.apply();
        return u.observed();
      });
      expect(retry).toEqual({ cursors: [1000], previews: 2, error: '' });
    },
  );
}

test('paused runs keep the playhead unless another seek supersedes the first click', async ({
  page,
}) => {
  const unit = await owner(page);
  const result = await unit.evaluate(async (u) => {
    await u.pause();
    await u.media.placePoint(1.02, 'waveform');
    await u.apply();
    await u.media.placePoint(1.02, 'waveform');
    await u.media.command({ kind: 'seek', seconds: 3 });
    await u.apply();
    return u.observed();
  });
  expect(result).toEqual({
    cursors: [9000],
    previews: 0,
    error: expect.stringContaining('Waveform seek failed or changed'),
  });
});

for (const target of [1.02, 9.02]) {
  test(
    'direct edge at ' + target + 's verifies the frame after seek fallback',
    async ({ page }) => {
      const unit = await owner(page);
      await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
      await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'));
      await unit.evaluate(async (u, target) => {
        const point = u.media.placePoint(target, 'waveform');
        u.respond(9);
        await point;
        await u.media.poll();
      }, target);
      await page.clock.runFor(401);
      expect(await unit.evaluate((u) => u.media.pausedCursorMs)).toBe(9000);
      const result = await unit.evaluate(async (u) => {
        await u.apply();
        return u.observed();
      });
      expect(result.cursors).toEqual(target === 9.02 ? [9000] : []);
    },
  );
}
