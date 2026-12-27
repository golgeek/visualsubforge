import { expect, test } from '@playwright/test';
import path from 'node:path';

for (const theme of ['dark', 'light'])
  for (const width of [460, 320]) {
    test(`review the episode at ${width}px in ${theme}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width: 1440, height: 1900 });
      const dock = page.getByRole('complementary', { name: 'Review panel' });
      async function open(query = '') {
        await page.goto('/tests/frontend/scene-quality/?episode' + query);
        await expect(
          dock.getByRole('button', { name: /Apply \d+ changes?/ }),
        ).toBeVisible();
        await page
          .locator('html')
          .evaluate(
            (element, theme) => element.setAttribute('data-theme', theme),
            theme,
          );
        await dock.evaluate(
          (element, width) =>
            Object.assign(element.style, {
              width: width + 'px',
              maxWidth: 'none',
              flex: 'none',
            }),
          width,
        );
      }
      async function capture(state: string) {
        const dir =
          process.env.VSF_TIMING_SCREENSHOTS ??
          (theme === 'dark' &&
          width === 460 &&
          ['before-untick', 'after-untick'].includes(state)
            ? process.env.VSF_TIMING_PRECISION_SCREENSHOTS
            : undefined);
        if (dir && info.project.name === 'chromium')
          await dock.screenshot({
            path: path.join(dir, `${state}-${theme}-${width}.png`),
          });
      }
      await open();
      const reason = dock
        .locator('.manual')
        .filter({
          hasText: 'Gap not fixed: this cue would become too fast.',
        })
        .first();
      await expect(reason.locator('small').first()).toContainText(/CPS .*RS /);
      await expect(reason.locator('.budget')).toContainText(
        'Shorten by 28 counted characters',
      );
      expect(
        await reason.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      ).toBe(true);
      const duration = dock.locator('.change').filter({
        has: page.getByRole('checkbox', {
          name: 'Include cue 3',
          exact: true,
        }),
      });
      expect(await duration.locator('.effect').textContent()).toBe(
        'duration 500 → 800 ms · CPS 6.0 → 3.8 · RS — → 10.0',
      );
      await dock
        .getByRole('checkbox', { name: 'Include cue 6', exact: true })
        .uncheck();
      await expect(
        dock.getByRole('button', { name: 'Apply 3 changes' }),
      ).toBeEnabled();
      await expect(
        dock.getByRole('checkbox', { name: 'Include cue 7', exact: true }),
      ).toBeChecked();
      await dock
        .getByRole('button', { name: 'Restore default selection' })
        .click();
      await expect(
        dock.getByRole('button', { name: 'Apply 4 changes' }),
      ).toBeEnabled();
      await capture('default');
      await dock.getByRole('button', { name: /Keep reading speed ·/ }).click();
      await dock.getByRole('radio', { name: 'Keep spacing' }).check();
      await dock.getByRole('spinbutton').fill('300');
      await dock.getByLabel('Shot change edges').selectOption('nearest');
      const linked = dock.locator('.change').filter({
        has: page.getByRole('checkbox', {
          name: 'Include cue 4→5',
          exact: true,
        }),
      });
      await expect(linked.locator('.effect')).toContainText(
        'overlap 200 ms → gap 80 ms',
      );
      await expect(linked.locator('.effect')).toContainText('cue 5 CPS');
      const trade = dock.locator('.change').filter({
        has: page.getByRole('checkbox', {
          name: 'Include cue 1',
          exact: true,
        }),
      });
      await expect(trade.locator('.warning')).toHaveCount(2);
      await expect(trade.locator('.warning').first()).toContainText(
        '(limit 20)',
      );
      await capture('spacing');
      await linked.locator('.detail').click();
      await expect(linked.locator('.times')).toContainText('00:00:06,000');
      await expect(linked.locator('.times span').nth(0)).toHaveText(
        /^Cue 4 · Start /,
      );
      await expect(linked.locator('.times span').nth(1)).toHaveText(
        /^Cue 5 · Start /,
      );
      await capture('expanded');
      const prerequisite = dock.getByRole('checkbox', {
        name: 'Include cue 3',
        exact: true,
      });
      await linked.locator('.detail').click();
      await capture('before-untick');
      await prerequisite.uncheck();
      await expect(
        dock.getByRole('button', { name: 'Apply 4 changes' }),
      ).toBeEnabled();
      await expect(linked.getByRole('checkbox')).toBeChecked();
      await expect(
        dock.getByRole('checkbox', { name: 'Include cue 6→7', exact: true }),
      ).toBeChecked();
      const manualThree = dock.locator('.manual').filter({
        has: page.getByText('3', { exact: true }),
      });
      await expect(manualThree).toContainText(
        'The change for this cue is unticked.',
      );
      await expect(manualThree.locator('.budget')).toHaveCount(0);
      await capture('after-untick');
      await prerequisite.check();
      await expect(
        dock.getByRole('button', { name: 'Apply 5 changes' }),
      ).toBeEnabled();
      await dock
        .getByRole('button', { name: 'Restore default selection' })
        .click();
      await expect(
        dock.getByRole('button', { name: 'Restore default selection' }),
      ).toBeDisabled();
      const partial = dock.getByRole('checkbox', {
        name: 'Include cue 8→9',
        exact: true,
      });
      await partial.check();
      await expect(
        dock.getByRole('button', { name: 'Apply 6 changes' }),
      ).toBeEnabled();
      await expect(
        dock.getByRole('checkbox', { name: 'Include cue 10', exact: true }),
      ).toBeChecked();
      await expect(dock.getByText('replaces the change to cue 10')).toHaveCount(
        0,
      );
      await capture('partial');
      await open('&incomplete');
      await expect(dock.locator('.scan-reason')).toContainText('provisional');
      await expect(dock.locator('footer .apply')).toBeDisabled();
      await expect(
        dock.getByText('Provisional', { exact: true }).first(),
      ).toBeVisible();
      await expect(dock.locator('.change input:checked')).toHaveCount(0);
      await capture('incomplete');
    });
  }

test('deep toggle keeps its page and scroll through the updating view', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 850 });
  await page.goto('/tests/frontend/scene-quality/?policy&scroll');
  const dock = page.getByRole('complementary', { name: 'Review panel' });
  await dock.evaluate((el) =>
    Object.assign(el.style, { width: '460px', maxWidth: 'none', flex: 'none' }),
  );
  await page
    .locator('html')
    .evaluate((el) => el.setAttribute('data-theme', 'dark'));
  await dock
    .getByRole('navigation', { name: 'Timing proposal pages' })
    .getByRole('button', { name: 'Next' })
    .click();
  const row = dock.getByRole('checkbox', {
    name: 'Include cue 125',
    exact: true,
  });
  // Deliver an explicit same-page read before WebKit sends the scroll
  // event that records the newly centered cue.
  const fixture = page.locator('#test');
  await fixture.evaluate((el) => {
    el.dataset.holdReply = 'changes-100';
    el.dispatchEvent(new Event('read-timing-page'));
  });
  await expect(fixture).toHaveAttribute('data-held-reply', 'changes-100');
  const rowTop = await row.evaluate((el) => {
    el.scrollIntoView({ block: 'center' });
    const top = el.getBoundingClientRect().top;
    document
      .querySelector('#test')!
      .dispatchEvent(new Event('release-timing-reply'));
    return top;
  });
  const scroll = dock.locator('.scroll');
  const top = await scroll.evaluate((el) => el.scrollTop);
  expect(top).toBeGreaterThan(100);
  // A completed read of the same page must not undo the user's scroll.
  expect(Math.abs((await row.boundingBox())!.y - rowTop)).toBeLessThanOrEqual(
    1,
  );
  await fixture.evaluate((el) => {
    el.dataset.holdReply = 'start';
  });
  await row.uncheck();
  const busy = dock.locator('.results[aria-busy="true"]');
  await expect(busy).toBeVisible();
  await expect(row).toBeDisabled();
  await expect(
    dock
      .getByRole('status', { name: '' })
      .filter({ hasText: 'Updating preview…' }),
  ).toBeVisible();
  await expect(row).toBeInViewport();
  const dir = process.env.VSF_TIMING_PRECISION_SCREENSHOTS;
  if (dir && info.project.name === 'chromium')
    await dock.screenshot({ path: path.join(dir, 'mid-list-updating.png') });
  await expect(fixture).toHaveAttribute('data-held-reply', 'start');
  await fixture.dispatchEvent('release-timing-reply');
  await expect(row).toBeEnabled();
  await expect(row).not.toBeChecked();
  await expect(row).toBeInViewport();
  // Controls above the page can change height. Preserve the row's on-screen position.
  expect(
    Math.abs(
      (await row.evaluate((el) => el.getBoundingClientRect().top)) - rowTop,
    ),
  ).toBeLessThanOrEqual(1);
  const rowOffset = () =>
    row.evaluate(
      (el) =>
        el.getBoundingClientRect().top -
        el.closest('.scroll')!.getBoundingClientRect().top,
    );
  const beforeLeaving = await rowOffset();
  await dock.getByRole('button', { name: 'Back to Issues' }).click();
  await expect(page.locator('.ghost, .timing-delta')).toHaveCount(0);
  await dock.getByRole('button', { name: 'Review timing fixes…' }).click();
  await expect(row).toBeEnabled();
  await expect(row).not.toBeChecked();
  await expect
    .poll(async () => Math.abs((await rowOffset()) - beforeLeaving))
    .toBeLessThanOrEqual(1);
  if (dir && info.project.name === 'chromium')
    await dock.screenshot({ path: path.join(dir, 'mid-list-restored.png') });
});

test('Apply uses the checked units across both pages and one Undo restores every cue', async ({
  page,
}) => {
  await page.goto('/tests/frontend/scene-quality/?policy&scroll&navigation=0');
  const dock = page.getByRole('complementary', { name: 'Review panel' });
  const apply = dock.locator('footer .apply');
  const fixture = page.locator('#test');
  await expect(apply).toHaveText('Apply 160 changes');
  await dock
    .getByRole('checkbox', { name: 'Include cue 34', exact: true })
    .uncheck();
  await expect(apply).toHaveText('Apply 159 changes');
  await dock
    .getByRole('navigation', { name: 'Timing proposal pages' })
    .getByRole('button', { name: 'Next' })
    .click();
  await dock
    .getByRole('checkbox', { name: 'Include cue 125', exact: true })
    .uncheck();
  await expect(apply).toHaveText('Apply 158 changes');
  await apply.click();
  const selected = Array.from({ length: 160 }, (_, i) => i + 1).filter(
    (id) => id !== 34 && id !== 125,
  );
  await expect(fixture).toHaveAttribute(
    'data-applied-cue-ids',
    JSON.stringify(selected),
  );
  await expect(fixture).toHaveAttribute('data-accepts', '1');
  await expect(
    dock.getByRole('region', { name: 'Subtitle issues and fixes' }),
  ).toBeVisible();
  await expect(page.locator('.ghost, .timing-delta')).toHaveCount(0);
  const undo = page.getByRole('button', { name: 'Undo', exact: true });
  await undo.click();
  await expect(fixture).toHaveAttribute('data-restored', 'true');
  await expect(undo).toBeDisabled();
});
