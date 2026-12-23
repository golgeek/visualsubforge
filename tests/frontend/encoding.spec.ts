import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const lang of layoutLocales)
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(
      'Compare readings and back up current edits ' + lang + ' ' + width,
      async ({ page }, info) => {
        const t = localeText(lang).getFixedT(null, 'editor');
        await page.setViewportSize({ width, height });
        await page.goto(
          '/tests/frontend/encoding/?language=' +
            (lang === 'pseudo' ? 'en&pseudo' : lang),
        );
        const dialog = page.getByRole('dialog', { name: t('encodingTitle') });
        await expect(dialog.getByText(/Pøíští vlak/)).toBeAttached();
        await expect(dialog.getByText(/Příští vlak/)).toBeAttached();
        await page.evaluate(() => document.fonts.ready);
        await expectStableLayout(dialog, 'header,footer button', async () => {
          await dialog.getByRole('radio', { name: 'WINDOWS-1250' }).check();
        });
        await expect(
          dialog.getByRole('button', { name: t('encodingCopy') }),
        ).toBeDisabled();
        await dialog.screenshot({ path: info.outputPath('readings.png') });
        expect(
          await dialog
            .locator('.scroll')
            .evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
        await dialog
          .getByRole('button', { name: t('encodingBackupAction') })
          .click();
        await expect(page.locator('#test')).toHaveAttribute(
          'data-closed',
          'yes',
        );
        expect(
          JSON.parse((await page.locator('#test').getAttribute('data-edit'))!),
        ).toEqual({
          kind: 'reopen',
          codec: 'windows-1250',
          backup: '/demo/backup.srt',
        });
      },
    );
  }
test('Cancel backup leaves the original reading in place', async ({ page }) => {
  await page.goto('/tests/frontend/encoding/?language=en&cancel');
  await page.getByRole('radio', { name: 'WINDOWS-1250' }).check();
  await page.getByRole('button', { name: 'Save copy and reopen' }).click();
  await page.getByRole('button', { name: 'Cancel' }).press('Escape');
  await expect(page.locator('#test')).toHaveAttribute('data-closed', 'yes');
  await expect(page.locator('#test')).not.toHaveAttribute('data-edit');
});
