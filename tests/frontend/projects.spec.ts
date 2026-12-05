import { expect, test } from '@playwright/test';

test('quit with replaced marker media can leave the saved project untouched', async ({
  page,
}) => {
  await page.goto(
    '/tests/frontend/projects/?referenceTrial=quitChangedMarkerMedia',
  );
  const body = page.locator('body');
  const dialog = page.getByRole('dialog', { name: 'Video content changed' });
  await expect(dialog).toContainText('leave the project file');
  await dialog
    .getByRole('button', { name: 'Quit without updating the project' })
    .click();
  await expect(body).toHaveAttribute('data-exited', 'yes');
  await expect(body).not.toHaveAttribute('data-omitted-markers', 'true');
});
