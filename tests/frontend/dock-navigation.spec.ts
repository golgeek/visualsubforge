import { expect, test } from '@playwright/test';
import { expectStableUnderPointer } from './stable-under-pointer';

for (const delay of [70, 1000]) {
  test(`whole-file issue review frames cues without seeking (fixture delay ${delay} ms)`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 950 });
    await page.goto(
      '/tests/frontend/scene-quality/?policy&scroll&navigation=' + delay,
    );
    const dock = page.getByRole('complementary', { name: 'Review panel' });
    const apply = dock.locator('footer .apply');
    const tick = dock.getByRole('checkbox', {
      name: 'Include cue 34',
      exact: true,
    });
    await expect(apply).toHaveText('Apply 160 changes');
    await tick.uncheck();
    await expect(apply).toHaveText('Apply 159 changes');
    const cue = dock.getByRole('button', { name: 'Go to cue 33', exact: true });
    const detail = cue.locator('..').locator('.detail');
    await detail.click();
    await cue.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await expectStableUnderPointer(
      page,
      cue,
      () => cue.click(),
      async () => {
        await expect(page.locator('#test')).not.toHaveAttribute(
          'data-seeks',
          /.+/,
        );
        await expect(
          dock.getByRole('button', { name: /^Issues/ }),
        ).toHaveAttribute('aria-pressed', 'true');
        await expect(cue).toBeFocused();
        await expect(apply).toBeEnabled();
      },
    );
    await expect(page.getByLabel('Subtitle text')).toHaveValue('Cue 33');
    await expect(tick).not.toBeChecked();
    await expect(apply).toHaveText('Apply 159 changes');
    const offset = () =>
      cue.evaluate(
        (el) =>
          el.getBoundingClientRect().top -
          el.closest('.scroll')!.getBoundingClientRect().top,
      );
    const top = await offset();
    await dock.getByRole('button', { name: 'Back to Issues' }).click();
    await expect(page.getByLabel('Subtitle text')).toHaveValue('Cue 1');
    await dock.getByRole('button', { name: 'Review timing fixes…' }).click();
    await expect(apply).toHaveText('Apply 159 changes');
    await expect(tick).not.toBeChecked();
    await expect(detail).toHaveAttribute('aria-expanded', 'true');
    expect(Math.abs((await offset()) - top)).toBeLessThanOrEqual(1);
    await cue.click();
    await dock.getByLabel('Review scope').selectOption('current');
    await expect(apply).toHaveText('Apply 1 change');
    await expect(
      dock.getByRole('button', { name: 'Go to cue 33', exact: true }),
    ).toBeVisible();
    await page.locator('[data-cue-id="34"]').click();
    await expect(
      dock.getByRole('button', { name: 'Go to cue 34', exact: true }),
    ).toBeVisible();
    await expect(
      dock.getByRole('checkbox', { name: 'Include cue 34', exact: true }),
    ).toBeChecked();
  });
}

test('Statistics outlier follows its cue on the same tab', async ({ page }) => {
  await page.goto('/tests/frontend/scene-quality/?policy&navigation=1000');
  const dock = page.getByRole('complementary', { name: 'Review panel' });
  const tab = dock.getByRole('button', { name: 'Statistics', exact: true });
  await tab.click();
  const cue = dock.getByRole('button', { name: /^Cue 8 ·/ });
  await expectStableUnderPointer(
    page,
    cue,
    () => cue.click(),
    async () => {
      await expect(page.locator('#test')).toHaveAttribute('data-seek', 'done');
      await expect(cue).toBeFocused();
      await expect(tab).toHaveAttribute('aria-pressed', 'true');
    },
  );
  await expect(page.getByLabel('Subtitle text')).toHaveValue('Cue 8');
});

for (const tab of ['Issues', 'Timing', 'Statistics']) {
  test(`${tab} mouse navigation commits the focused draft and follows the clicked cue`, async ({
    page,
  }) => {
    await page.goto('/tests/frontend/scene-quality/?policy&navigation=180');
    const dock = page.getByRole('complementary', { name: 'Review panel' });
    const tabButton = dock
      .getByRole('button', {
        name: new RegExp('^' + (tab === 'Timing' ? 'Issues' : tab)),
      })
      .first();
    if (tab !== 'Timing') await tabButton.click();
    const target =
      tab === 'Timing'
        ? dock
            .locator('.manual')
            .getByRole('button', { name: 'Edit', exact: true })
        : dock.getByRole('button', {
            name: tab === 'Issues' ? /^Next cue/ : /^Cue 8 ·/,
          });
    await expect(target).toBeEnabled();
    const text = page.getByLabel('Subtitle text');
    await text.fill('Pending subtitle');
    await target.click();
    await expect(text).toHaveValue(tab === 'Timing' ? 'Cue 3' : 'Cue 8');
    await expect(page.locator('#test')).toHaveAttribute(
      'data-edit-attempts',
      '1',
    );
    await expect(page.locator('#test')).toHaveAttribute('data-edits', '1');
    if (tab === 'Statistics')
      await expect(page.locator('#test')).toHaveAttribute('data-seek', 'done');
    else
      await expect(page.locator('#test')).not.toHaveAttribute(
        'data-seeks',
        /.+/,
      );
    await expect(tabButton).toHaveAttribute('aria-pressed', 'true');
    await expect(target).toBeFocused();
  });
}

test('a rejected dock commit leaves the selected cue and its inline reason', async ({
  page,
}) => {
  await page.goto('/tests/frontend/scene-quality/?policy&navigation=180');
  const dock = page.getByRole('complementary', { name: 'Review panel' });
  await dock.getByRole('button', { name: /^Issues/ }).click();
  const host = page.locator('#test');
  await host.evaluate((el) => {
    el.dataset.rejectEdit = '1';
  });
  const text = page.getByLabel('Subtitle text');
  await text.fill('Keep this draft');
  await dock.getByRole('button', { name: /^Next cue/ }).click();
  await expect(text).toHaveValue('Keep this draft');
  await expect(text).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#cue-commit-error')).toContainText(
    'Rejected navigation draft',
  );
  await expect(page.locator('[data-cue-id="1"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(host).toHaveAttribute('data-edit-attempts', '1');
  await expect(host).not.toHaveAttribute('data-seeks', /.+/);
});

test('inspecting a cue outside a disjoint list selection preserves the exact group through Back', async ({
  page,
}) => {
  await page.goto('/tests/frontend/scene-quality/?policy&scroll&navigation=70');
  const dock = page.getByRole('complementary', { name: 'Review panel' });
  await expect(dock.locator('.apply')).toHaveText('Apply 160 changes');
  const row = (id: number) => page.locator(`[data-cue-id="${id}"]`);
  await row(2).click();
  await row(4).click({ modifiers: ['ControlOrMeta'] });
  const group = page.locator('.cue-row[aria-pressed="true"]');
  await expect(group).toHaveCount(2);
  await dock.getByRole('button', { name: 'Back to Issues' }).click();
  // Back reveals the entry cue while retaining the list batch.
  await expect(page.getByLabel('Subtitle text')).toHaveValue('Cue 1');
  await expect(row(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(row(4)).toHaveAttribute('aria-pressed', 'true');
  await dock.getByRole('button', { name: /^Next cue/ }).click();
  await expect(page.getByLabel('Subtitle text')).toHaveValue('Cue 8');
  await expect(group).toHaveCount(2);
  await dock.getByRole('button', { name: 'Review timing fixes…' }).click();
  await dock.getByLabel('Review scope').selectOption('selected');
  await expect(dock.locator('.apply')).toHaveText('Apply 2 changes');
  await expect(
    dock.getByRole('checkbox', { name: 'Include cue 2', exact: true }),
  ).toBeChecked();
  await expect(
    dock.getByRole('checkbox', { name: 'Include cue 4', exact: true }),
  ).toBeChecked();
  await dock.locator('.apply').click();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-applied-cue-ids',
    '[2,4]',
  );
  await expect(group).toHaveCount(2);
  await expect(row(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(row(4)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.locator('#test')).toHaveAttribute('data-restored', 'true');
  await expect(group).toHaveCount(2);
  await expect(row(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(row(4)).toHaveAttribute('aria-pressed', 'true');
});

test('Back keeps the draft, keyboard focus and review when its return navigation is rejected', async ({
  page,
}) => {
  await page.goto('/tests/frontend/scene-quality/?policy&scroll&navigation=70');
  const dock = page.getByRole('complementary', { name: 'Review panel' });
  await dock.getByRole('button', { name: 'Go to cue 8', exact: true }).click();
  const host = page.locator('#test');
  await host.evaluate((el) => {
    el.dataset.rejectEdit = '1';
  });
  const editor = page.getByLabel('Subtitle text');
  await editor.fill('Pending at cue 8');
  const back = dock.getByRole('button', { name: 'Back to Issues' });
  await back.click();
  await expect(editor).toHaveValue('Pending at cue 8');
  await expect(editor).toHaveAttribute('aria-invalid', 'true');
  await expect(editor).toBeFocused();
  await expect(back).toBeVisible();
  await expect(host).toHaveAttribute('data-edit-attempts', '1');
});

test('Back from the same cue preserves a focused draft', async ({ page }) => {
  await page.goto('/tests/frontend/scene-quality/?policy&scroll&navigation=70');
  const dock = page.getByRole('complementary', { name: 'Review panel' });
  const back = dock.getByRole('button', { name: 'Back to Issues' });
  await expect(back).toBeVisible();
  const editor = page.getByLabel('Subtitle text');
  await editor.fill('Still editing the entry cue');
  await back.click();
  await expect(
    dock.getByRole('region', { name: 'Subtitle issues and fixes' }),
  ).toBeVisible();
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue('Still editing the entry cue');
});

test('reopening the same cue review preserves its unchecked proposal', async ({
  page,
}) => {
  await page.goto(
    '/tests/frontend/scene-quality/?policy&scroll&navigation=70&issueBack',
  );
  const dock = page.getByRole('complementary', { name: 'Review panel' });
  const back = dock.getByRole('button', { name: 'Back to Issues' });
  await back.click();
  const finding = dock.locator('.finding .primary').first();
  await finding.click();
  const review = dock.getByRole('button', { name: 'Review cue timing…' });
  await review.click();
  const unit = dock.getByRole('checkbox', { name: /^Include cue / });
  await expect(unit).toHaveCount(1);
  await unit.uncheck();
  await expect(dock.locator('.apply')).toHaveText('Apply 0 changes');
  await back.click();
  await review.click();
  await expect(unit).not.toBeChecked();
  await expect(dock.locator('.apply')).toHaveText('Apply 0 changes');
});
