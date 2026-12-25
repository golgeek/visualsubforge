import { expect, test } from '@playwright/test';
import { localeText } from './locale-cases';

for (const language of ['en', 'fr']) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'settings');
  test(`review invalid settings on demand in ${language}`, async ({ page }) => {
    await page.setViewportSize({ width: 840, height: 550 });
    await page.goto(
      '/tests/frontend/start-screen/?preview&problem=partial&language=' +
        language,
    );
    await page
      .getByRole('button', { name: t('reviewSettings'), exact: true })
      .click();
    const panel = page.locator('[data-recovery]');
    await expect(panel).toBeVisible();
    await expect(panel).toContainText('/appearance/theme');
    await expect(panel).toContainText(t('invalidBinding'));
    await expect(panel).toContainText(t('recoveryBackup'));
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(
      page.getByRole('button', { name: t('reviewSettings'), exact: true }),
    ).toHaveCount(0);
    await page.keyboard.press('Control+k');
    await page.getByRole('dialog').locator('input').first().fill('Settings');
    await page.locator('[data-action="settings"]').click();
    await page
      .getByRole('button', { name: t('recovery'), exact: true })
      .click();
    await expect(panel).toContainText('/shortcuts/nextFrame');
  });
  test(`choose each conflicting setting in ${language}`, async ({ page }) => {
    await page.goto(
      '/tests/frontend/start-screen/?preview&problem=conflict&language=' +
        language,
    );
    await page
      .getByRole('button', { name: t('reviewSettings'), exact: true })
      .click();
    const panel = page.locator('[data-recovery]');
    const apply = panel.getByRole('button', { name: t('mergeSettings') });
    await panel
      .getByText(t('compareSaved', { field: t('reviewName') }))
      .click();
    await expect(panel.locator('details[open]')).toContainText('Sam');
    await panel.getByLabel(t('theme')).selectOption('stable');
    await expect(apply).toBeDisabled();
    await panel.getByLabel(t('reviewName')).selectOption('beta');
    await apply.click();
    await expect(panel).toContainText(t('recoveryApplied'));
    await expect(page.locator('#test')).toHaveAttribute(
      'data-resolution',
      '["reviewName"]',
    );
  });
}
test('reset needs explicit approval and a stale decision preserves the original', async ({
  page,
}) => {
  await page.goto(
    '/tests/frontend/start-screen/?preview&problem=damaged&stale',
  );
  await page.getByRole('button', { name: 'Review settings' }).click();
  const panel = page.locator('[data-recovery]');
  const reset = panel.getByRole('button', { name: 'Back up and reset' });
  await expect(reset).toBeDisabled();
  await panel.getByRole('checkbox').check();
  await reset.click();
  await expect(panel.getByRole('alert')).toContainText(
    'files may have changed',
  );
  await expect(page.locator('#test')).not.toHaveAttribute('data-resolution');
});

for (const migration of ['beta', 'stable', 'independent', 'next']) {
  test(`layout autosave respects the ${migration} migration choice until restart`, async ({
    page,
  }) => {
    const t = localeText('en').getFixedT(null, 'settings');
    await page.goto(
      '/tests/frontend/arrange-panels/?language=en&migration=' + migration,
    );
    const host = page.locator('#test');
    await expect(host).toHaveAttribute('data-ready', 'true');
    await page
      .getByRole('button', { name: t('reviewSettings'), exact: true })
      .click();
    const panel = page.locator('[data-recovery]');
    if (migration === 'next') {
      await expect(panel).toContainText(
        t('nextBetaHelp', { version: '0.3.2' }),
      );
      await expect(page.getByRole('dialog')).toContainText(t('pendingBeta'));
    }
    await panel
      .getByRole('combobox')
      .selectOption(migration === 'stable' ? 'stable' : 'beta');
    await panel.getByRole('button', { name: t('mergeSettings') }).click();
    await expect(panel).toContainText(t('recoveryApplied'));
    if (migration !== 'stable')
      await expect(panel).toContainText(t('layoutPendingRestart'));
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await host.evaluate((el) =>
      el.dispatchEvent(new CustomEvent('command', { detail: 'layoutReview' })),
    );
    await expect(page.locator('.workspace')).toHaveAttribute(
      'data-preset',
      'review',
    );
    // Wait beyond the layout owner's 250 ms debounce even on the no-write path.
    await page.waitForTimeout(500);
    await expect(host).toHaveAttribute(
      'data-persisted',
      migration === 'stable' ? 'review' : 'translation',
    );
  });
}
