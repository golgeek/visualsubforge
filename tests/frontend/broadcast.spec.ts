import { expect, test } from '@playwright/test';
import { localeText } from './locale-cases';
test('Offline: author a personal quality profile; built-ins stay intact', async ({
  page,
}) => {
  const t = localeText('fr');
  await page.goto('/tests/frontend/appearance/?preview=fr');
  const box = page.getByRole('dialog');
  await box
    .getByRole('button', { name: t.t('settings:quality'), exact: true })
    .click();
  const select = box.getByRole('combobox', { name: t.t('settings:quality') });
  const name = box.getByLabel(t.t('profiles:customName'), { exact: true });
  await expect(select).toHaveValue('vsf-default');
  await page.context().setOffline(true);
  for (const id of [
    'studio-netflix-fr-sdh',
    'studio-prime',
    'studio-paramount-stl',
    'studio-generic',
  ]) {
    await select.selectOption(id, { timeout: 3000 });
    await expect(page.locator('#test')).toHaveAttribute('data-profile', id);
    await expect(name).toBeDisabled();
  }
  await box.getByRole('button', { name: t.t('profiles:customize') }).click();
  await expect(name).toBeEnabled();
  await name.fill('Mon client');
  await expect(select).toHaveValue(/^custom-/);
  await expect(select.locator('option[value="studio-generic"]')).toContainText(
    'Générique',
  );
});
test('Offline: STL delivery rules are separate from movie metadata', async ({
  page,
}) => {
  await page.goto('/tests/frontend/conversion/?language=fr&studio&master');
  const box = page.locator('dialog');
  await box.getByText('Profil de contrôle', { exact: true }).first().click();
  const select = box
    .locator('select')
    .filter({ has: page.locator('option[value="delivery"]') });
  await page.context().setOffline(true);
  await select.selectOption('tf1', { timeout: 3000 });
  const json = box.locator('textarea');
  await expect(json).toHaveValue(/"max_characters": 36/);
  await select.selectOption('generic');
  await box.getByLabel('Caractères par ligne', { exact: true }).fill('34');
  await box.getByLabel('Caractères par ligne', { exact: true }).blur();
  await expect(json).toHaveValue(/"max_characters": 34/);
  await box.getByText('Programme et livraison', { exact: true }).click();
  await expect(box.getByLabel('Titre original', { exact: true })).toHaveValue(
    'Mire',
  );
});
