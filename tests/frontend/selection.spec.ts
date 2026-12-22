import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const lang of layoutLocales) {
  const t = localeText(lang).getFixedT(null, 'styles');
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test('Style one word ' + lang + ' ' + width, async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/selection/?language=' +
          (lang === 'pseudo' ? 'en&pseudo' : lang),
      );
      const dialog = page.getByRole('dialog', { name: t('selectionTitle') });
      const area = dialog.getByLabel(t('selectionVisible'));
      const property = dialog.getByRole('combobox', {
        name: t('selectionProperty'),
      });
      await expect(area).toHaveValue('West Gate');
      await expect(property).toBeEnabled();
      await page.evaluate(() => document.fonts.ready);
      await dialog.screenshot({ path: info.outputPath('selection.png') });
      expect(
        await dialog
          .locator('.content')
          .evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await area.focus();
      await area.press('End');
      for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft');
      const selected = (el: HTMLTextAreaElement) =>
        el.value.slice(el.selectionStart, el.selectionEnd);
      await expect
        .poll(() => dialog.getByLabel(t('selectionSource')).evaluate(selected))
        .toBe('Gate');
      await area.press('Home');
      for (let i = 0; i < 4; i++) await area.press('Shift+ArrowRight');
      await expect
        .poll(() => dialog.getByLabel(t('selectionSource')).evaluate(selected))
        .toBe('West');
      await expectStableLayout(dialog, 'footer button', async () => {
        await property.selectOption('font');
        const family = dialog.getByRole('combobox', {
          name: t('family'),
          exact: true,
        });
        await family.fill('Noto Sans');
        await expect(dialog.getByText(t('available'))).toBeVisible();
      });
      await dialog.getByRole('button', { name: t('selectionApply') }).click();
      const editor = page.locator('#test>textarea');
      await expect(editor).toBeFocused();
      await expect(editor).toHaveValue(
        '{\\i1}{\\fnNoto Sans}West{\\fnInter} Gate',
      );
      expect(await editor.evaluate(selected)).toBe('West');
      await expect(page.locator('#test')).toHaveAttribute('data-edits', '1');
    });
  }
}
test('Cancel and late reply leave the document untouched', async ({ page }) => {
  const t = localeText('en').getFixedT(null, 'styles');
  await page.goto('/tests/frontend/selection/?language=en&stale');
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('combobox').selectOption('font');
  await dialog
    .getByRole('combobox', { name: t('family'), exact: true })
    .fill('Another');
  await dialog.getByRole('button', { name: t('selectionApply') }).click();
  await expect(dialog.getByRole('status')).toHaveText(t('selectionStale'));
  await page.keyboard.press('Escape');
  await expect(page.locator('#test>textarea')).toBeFocused();
  await expect(page.locator('#test')).not.toHaveAttribute('data-edits');
});
