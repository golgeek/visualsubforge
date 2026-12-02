import { expect, test, type Page } from '@playwright/test';

async function owner(page: Page) {
  const path = '/tests/frontend/workspace-lifecycle/paused-seek.ts';
  await page.goto(path);
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'));
  return page.evaluateHandle(async (url) => {
    const fixture: typeof import('./paused-seek') = await import(url);
    return fixture.pausedSeek();
  }, path);
}

test('paused seek within the displayed frame settles, including with an unknown frame rate', async ({
  page,
}) => {
  const unit = await owner(page);
  for (const rate of [24, null]) {
    await unit.evaluate(async (u, nominalFrameRate) => {
      await u.poll({ nominalFrameRate });
      await u.seek(9.02);
    }, rate);
    expect(await unit.evaluate((u) => u.media.settledPosition)).toBe(9);
  }
});

test('repeated seek beyond the known duration settles on the last video frame', async ({
  page,
}) => {
  const u = await owner(page);
  await u.evaluate(async (u) => {
    await u.poll({ positionSeconds: 887.958 });
    await u.seek(890.032);
  });
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(887.958);
});

test('a far seek rejects an immediate stale echo until the new frame arrives', async ({
  page,
}) => {
  const u = await owner(page);
  await u.evaluate((u) => u.seek(1.02));
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(null);
  await u.evaluate((u) => u.poll({ positionSeconds: 1 }));
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(1);
});

test('paused seek fallback waits for continuous not-seeking replies including unchanged polls', async ({
  page,
}) => {
  const u = await owner(page);
  await u.evaluate((u) => u.seek(1.02));
  await page.clock.runFor(200);
  await u.evaluate((u) => u.poll({ positionSeconds: 1.02, seeking: true }));
  await page.clock.runFor(1000);
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(null);
  await u.evaluate((u) => u.poll({ positionSeconds: 9, seeking: false }));
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(null);
  await page.clock.runFor(200);
  await u.evaluate((u) => u.poll({}));
  await page.clock.runFor(201);
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(9);
});

test('a newer seek replaces the fallback and disposal cancels its timer', async ({
  page,
}) => {
  const u = await owner(page);
  await u.evaluate((u) => u.seek(1.02));
  await page.clock.runFor(300);
  await u.evaluate((u) => u.seek(3));
  await page.clock.runFor(101);
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(null);
  await page.clock.runFor(300);
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(9);
  await u.evaluate(async (u) => {
    await u.seek(4);
    u.media.dispose();
  });
  const atDisposal = await u.evaluate((u) => u.media.settledPosition);
  await page.clock.runFor(500);
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(atDisposal);
});

test('explicit Follow immediately follows the displayed frame while edit anchors wait for settlement', async ({
  page,
}) => {
  const u = await owner(page);
  await u.evaluate((u) => u.seek(2));
  await u.evaluate((u) => u.media.allowFollowingCurrentPosition());
  expect(await u.evaluate((u) => u.media.awaitingSeekPosition)).toBe(false);
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(null);
  await page.clock.runFor(401);
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(9);
});

test('a second far seek cannot settle on a stale displayed frame after a transient seeking position', async ({
  page,
}) => {
  const u = await owner(page);
  await u.evaluate(async (u) => {
    await u.seek(1.02);
    await u.poll({ positionSeconds: 1.02, seeking: true });
    await u.seek(60.012, { positionSeconds: 9, seeking: false });
  });
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(null);
  await u.evaluate((u) => u.poll({ positionSeconds: 60 }));
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(60);
});
