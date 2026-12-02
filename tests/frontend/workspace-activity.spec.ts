import { expect, test } from '@playwright/test';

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
    await page.locator('.cue-row').nth(1).click();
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

test('a seek reply echoing the old playhead cannot undo a cue click', async ({
  page,
}) => {
  await page.goto('/tests/frontend/scene-quality/?activity');
  const host = page.locator('#test');
  const first = page.locator('[data-cue-id="1"]');
  const third = page.locator('[data-cue-id="3"]');
  async function poll(position: number, sample: string, paused = true) {
    await host.evaluate(
      (el, { position, sample, paused }) => {
        el.dataset.paused = String(paused);
        el.dataset.position = String(position);
        el.dataset.sample = sample;
      },
      { position, sample, paused },
    );
    await expect(host).toHaveAttribute('data-observed', sample);
  }
  async function clickFirst(attempt: number) {
    await first.click();
    await expect(host).toHaveAttribute('data-seeks', String(attempt));
    await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
    // Both the seek acknowledgement and this poll still report the old frame.
    await poll(9, 'echo-' + attempt);
    await expect(first).toHaveAttribute('aria-pressed', 'true');
  }
  await poll(9, 'before-click');
  await expect(third).toHaveAttribute('aria-pressed', 'true');
  await clickFirst(1);
  // The decoded frame can land just before the requested cue start.
  await poll(0.999, 'landed');
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await poll(1.5, 'inside');
  const split = page.getByRole('button', {
    name: 'Split at playhead',
    exact: true,
  });
  await expect(split).toBeEnabled();
  // Release the exact selected range at 2 s. The fixture keeps reporting
  // 1.5 s with seeking=false, which would also be a valid split in this cue.
  const scrubber = page.getByLabel('Video scrubber');
  const start = Number(await scrubber.getAttribute('aria-valuemin'));
  const end = Number(await scrubber.getAttribute('aria-valuemax'));
  const waveform = page.getByLabel(/^Audio waveform:/);
  const box = (await waveform.boundingBox())!;
  await waveform.click({
    position: { x: (box.width * (2 - start)) / (end - start), y: 35 },
  });
  await expect(
    page.getByLabel('Selection start, end and length'),
  ).toContainText('—');
  await poll(1.5, 'still-inside');
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(split).toBeDisabled();
  await poll(2, 'click-landed');
  await expect(split).toBeEnabled();
  await poll(9, 'later');
  await expect(third).toHaveAttribute('aria-pressed', 'true');
  await clickFirst(2);
  await poll(9, 'playing', false);
  await expect(third).toHaveAttribute('aria-pressed', 'true');
  await poll(9, 'paused');
  await clickFirst(3);
  const follow = page
    .locator('.cue-followbar')
    .getByRole('checkbox', { name: 'Follow playhead', exact: true });
  await follow.uncheck();
  await follow.check();
  await expect(third).toHaveAttribute('aria-pressed', 'true');
});

for (const seekEdge of [true, false]) {
  test(`splitting on the same paused frame settles with seeking transition ${seekEdge ? 'observed' : 'missed'}`, async ({
    page,
  }) => {
    await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
    await page.goto('/tests/frontend/cue-editor/?groupMenu&sameFrame');
    const host = page.locator('#test');
    const waveform = page.getByLabel(/^Audio waveform:/);
    const playheadSplit = page.getByRole('button', {
      name: 'Split at playhead',
      exact: true,
    });
    const scrubber = page.getByLabel('Video scrubber');
    async function openKeyboardMenu() {
      await waveform.focus();
      await waveform.dispatchEvent('keydown', { key: 'F10', shiftKey: true });
      await waveform.dispatchEvent('contextmenu', { clientX: 0, clientY: 0 });
      await page.clock.runFor(32);
      await expect(page.getByRole('menu')).toBeVisible();
    }
    await page.locator('[data-cue-id="1"]').click();
    await expect(host).toHaveAttribute('data-seek-count', '1');
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    // Park inside cue 1 using the range-preserving secondary click.
    const box = (await waveform.boundingBox())!;
    const x = Math.round(box.width / 10);
    await waveform.click({ button: 'right', position: { x, y: 35 } });
    await expect(page.getByRole('menu')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(playheadSplit).toBeEnabled();
    const resting = Number(await scrubber.getAttribute('aria-valuenow'));
    await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'));
    const current = (await waveform.boundingBox())!;
    // Seeking just before this frame can land back on it. Seeking just after
    // its start can also echo the same PTS with seeking=false throughout.
    const direction = seekEdge ? -1 : 1;
    await page.mouse.click(current.x + x + direction, current.y + 35);
    await expect(host).toHaveAttribute('data-seek-count', '3');
    const requested = Number(await host.getAttribute('data-last-range-seek'));
    const distance = (requested - resting) * direction;
    expect(distance).toBeGreaterThan(0);
    expect(distance).toBeLessThan(1 / 24);
    await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
    await expect(scrubber).toHaveAttribute('aria-valuenow', String(resting));
    await expect(playheadSplit).toBeDisabled();
    if (seekEdge) {
      // mpv can briefly report the requested time-pos while it decodes, then
      // return to the original PTS when the seek finishes on that same frame.
      await host.evaluate((el) => {
        el.dataset.rangeSeekSample = 'seeking';
      });
      await page.clock.runFor(100);
      await expect(host).toHaveAttribute(
        'data-observed-range-sample',
        'seeking',
      );
      await expect(scrubber).toHaveAttribute(
        'aria-valuenow',
        String(requested),
      );
      await expect(playheadSplit).toBeDisabled();
      await openKeyboardMenu();
      await expect(
        page.getByRole('menuitem', {
          name: 'Split at Cursor',
          disabled: false,
        }),
      ).toHaveCount(0);
      await page.keyboard.press('Escape');
      await host.evaluate((el) => {
        el.dataset.rangeSeekSample = 'idle';
      });
      await page.clock.runFor(100);
      await expect(host).toHaveAttribute('data-observed-range-sample', 'idle');
    } else {
      // An idle acknowledgement and identical early polls can all be echoes.
      await page.clock.runFor(200);
      await expect(host).toHaveAttribute('data-observed-range-sample', 'idle');
      await expect(playheadSplit).toBeDisabled();
      await page.clock.runFor(300);
    }
    await expect(playheadSplit).toBeEnabled();
    // Keyboard menus capture the cue under the settled playhead when opened.
    await openKeyboardMenu();
    await expect(
      page.getByRole('menuitem', { name: 'Split at Cursor' }),
    ).toBeEnabled();
    await expect(host).toHaveAttribute('data-seek-count', '3');
    await expect(scrubber).toHaveAttribute('aria-valuenow', String(resting));
  });
}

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
