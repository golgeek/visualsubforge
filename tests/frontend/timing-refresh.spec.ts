import { test, expect, type Page } from '@playwright/test';
import { expectStableUnderPointer } from './stable-under-pointer';

async function open(page: Page) {
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto('/tests/frontend/scene-quality/?policy&scroll&navigation=0');
  const dock = page.getByRole('complementary', { name: 'Review panel' });
  await expect(
    dock.getByRole('button', { name: 'Apply 160 changes' }),
  ).toBeEnabled();
  await expect(page.locator('.ghost').first()).toBeVisible();
  return dock;
}

test('superseding a delayed timing view never announces an error', async ({
  page,
}) => {
  const dock = await open(page);
  await page.locator('#test').evaluate((el) => {
    el.dataset.delayNextView = '1';
    el.dispatchEvent(new Event('read-timing-page'));
    new MutationObserver(() => {
      const alert = el.querySelector('.timing-review [role=alert]');
      if (alert) el.dataset.seenError = alert.textContent!;
    }).observe(el, { subtree: true, childList: true, characterData: true });
  });
  await page.waitForFunction(
    () => document.querySelector('#test')?.hasAttribute('data-reading'),
    {},
    { polling: 'raf' },
  );
  await dock.getByRole('checkbox', { name: /Gaps and overlaps/ }).uncheck();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-timing-request',
    /"gaps":false/,
  );
  await expect(dock.locator('.apply')).toBeEnabled();
  expect(
    await page.locator('#test').getAttribute('data-seen-error'),
  ).toBeNull();
});

for (const control of ['Include cue 34', 'Gaps and overlaps', 'Keep spacing']) {
  test(
    control + ' keeps its position through a slow preview',
    async ({ page }) => {
      const dock = await open(page);
      if (control === 'Keep spacing')
        await dock
          .getByRole('button', { name: /Keep reading speed ·/ })
          .click();
      const target = dock.getByRole(
        control === 'Keep spacing' ? 'radio' : 'checkbox',
        { name: new RegExp('^' + control + '(?:$| )') },
      );
      await page.locator('#test').evaluate((el) => {
        el.dataset.startDelay = '650';
      });
      const projection = page.locator('.timing-delta').first();
      await expect(projection).toBeVisible();
      const scan = await page.evaluateHandle(() => {
        let present = true;
        let frame = 0;
        function sample() {
          present &&=
            !!document.querySelector('.ghost') &&
            !!document.querySelector('.timing-delta');
          frame = requestAnimationFrame(sample);
        }
        sample();
        return () => {
          cancelAnimationFrame(frame);
          return present;
        };
      });
      await expectStableUnderPointer(
        page,
        target,
        () => target.click(),
        async () => {
          await expect(dock.locator('.apply')).toBeDisabled();
          await expect(dock.locator('.results')).toHaveAttribute(
            'aria-busy',
            'true',
          );
          await expect(page.locator('.ghost.updating').first()).toBeVisible();
          await expect(
            page.locator('.timing-delta.updating').first(),
          ).toBeVisible();
          await expect(dock.locator('.apply')).toBeEnabled();
        },
      );
      expect(await scan.evaluate((f) => f())).toBe(true);
      if (control === 'Include cue 34')
        await expect(dock.locator('.apply')).toHaveText('Apply 159 changes');
    },
  );
}

for (const kind of ['workerBusy', 'policyChanged', 'rejected'] as const) {
  test('timing admission follows the Rust kind: ' + kind, async ({ page }) => {
    const dock = await open(page);
    const message =
      kind === 'rejected'
        ? 'Timing policy changed before preview; try again'
        : 'Different wording for a temporary refusal';
    const host = page.locator('#test');
    await host.evaluate(
      (el, error) => {
        el.dataset.nextStartError = JSON.stringify(error);
      },
      { kind, message },
    );
    await dock.getByRole('checkbox', { name: /Gaps and overlaps/ }).uncheck();
    await expect(host).not.toHaveAttribute('data-next-start-error', /./);
    if (kind === 'rejected') {
      await expect(dock.getByRole('alert')).toHaveText(message);
      await expect(dock.locator('.apply')).toBeDisabled();
    } else {
      await expect(dock.locator('.apply')).toBeEnabled();
      await expect(dock.getByRole('alert')).toHaveCount(0);
    }
  });
}

test('a failed preview stays visible until Retry succeeds', async ({
  page,
}) => {
  const dock = await open(page);
  const host = page.locator('#test');
  await host.evaluate((el) => {
    el.dataset.failStart = '1';
  });
  await dock.getByRole('checkbox', { name: /Gaps and overlaps/ }).uncheck();
  await expect(dock.getByRole('alert')).toHaveText(/Injected preview failure/);
  await expect(dock.locator('.apply')).toBeDisabled();
  await host.evaluate((el) => {
    delete el.dataset.failStart;
  });
  await dock.getByRole('button', { name: 'Retry preview' }).click();
  await expect(dock.locator('.apply')).toBeEnabled();
});

test('a fast replacement swaps directly with immediate Apply protection', async ({
  page,
}) => {
  const dock = await open(page);
  await page.locator('#test').evaluate((el) => {
    el.dataset.startDelay = '30';
    new MutationObserver((records) => {
      if (
        records.some((r) => r.oldValue === 'true') ||
        el.querySelector('.results[aria-busy=true]')
      )
        el.dataset.showedBusy = '1';
    }).observe(el.querySelector('.results')!, {
      attributes: true,
      attributeOldValue: true,
      attributeFilter: ['aria-busy'],
    });
  });
  const cue = dock.getByRole('checkbox', {
    name: 'Include cue 34',
    exact: true,
  });
  const disabled = await cue.evaluate(async (el) => {
    (el as HTMLInputElement).click();
    await Promise.resolve();
    return document.querySelector<HTMLButtonElement>('.apply')!.disabled;
  });
  expect(disabled).toBe(true);
  await expect(dock.locator('.apply')).toHaveText('Apply 159 changes');
  await expect(dock.locator('.apply')).toBeEnabled();
  expect(
    await page.locator('#test').getAttribute('data-showed-busy'),
  ).toBeNull();
});

test('Shift opens one preview immediately and debounces subsequent inputs', async ({
  page,
}) => {
  await page.goto('/tests/frontend/batch-timing/?first-open');
  const host = page.locator('#test');
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  const time = new Date('2025-01-01T12:00:00Z');
  await page.clock.install({ time });
  await page.clock.pauseAt(new Date(time.getTime() + 1000));
  await host.dispatchEvent('open-shift');
  await page.clock.runFor(100);
  await expect(host).toHaveAttribute('data-starts', '1', { timeout: 1000 });
  const initial = JSON.parse((await host.getAttribute('data-last-request'))!);
  expect(initial.change).toMatchObject({ kind: 'shift', amountMs: 100 });
  const apply = page.locator('.timing-review .apply');
  await expect(apply).toBeEnabled();
  const rows = await host.locator('.change').allTextContents();
  const offset = page.getByLabel('Shift offset in milliseconds');
  await offset.fill('150');
  await offset.fill('200');
  await expect(apply).toBeDisabled();
  await page.clock.runFor(249);
  expect(await host.getAttribute('data-starts')).toBe('1');
  // Discarding a previous proposal can require another drive turn.
  await page.clock.runFor(600);
  await expect(host).toHaveAttribute('data-starts', '2');
  expect(
    JSON.parse((await host.getAttribute('data-last-request'))!).change.amountMs,
  ).toBe(200);
  await offset.fill('100');
  await page.clock.runFor(650);
  await expect(apply).toBeEnabled();
  expect(JSON.parse((await host.getAttribute('data-last-request'))!)).toEqual(
    initial,
  );
  expect(await host.locator('.change').allTextContents()).toEqual(rows);
  expect(await host.getAttribute('data-starts')).toBe('3');
});

for (const [kind, fixture] of [
  ['Fix', 'scene-quality/?policy&scroll'],
  ['Shift', 'batch-timing/?idle'],
]) {
  test(
    kind + ' makes zero timing view reads while a ready review is idle',
    async ({ page }) => {
      await page.goto('/tests/frontend/' + fixture);
      await expect(page.locator('.timing-review .apply')).toBeEnabled();
      await expect(page.locator('.ghost').first()).toBeVisible();
      const reads = () =>
        page.locator('#test').getAttribute('data-timing-reads');
      const before = await reads();
      expect(Number(before)).toBeGreaterThan(0);
      await page.waitForTimeout(2100);
      expect(await reads()).toBe(before);
    },
  );
}

test('a Shift preview replacing Fix gates Apply before the single reread returns', async ({
  page,
}) => {
  const dock = await open(page);
  const fixture = page.locator('#test');
  const apply = dock.locator('.apply');
  const before = await apply.boundingBox();
  const reads = Number(await fixture.getAttribute('data-timing-reads'));
  await fixture.evaluate(async (el) => {
    el.dataset.holdReply = 'changes-0';
    el.dispatchEvent(new Event('replace-with-shift'));
  });
  await expect(fixture).toHaveAttribute('data-held-reply', 'changes-0');
  await expect(apply).toBeDisabled();
  expect(await apply.boundingBox()).toEqual(before);
  await fixture.dispatchEvent('release-timing-reply');
  await expect(dock.getByRole('alert')).toContainText('replaced');
  await expect(apply).toBeDisabled();
  expect(Number(await fixture.getAttribute('data-timing-reads'))).toBe(
    reads + 1,
  );
});

test('each document, media, scene and policy change gates Apply immediately and reads one new page', async ({
  page,
}) => {
  await page.goto('/tests/frontend/scene-quality/?refreshInputs');
  await expect(page.locator('#result')).toHaveText('PASS: refresh inputs');
});

test('a delayed release wake from the previous proposal leaves the newer Fix page alone', async ({
  page,
}) => {
  const dock = await open(page);
  const fixture = page.locator('#test');
  await fixture.evaluate((el) => {
    el.dataset.holdReply = 'owner-wake';
    el.dispatchEvent(new Event('replace-with-shift'));
  });
  await expect(fixture).toHaveAttribute('data-held-reply', 'owner-wake');
  await dock
    .getByRole('checkbox', { name: 'Include cue 34', exact: true })
    .uncheck();
  await expect(dock.locator('.apply')).toHaveText('Apply 159 changes');
  await expect(dock.locator('.apply')).toBeEnabled();
  await expect(page.locator('.ghost.updating')).toHaveCount(0);
  const reads = await fixture.getAttribute('data-timing-reads');
  await fixture.dispatchEvent('release-timing-reply');
  await expect(fixture).not.toHaveAttribute('data-held-reply', 'owner-wake');
  await expect(dock.locator('.apply')).toBeEnabled();
  expect(await fixture.getAttribute('data-timing-reads')).toBe(reads);
});

test('Shift keeps the exact checked subset across pages', async ({ page }) => {
  await page.goto('/tests/frontend/batch-timing/?paged');
  const host = page.locator('#test');
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await host.dispatchEvent('open-shift');
  const dialog = page.getByRole('dialog', { name: 'Shift / Align Cues' });
  await expect(dialog.getByLabel('Review scope')).toHaveValue('following');
  await dialog.getByLabel('Review scope').selectOption('all');
  await expect(dialog.getByText('104 cues in scope')).toBeVisible();
  await dialog
    .getByRole('checkbox', { name: 'Include cue 2', exact: true })
    .uncheck();
  await expect(
    dialog.getByRole('button', { name: 'Apply 103 changes' }),
  ).toBeEnabled();
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await dialog
    .getByRole('checkbox', { name: 'Include cue 104', exact: true })
    .uncheck();
  await dialog.getByRole('button', { name: 'Apply 102 changes' }).click();
  await expect(dialog).toHaveCount(0);
  expect(
    JSON.parse((await host.getAttribute('data-accepted-starts'))!),
  ).toEqual(
    Array.from(
      { length: 104 },
      (_, i) => 1000 + i * 2000 + (i === 1 || i === 103 ? 0 : 100),
    ),
  );
});

test('Shift palette and context entry use the invocation scope', async ({
  page,
}) => {
  await page.goto('/tests/frontend/batch-timing/?first-open');
  const row = (id: number) => page.locator(`[data-cue-id="${id}"]`);
  const dialog = page.getByRole('dialog', { name: 'Shift / Align Cues' });
  const host = page.locator('#test');
  const mod = (await page.evaluate(() => navigator.platform.includes('Mac')))
    ? 'Meta'
    : 'Control';
  await row(2).click();
  await row(2).press(mod + '+k');
  await page.locator('dialog[open] [data-action="shiftCues"]').click();
  await expect(dialog.getByLabel('Review scope')).toHaveValue('following');
  await expect(dialog.getByText('5 cues in scope')).toBeVisible();
  await expect(dialog.getByLabel('Shift offset in milliseconds')).toBeFocused();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(row(2)).toBeFocused();

  await row(4).click({ modifiers: [mod] });
  await expect(row(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(row(4)).toHaveAttribute('aria-pressed', 'true');
  await row(2).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Shift \/ Align Cues/ }).click();
  await expect(dialog.getByLabel('Review scope')).toHaveValue('selected');
  await expect(dialog.getByText('2 cues in scope')).toBeVisible();
  await dialog.getByLabel('Shift offset in milliseconds').fill('-120');
  await dialog.getByRole('button', { name: 'Apply 2 changes' }).click();
  await expect(dialog).toHaveCount(0);
  expect(
    JSON.parse((await host.getAttribute('data-accepted-starts'))!),
  ).toEqual([1000, 2880, 5000, 6880, 9000, 11000]);
  await expect(row(2)).toBeFocused();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await row(3).click({ button: 'right' });
  await page.getByRole('menuitem', { name: /^Shift \/ Align Cues/ }).click();
  await expect(dialog.getByLabel('Review scope')).toHaveValue('selected');
  await expect(dialog.getByText('1 cue in scope')).toBeVisible();
  await expect(
    dialog.getByRole('checkbox', { name: 'Include cue 3' }),
  ).toBeVisible();
});

test('replacing media invalidates the open Shift review until it is reopened', async ({
  page,
}) => {
  await page.goto('/tests/frontend/batch-timing/?first-open');
  const host = page.locator('#test');
  const dialog = page.getByRole('dialog', { name: 'Shift / Align Cues' });
  await host.dispatchEvent('open-shift');
  await dialog.getByLabel('Review scope').selectOption('all');
  const apply = dialog.getByRole('button', { name: /^Apply / });
  await expect(apply).toBeEnabled();
  const proposal = (await host.getAttribute('data-starts'))!;
  await expect(host).toHaveAttribute('data-start-session', '0');

  await host.dispatchEvent('replace-media');
  await expect(dialog.getByRole('alert')).toContainText('Close and reopen');
  await expect(apply).toBeDisabled();
  await expect(dialog.getByRole('checkbox')).toHaveCount(0);
  await expect(host).toHaveAttribute('data-cancelled', proposal);
  await expect(host).toHaveAttribute('data-starts', proposal);
  expect(await host.getAttribute('data-accepted-starts')).toBeNull();

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(dialog).toHaveCount(0);
  await host.dispatchEvent('open-shift');
  await expect(apply).toBeEnabled();
  await expect(host).toHaveAttribute('data-start-session', '1');
});
