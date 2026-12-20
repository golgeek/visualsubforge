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
      await expect(dock.getByRole('alert')).toHaveText('Preview failed.');
      await expect(dock.getByRole('alert')).toHaveAttribute('title', message);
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
  await expect(dock.getByRole('alert')).toHaveText('Preview failed.');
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
  const alert = dock.getByRole('alert');
  await expect(alert).toHaveText('Preview failed.');
  await expect(alert).toHaveAttribute('title', /replaced/);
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

test('Shift keyboard paging keeps focus and ignores repeated Enter', async ({
  page,
}) => {
  await page.goto('/tests/frontend/batch-timing/?paged');
  const host = page.locator('#test');
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await host.dispatchEvent('open-shift');
  const dialog = page.getByRole('dialog', { name: 'Shift / Align Cues' });
  const scope = dialog.getByLabel('Review scope');
  await scope.focus();
  await page.keyboard.press('Home');
  await page.keyboard.press('w');
  await expect(scope).toHaveValue('all');
  await expect(dialog.locator('.apply')).toHaveText('Apply 104 changes');
  const nav = dialog.getByRole('navigation', { name: 'Timing proposal pages' });
  const next = nav.getByRole('button', { name: 'Next' });
  const previous = nav.getByRole('button', { name: 'Previous' });
  await next.focus();
  await host.evaluate((el) => {
    el.dataset.holdPage = 'true';
  });
  for (const [from, to, label] of [
    [next, previous, '101–104 / 104'],
    [previous, next, '1–100 / 104'],
  ] as const) {
    await expect(from).toBeFocused();
    const reads = Number(await host.getAttribute('data-timing-reads'));
    await page.keyboard.press('Enter');
    // Sample the active element during the held IPC reply, before resolving it.
    expect(await page.evaluate(() => document.activeElement?.tagName)).toBe(
      'BUTTON',
    );
    await expect(from).toBeFocused();
    await expect(from).toHaveAttribute('aria-disabled', 'true');
    await expect(dialog.locator('.change')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(host).toHaveAttribute('data-timing-reads', String(reads + 1));
    await host.dispatchEvent('release-page');
    await expect(nav.getByText(label)).toBeVisible();
    await expect(to).toBeFocused();
    await expect(from).toBeDisabled();
  }
});

test('Shift keyboard paging retains the pressed button on middle pages', async ({
  page,
  browserName,
}) => {
  await page.goto('/tests/frontend/batch-timing/?paged&cues=250');
  const host = page.locator('#test');
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.getByLabel('Search actions or cues')).toBeFocused();
  await page.keyboard.type('Shift / Align Cues');
  await page.keyboard.press('Enter');
  const nav = page.getByRole('navigation', { name: 'Timing proposal pages' });
  await expect(nav.getByText('1–100 / 250')).toBeVisible();
  const next = nav.getByRole('button', { name: 'Next' });
  const previous = nav.getByRole('button', { name: 'Previous' });
  const tab =
    browserName === 'webkit' && process.platform === 'darwin'
      ? 'Alt+Tab'
      : 'Tab';
  // From the offset field, tab past the 100 selectable changes to Next.
  for (
    let i = 0;
    i < 105 && !(await next.evaluate((el) => el.matches(':focus')));
    i++
  )
    await page.keyboard.press(tab);
  await expect(next).toBeFocused();
  await host.evaluate((el) => {
    el.dataset.holdPage = 'true';
  });
  const activeTag = () => page.evaluate(() => document.activeElement?.tagName);
  for (const [pressed, focused, label] of [
    [next, next, '101–200 / 250'],
    [next, previous, '201–250 / 250'],
    [previous, previous, '101–200 / 250'],
    [previous, next, '1–100 / 250'],
  ] as const) {
    const reads = Number(await host.getAttribute('data-timing-reads'));
    await page.keyboard.press('Enter');
    expect(await activeTag()).toBe('BUTTON');
    await expect(pressed).toBeFocused();
    await expect(pressed).toHaveAttribute('aria-disabled', 'true');
    await expect(host).toHaveAttribute('data-timing-reads', String(reads + 1));
    await page.keyboard.press('Enter');
    expect(await activeTag()).toBe('BUTTON');
    await expect(pressed).toBeFocused();
    expect(await host.getAttribute('data-timing-reads')).toBe(
      String(reads + 1),
    );
    await host.dispatchEvent('release-page');
    expect(await activeTag()).toBe('BUTTON');
    await expect(nav.getByText(label)).toBeVisible();
    await expect(focused).toBeFocused();
    await expect(focused).toBeEnabled();
    if (pressed !== focused) await expect(pressed).toBeDisabled();
  }
});

test('Shift keeps the exact checked subset across pages', async ({
  page,
  browserName,
}) => {
  const tab =
    browserName === 'webkit' && process.platform === 'darwin'
      ? 'Alt+Tab'
      : 'Tab';
  await page.setViewportSize({ width: 1000, height: 440 });
  await page.goto('/tests/frontend/batch-timing/?paged');
  const host = page.locator('#test');
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await host.dispatchEvent('open-shift');
  const dialog = page.getByRole('dialog', { name: 'Shift / Align Cues' });
  await expect(dialog.getByLabel('Review scope')).toHaveValue('following');
  await dialog.getByLabel('Review scope').selectOption('all');
  await expect(dialog.getByText('104 cues in scope')).toBeVisible();
  const cue = (n: number) =>
    dialog.getByRole('checkbox', { name: 'Include cue ' + n, exact: true });
  const scrollTop = () =>
    dialog.locator('.review-content').evaluate((node) => node.scrollTop);
  const apply = dialog.locator('.apply');
  async function keyboardToggle(n: number, count: number) {
    await cue(n - 1).focus();
    await page.keyboard.press(tab);
    await expect(cue(n)).toBeFocused();
    const top = await scrollTop();
    expect(top).toBeGreaterThan(0);
    await page.keyboard.press('Space');
    await expect(apply).toBeDisabled();
    await expect(apply).toHaveText('Apply');
    await expect(dialog.locator('.changes')).toHaveAttribute(
      'aria-busy',
      'true',
    );
    await expect(cue(n)).not.toBeChecked();
    await expect(cue(n)).toBeFocused();
    expect(Math.abs((await scrollTop()) - top)).toBeLessThanOrEqual(2);
    await expect(apply).toHaveText('Apply ' + count + ' changes');
    await expect(apply).toBeEnabled();
    await expect(cue(n)).toBeFocused();
    expect(Math.abs((await scrollTop()) - top)).toBeLessThanOrEqual(2);
  }
  await keyboardToggle(80, 103);
  await dialog.getByRole('button', { name: 'Next', exact: true }).click();
  await keyboardToggle(104, 102);
  await cue(101).focus();
  await page.keyboard.press('Space');
  await page.keyboard.press(tab);
  await page.keyboard.press('Space');
  await expect(cue(102)).toBeFocused();
  await expect(
    dialog.getByRole('button', { name: 'Apply 100 changes' }),
  ).toBeEnabled();
  await apply.click();
  await expect(dialog).toHaveCount(0);
  expect(
    JSON.parse((await host.getAttribute('data-accepted-starts'))!),
  ).toEqual(
    Array.from(
      { length: 104 },
      (_, i) => 1000 + i * 2000 + ([79, 100, 101, 103].includes(i) ? 0 : 100),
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

for (const replacement of ['media', 'document'])
  test(
    'replacing ' +
      replacement +
      ' invalidates the open Shift review until it is reopened',
    async ({ page }) => {
      await page.goto('/tests/frontend/batch-timing/?first-open');
      const host = page.locator('#test');
      const dialog = page.getByRole('dialog', { name: 'Shift / Align Cues' });
      await host.dispatchEvent('open-shift');
      await dialog.getByLabel('Review scope').selectOption('all');
      const apply = dialog.locator('.apply');
      await expect(apply).toBeEnabled();
      const proposal = (await host.getAttribute('data-starts'))!;
      await expect(host).toHaveAttribute('data-start-session', '0');

      await host.dispatchEvent('replace-' + replacement);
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
      await expect(host).toHaveAttribute(
        'data-start-session',
        replacement === 'media' ? '1' : '0',
      );
    },
  );

test('Shift can replace a preparing Fix and Fix resumes on the accepted revision', async ({
  page,
}) => {
  await page.goto('/tests/frontend/batch-timing/?first-open');
  const host = page.locator('#test');
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await page.locator('[data-cue-id="1"]').click();
  await host.dispatchEvent('open-fix');
  await expect(host).toHaveAttribute('data-fix-phase', 'preparing');
  await expect(host).toHaveAttribute('data-fix-revision', '0');
  await host.dispatchEvent('open-shift');
  const dialog = page.getByRole('dialog', { name: 'Shift / Align Cues' });
  await expect(host).toHaveAttribute('data-shift-waiting', 'true');
  await expect(dialog.locator('.apply')).toBeDisabled();
  await expect(host).toHaveAttribute('data-cancelled-fix', '1001');
  await host.dispatchEvent('finish-fix');
  await expect(
    dialog.getByRole('button', { name: /^Apply [1-6] changes?$/ }),
  ).toBeEnabled();
  await dialog.locator('.apply').click();
  await expect(dialog).toHaveCount(0);
  const fix = page
    .getByRole('complementary', { name: 'Review panel' })
    .locator('.apply');
  await expect(host).toHaveAttribute('data-fix-revision', '1');
  await expect(host).toHaveAttribute('data-fix-phase', 'preparing');
  await expect(fix).toBeDisabled();
  await host.dispatchEvent('finish-fix');
  await expect(fix).toBeEnabled();
});

for (const notified of [false, true]) {
  test(`Apply revalidates the Quick subset ${notified ? 'after' : 'before'} the first Full status poll`, async ({
    page,
  }) => {
    await page.goto('/tests/frontend/scene-quality/?promotion');
    const dock = page.getByRole('region', { name: 'Live timing review' });
    const fixture = page.locator('#test');
    const rows = dock.locator('.change input');
    await expect(rows).toHaveCount(2);
    await expect(rows.first()).not.toBeChecked();
    await rows.first().check();
    const apply = dock.getByRole('button', {
      name: 'Apply 1 change',
      exact: true,
    });
    await expect(apply).toBeEnabled();
    const starts = await fixture.getAttribute('data-starts');
    await fixture.evaluate((el) => {
      el.dataset.promoted = '1';
      el.dataset.changed = '1';
    });
    if (notified) {
      await page.getByRole('button', { name: 'Deliver Full status' }).click();
      await expect(
        dock.getByRole('button', { name: 'Refresh scene review' }),
      ).toBeEnabled();
      await expect(rows.first()).toBeChecked();
      await expect(rows.last()).not.toBeChecked();
      await expect(rows.last()).toBeDisabled();
    }
    await expect(fixture).toHaveAttribute('data-starts', starts!);
    await apply.click();
    await expect(dock.getByRole('alert')).toContainText('Scene data changed');
    await expect(fixture).toHaveAttribute('data-selected', '1');
    await expect(apply).toBeDisabled();
    await expect(fixture).not.toHaveAttribute('data-accepts', '1');
    await dock
      .getByRole('button', {
        name: notified ? 'Refresh scene review' : 'Retry preview',
      })
      .click();
    await expect(
      dock.getByRole('button', { name: 'Apply 2 changes' }),
    ).toBeEnabled();
  });
}

test('an unchanged promotion commits the checked unit once across two Apply clicks', async ({
  page,
}) => {
  await page.goto('/tests/frontend/scene-quality/?promotion');
  const dock = page.getByRole('region', { name: 'Live timing review' });
  await dock.locator('.change input').first().check();
  const apply = dock.getByRole('button', {
    name: 'Apply 1 change',
    exact: true,
  });
  await expect(apply).toBeEnabled();
  const fixture = page.locator('#test');
  await fixture.evaluate((el) => {
    el.dataset.promoted = '1';
  });
  await page.getByRole('button', { name: 'Deliver Full status' }).click();
  await apply.evaluate((el) => {
    (el as HTMLButtonElement).click();
    (el as HTMLButtonElement).click();
  });
  await expect(fixture).toHaveAttribute('data-selected', '1');
  await expect(fixture).toHaveAttribute('data-requests', '1');
  await expect(fixture).toHaveAttribute('data-accepts', '1');
});

test('a checkbox action cannot invert against new defaults before the Full status poll', async ({
  page,
}) => {
  await page.goto('/tests/frontend/scene-quality/?promotion');
  const dock = page.getByRole('region', { name: 'Live timing review' });
  const first = dock.locator('.change input').first();
  await expect(first).toBeEnabled();
  await page.locator('#test').evaluate((el) => {
    el.dataset.promoted = '1';
  });
  // The stale checkbox is removed on this click. check() waits for it to remain checked.
  await first.click();
  await expect(
    dock
      .getByRole('status')
      .filter({ hasText: 'Scene data changed while updating your selection' }),
  ).toBeVisible();
  await expect(dock.locator('button.apply')).toBeDisabled();
  await page.getByRole('button', { name: 'Deliver Full status' }).click();
  await dock.getByRole('button', { name: 'Refresh scene review' }).click();
  await expect(
    dock.getByRole('button', { name: 'Apply 2 changes' }),
  ).toBeEnabled();
});

for (const failure of ['admission', 'view']) {
  for (const recovery of ['Refresh scene review', 'Retry preview']) {
    test(`before the Full status poll, ${recovery} clears clicks after ${failure} fails`, async ({
      page,
    }) => {
      await page.goto('/tests/frontend/scene-quality/?promotion');
      const dock = page.getByRole('region', { name: 'Live timing review' });
      const checkbox = dock.locator('.change input').first();
      await expect(checkbox).toBeEnabled();
      const fixture = page.locator('#test');
      await fixture.evaluate((el, mode) => {
        el.dataset.promoted = '1';
        el.dataset.rejectClicks = mode;
      }, failure);
      await checkbox.click();
      await expect(fixture).toHaveAttribute('data-click-coverage', 'quick');
      await expect(
        dock.getByText('Scene data changed while updating your selection.', {
          exact: false,
        }),
      ).toBeVisible();
      await expect(dock.locator('button.apply')).toBeDisabled();
      await dock.getByRole('button', { name: recovery }).click();
      await expect(fixture).toHaveAttribute('data-clicks', '[]');
      await expect(
        dock.getByRole('button', { name: 'Apply 2 changes' }),
      ).toBeEnabled();
    });
  }
}

test('a missing unit under the same capture can recover without a status poll', async ({
  page,
}) => {
  await page.goto('/tests/frontend/scene-quality/?promotion');
  const dock = page.getByRole('region', { name: 'Live timing review' });
  const fixture = page.locator('#test');
  await fixture.evaluate((el) => {
    el.dataset.rejectClicks = 'view';
  });
  await dock.locator('.change input').first().click();
  await expect(
    dock.getByRole('button', { name: 'Refresh scene review' }),
  ).toBeVisible();
  await dock.getByRole('button', { name: 'Retry preview' }).click();
  await expect(fixture).toHaveAttribute('data-clicks', '[]');
  await expect(dock.locator('.change input').first()).not.toBeChecked();
});

test('a publication during the final guard allows another Apply before the Full status poll', async ({
  page,
}) => {
  await page.goto('/tests/frontend/scene-quality/?promotion');
  const dock = page.getByRole('region', { name: 'Live timing review' });
  await dock.locator('.change input').first().check();
  const apply = dock.getByRole('button', {
    name: 'Apply 1 change',
    exact: true,
  });
  const fixture = page.locator('#test');
  await fixture.evaluate((el) => {
    el.dataset.finalRace = '1';
  });
  await apply.click();
  await expect(dock.getByText('Apply again to recheck.')).toBeVisible();
  await expect(apply).toBeEnabled();
  await apply.click();
  await expect(fixture).toHaveAttribute('data-requests', '2');
  await expect(fixture).toHaveAttribute('data-accepts', '1');
});

test('Retry preserves the Quick subset when Apply reports an unavailable proposal', async ({
  page,
}) => {
  await page.goto('/tests/frontend/scene-quality/?promotion');
  const dock = page.getByRole('region', { name: 'Live timing review' });
  await dock.locator('.change input').first().check();
  const fixture = page.locator('#test');
  await fixture.evaluate((el) => {
    el.dataset.retired = '1';
  });
  const apply = dock.getByRole('button', {
    name: 'Apply 1 change',
    exact: true,
  });
  await apply.click();
  await expect(dock.getByRole('alert')).toHaveText('Timings unconfirmed.');
  await expect(
    dock.getByRole('button', { name: 'Refresh scene review' }),
  ).toHaveCount(0);
  await dock.getByRole('button', { name: 'Retry preview' }).click();
  await expect(apply).toBeEnabled();
  await expect(fixture).toHaveAttribute('data-clicks', '[0]');
});
