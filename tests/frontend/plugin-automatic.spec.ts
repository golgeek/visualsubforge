import { expect, test } from '@playwright/test';
import { localeText } from './locale-cases';

for (const language of ['en', 'fr'] as const) {
  test(`automatic checker grants are separate, saved and versioned in ${language}`, async ({
    page,
  }, info) => {
    const t = localeText(language).getFixedT(null, 'plugins');
    await page.setViewportSize({ width: 400, height: 330 });
    await page.goto('/tests/frontend/plugins/?vssFolder&language=' + language);
    const dialog = page.getByRole('dialog');
    const button = (name: string) =>
      dialog.getByRole('button', { name, exact: true });
    const check = (name: string) =>
      dialog.getByRole('checkbox', { name, exact: true });
    const host = page.locator('#test');
    const automatic = check(t('automatic'));
    const suggest = check(t('suggest'));
    const include = check(t('include'));
    await button(t('importFolder')).click();
    await button(t('trustImport')).click();
    await expect(automatic).not.toBeChecked();
    await automatic.check();
    await expect(include).toBeDisabled();
    await expect(host).toHaveAttribute('data-automatic', /"suggest":false/);
    await suggest.check();
    await expect(include).not.toBeChecked();
    await include.check();
    await expect(host).toHaveAttribute('data-automatic', /"include":true/);
    await expect(host).toHaveAttribute('data-starts', '0');
    await dialog
      .locator('.automatic')
      .screenshot({ path: info.outputPath('permissions.png') });
    expect(
      await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await button(t('reload')).click();
    await expect(include).toBeChecked();
    await dialog.locator('.checker').nth(1).locator('button').first().click();
    await expect(automatic).toHaveCount(0);
    await dialog.locator('.checker').first().locator('button').first().click();
    await expect(include).toBeChecked();
    await button(t('refresh')).click();
    await check(t('readLegacy', { files: 'legacy.js' })).check();
    await button(t('trustImport')).click();
    await expect(automatic).not.toBeChecked();
    await expect(host).toHaveAttribute('data-automatic', '[]');
    await expect(host).toHaveAttribute('data-starts', '0');
  });
}

test('a local manifest requires verification and explicit permission', async ({
  page,
}) => {
  const t = localeText('en').getFixedT(null, 'plugins');
  await page.goto('/tests/frontend/plugins/?vssFolder&manifest&language=en');
  const dialog = page.getByRole('dialog');
  const automatic = dialog.getByRole('checkbox', { name: t('automatic') });
  const button = (name: string) =>
    dialog.getByRole('button', { name, exact: true });
  const host = page.locator('#test');
  await expect(automatic).toBeDisabled();
  await button(t('run')).click();
  await expect(automatic).toBeEnabled();
  await expect(automatic).not.toBeChecked();
  await automatic.check();
  await expect(host).toHaveAttribute('data-automatic', /"suggest":false/);
  await button(t('reload')).click();
  await expect(automatic).toBeChecked();
  await automatic.uncheck();
  await expect(host).toHaveAttribute('data-automatic', '[]');
  await expect(host).toHaveAttribute('data-starts', '1');
});

test('unreadable automatic grants leave the existing checker manager usable', async ({
  page,
}) => {
  const t = localeText('en').getFixedT(null, 'plugins');
  await page.goto('/tests/frontend/plugins/?vssFolder&language=en');
  const dialog = page.getByRole('dialog');
  const button = (name: string) =>
    dialog.getByRole('button', { name, exact: true });
  await button(t('importFolder')).click();
  await button(t('trustImport')).click();
  const host = page.locator('#test');
  await host.evaluate((el) => {
    el.dataset.fault = 'automatic_choices';
  });
  await button(t('reload')).click();
  await expect(dialog.getByRole('alert')).toContainText(
    t('automaticLoadFailed'),
  );
  await expect(
    dialog.getByRole('checkbox', { name: t('automatic') }),
  ).toHaveCount(0);
  await expect(button(t('run'))).toBeEnabled();
  await host.evaluate((el) => {
    delete el.dataset.fault;
  });
  await button(t('reload')).click();
  await expect(dialog.getByRole('alert')).toHaveCount(0);
  await expect(
    dialog.getByRole('checkbox', { name: t('automatic') }),
  ).not.toBeChecked();
});
