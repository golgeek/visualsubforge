import { expect, test } from '@playwright/test';

test('a video color warning leaves timing available and clears without moving the footer', async ({
  page,
}) => {
  await page.goto('/tests/frontend/scene-quality/?activity');
  const footer = page.locator('footer');
  const message = footer.locator('.message');
  await expect(message).toHaveText('Ready');
  const bounds = await footer.boundingBox();
  const host = page.locator('#test');
  const warning =
    'Dolby Vision Profile 5 colors may be wrong. Choose Software in Playback diagnostics and reopen the video.';
  await host.evaluate((el) => (el.dataset.colorWarning = 'useSoftware'));
  await expect(message).toHaveText(warning, { useInnerText: true });
  expect(await footer.boundingBox()).toEqual(bounds);
  await page.locator('.cue-row').nth(1).dblclick();
  await expect(host).toHaveAttribute('data-seeks', '1');
  await page.getByLabel(/^Audio waveform:/).press('Control+k');
  await page.locator('dialog[open] [data-action="diagnostics"]').click();
  const diagnostics = page.getByLabel('Playback diagnostics');
  await expect(diagnostics).toContainText(warning);
  // Opening Commands can scroll the test page. Compare the same viewport.
  const beforeClear = await footer.boundingBox();
  await host.evaluate((el) => delete el.dataset.colorWarning);
  await expect(diagnostics).not.toContainText(warning);
  await expect(message).toHaveText('Ready');
  expect(await footer.boundingBox()).toEqual(beforeClear);
});

for (const delay of [35, 210, 1000]) {
  test(`workspace activity for a ${delay} ms seek`, async ({ page }) => {
    await page.goto('/tests/frontend/scene-quality/?activity');
    const slot = page.locator('footer .activity-slot');
    const host = page.locator('#test');
    await expect(host).toHaveAttribute('data-reads', /[1-9]/);
    await expect(slot).toHaveCSS('visibility', 'hidden');
    const rects = () =>
      slot.evaluate((el) =>
        [el, el.parentElement!].map((e) => e.getBoundingClientRect().toJSON()),
      );
    const message = page.locator('footer .message');
    await expect(message).toHaveRole('status');
    const before = await rects();
    await host.evaluate((el, delay) => {
      el.dataset.delay = String(delay);
      new MutationObserver(() => {
        const shown =
          getComputedStyle(el.querySelector('.activity-slot')!).visibility ===
          'visible';
        el.dataset[shown ? 'shown' : 'hidden'] = String(performance.now());
      }).observe(el.querySelector('.activity-slot')!, {
        attributes: true,
        attributeFilter: ['class'],
      });
    }, delay);
    await page.locator('.cue-row').nth(1).dblclick();
    await expect(host).toHaveAttribute('data-seeks', '1');
    if (delay > 150) {
      await expect(slot).toBeVisible();
      await expect(message).toHaveText('Working…');
      expect(await rects()).toEqual(before);
    }
    await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
    await expect(slot).toBeHidden();
    await expect(message).toHaveText('Ready');
    expect(await rects()).toEqual(before);
    const times = await host.evaluate((el) => [
      Number(el.dataset.shown),
      Number(el.dataset.hidden),
    ]);
    if (delay < 150) expect(times[0]).toBeNaN();
    else expect(times[1]! - times[0]!).toBeGreaterThanOrEqual(298);
    if (delay === 1000) {
      await host.evaluate((el) => {
        delete el.dataset.shown;
        el.dataset.readDelay = '250';
      });
      const reads = Number(await host.getAttribute('data-reads'));
      await page.waitForTimeout(5000);
      expect(Number(await host.getAttribute('data-reads'))).toBeGreaterThan(
        reads,
      );
      await expect(host).not.toHaveAttribute('data-shown', /.+/);
    }
  });
}

test('list selection has no transport side effects and running follow preserves disjoint scope', async ({
  page,
}) => {
  await page.goto('/tests/frontend/scene-quality/?activity');
  const host = page.locator('#test');
  const row = (id: number) => page.locator(`[data-cue-id="${id}"]`);
  const text = page.getByLabel('Subtitle text');
  const mod = await page.evaluate(() =>
    navigator.platform.startsWith('Mac') ? 'Meta' : 'Control',
  );
  async function position(seconds: number, playing: boolean) {
    await host.evaluate(
      (el, state) => {
        el.dataset.position = String(state.seconds);
        el.dataset.paused = String(!state.playing);
        el.dataset.sample = JSON.stringify(state);
      },
      { seconds, playing },
    );
    await expect(host).toHaveAttribute(
      'data-observed',
      JSON.stringify({ seconds, playing }),
    );
  }
  await position(9, false);
  await row(1).click();
  await row(3).click({ modifiers: [mod] });
  await expect(host).not.toHaveAttribute('data-seeks', /.+/);
  await expect(row(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(row(3)).toHaveAttribute('aria-pressed', 'true');
  await position(5, true);
  await expect(text).toHaveValue('Second');
  await expect(row(2)).toHaveAttribute('aria-pressed', 'false');
  await position(7, true);
  await expect(text).toBeDisabled();
  for (const id of [1, 3])
    await expect(row(id)).toHaveAttribute('aria-pressed', 'true');
  await position(2, true);
  await text.fill('Protected draft');
  await position(9, true);
  await expect(text).toBeFocused();
  await expect(text).toHaveValue('Protected draft');
  await expect(row(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(row(3)).toHaveAttribute('aria-pressed', 'true');
  await expect(host).not.toHaveAttribute('data-seeks', /.+/);
});

test('a keyboard waveform menu can split at the clicked millisecond while the video clock remains elsewhere', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&echo=9');
  const host = page.locator('#test');
  const wave = page.getByLabel(/^Audio waveform:/);
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const box = (await wave.boundingBox())!;
  await wave.click({ position: { x: Math.round(box.width / 10), y: 35 } });
  await expect(host).toHaveAttribute('data-seek-count', '1');
  const anchor = Math.round(
    1000 * Number(await host.getAttribute('data-last-seek')),
  );
  await expect(page.locator('[data-cue-id="1"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(
    page.getByRole('button', { name: 'Split at playhead', exact: true }),
  ).toBeDisabled();
  await wave.focus();
  await wave.dispatchEvent('contextmenu');
  await page.getByRole('menuitem', { name: 'Split at Cursor' }).click();
  await expect(host).toHaveAttribute(
    'data-split-request',
    JSON.stringify({
      action: { kind: 'split', cueId: 1, atMs: anchor },
      revision: 0,
    }),
  );
  await expect(host).toHaveAttribute('data-seek-count', '1');
});
test('settle and overlapping activity lifetimes with a fake clock', async ({
  page,
}) => {
  await page.goto('/tests/frontend/workspace-activity/settle.svelte.ts');
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'));
  const unit = await page.evaluateHandle(async () => {
    const path = '/tests/frontend/workspace-activity/settle.svelte.ts';
    const module: typeof import('./workspace-activity/settle.svelte') =
      await import(path);
    return module.observe();
  });
  await unit.evaluate((u) => u.pending(true));
  await page.clock.runFor(75);
  await unit.evaluate((u) => u.pending(false));
  await page.clock.runFor(150);
  expect(await unit.evaluate((u) => u.updating())).toBe(false);
  await unit.evaluate((u) => u.pending(true));
  await page.clock.runFor(150);
  expect(await unit.evaluate((u) => u.updating())).toBe(true);
  await unit.evaluate((u) => u.pending(false));
  expect(await unit.evaluate((u) => u.updating())).toBe(false);
  await unit.evaluate((u) => {
    u.pending(true);
    u.dispose();
  });
  await page.clock.runFor(160);
  expect(await unit.evaluate((u) => u.updating())).toBe(false);
  const ends = await unit.evaluateHandle((u) => [
    u.activity.begin(),
    u.activity.begin(),
  ]);
  await ends.evaluate((e) => {
    e[0]!();
    e[0]!();
  });
  await page.clock.runFor(150);
  expect(await unit.evaluate((u) => u.activity.visible)).toBe(true);
  await ends.evaluate((e) => e[1]!());
  await page.clock.runFor(299);
  expect(await unit.evaluate((u) => u.activity.visible)).toBe(true);
  // New work during the minimum keeps the slot visible beyond the deadline.
  const end = await unit.evaluateHandle((u) => u.activity.begin());
  await page.clock.runFor(1);
  expect(await unit.evaluate((u) => u.activity.visible)).toBe(true);
  await end.evaluate((finish) => finish());
  expect(await unit.evaluate((u) => u.activity.visible)).toBe(false);

  await unit.evaluate((u) => {
    u.activity.begin();
  });
  await page.clock.runFor(150);
  await unit.evaluate((u) => u.activity.dispose());
  await page.clock.runFor(300);
  expect(await unit.evaluate((u) => u.activity.visible)).toBe(false);
});

test('paged list following keeps keyboard focus on the original virtual row', async ({
  page,
}) => {
  await page.goto('/tests/frontend/scene-quality/?activity&navigation=0');
  const host = page.locator('#test');
  const first = page.locator('[data-cue-id="1"]');
  await first.focus();
  await host.evaluate((el) => {
    el.dataset.position = '240.5';
    el.dataset.paused = 'false';
    el.dataset.sample = 'jump';
  });
  await expect(host).toHaveAttribute('data-observed', 'jump');
  await expect(page.locator('[data-cue-id="121"]')).toBeInViewport();
  await expect(first).toBeFocused();
  await expect(page.getByLabel('Subtitle text')).toHaveValue('Cue 121');
});

test('activating an unselected row frames it while keeping the previous disjoint group', async ({
  page,
}) => {
  await page.goto('/tests/frontend/scene-quality/?activity');
  const row = (id: number) => page.locator(`[data-cue-id="${id}"]`);
  const mod = await page.evaluate(() =>
    navigator.platform.startsWith('Mac') ? 'Meta' : 'Control',
  );
  await row(1).click();
  await row(3).click({ modifiers: [mod] });
  await row(2).dblclick();
  await expect(
    page.getByLabel('Selection start, end and length'),
  ).toContainText('04,050');
  await expect(page.getByLabel('Subtitle text')).toHaveValue('Second');
  await expect(page.getByLabel('Subtitle text')).toBeFocused();
  await expect(row(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(row(3)).toHaveAttribute('aria-pressed', 'true');
  await expect(row(2)).toHaveAttribute('aria-pressed', 'false');
});

test('follow marks cue 3 for keyboard deletion and preserves batch 2 and 4', async ({
  page,
}) => {
  await page.goto(
    '/tests/frontend/scene-quality/?activity&navigation=0&singleKey',
  );
  const row = (id: number) => page.locator('[data-cue-id="' + id + '"]');
  const mod = await page.evaluate(() =>
    navigator.platform.startsWith('Mac') ? 'Meta' : 'Control',
  );
  await row(2).click();
  await row(4).click({ modifiers: [mod] });
  await page.locator('#test').evaluate((el) => {
    el.dataset.position = '4.5';
    el.dataset.paused = 'false';
    el.dataset.sample = 'follow-three';
  });
  await expect(row(3)).toHaveAccessibleDescription('Editing cue');
  await expect(row(3)).toHaveClass(/editing/);
  await expect(row(3)).toHaveAttribute('aria-pressed', 'false');
  await expect(row(3)).toHaveAttribute('aria-current', 'time');
  await row(4).focus();
  await page.keyboard.press('Backspace');
  await expect(row(3)).toHaveCount(0);
  for (const id of [2, 4])
    await expect(row(id)).toHaveAttribute('aria-pressed', 'true');
});
