import { allLocales, localeText } from './locale-cases';
import { expect, test } from '@playwright/test';

for (const language of allLocales) {
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`appearance language ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const text = localeText(language);
      const options =
        language === 'pseudo' ? 'preview=en&pseudo' : 'preview=' + language;
      await page.goto('/tests/frontend/appearance/?' + options);
      await expect(page.locator('html')).toHaveAttribute('lang', text.language);
      await expect(page.locator('html')).toHaveAttribute('dir', text.dir());
      await page
        .getByRole('button', { name: text.t('settings:appearance') })
        .click();
      const select = page.locator('.language-choice select');
      await expect(select).toBeEnabled();
      await expect(select).toHaveValue(text.language);
      await expect(select).toHaveAccessibleName(text.t('appearance:language'));
      await expect(select.locator('option:checked')).toHaveAttribute(
        'lang',
        text.language,
      );
      await expect(select.locator('option:checked')).toHaveText(/\S/);
      await select.selectOption('');
      await expect(select).toHaveValue('');
      await select.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('automatic.png') });
      await select.selectOption(text.language === 'en' ? 'fr' : 'en');
      const restart = page
        .getByRole('status')
        .filter({ hasText: text.t('appearance:restart') });
      await expect(restart).toBeVisible();
      await expect(
        page.getByRole('button', {
          name: text.t('settings:close'),
          exact: true,
        }),
      ).toBeEnabled();
      await select.scrollIntoViewIfNeeded();
      await expect(select).toBeInViewport({ ratio: 1 });
      const content = page.locator('.settings-content');
      expect(
        await content.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await page.screenshot({ path: info.outputPath('appearance.png') });
      // The language control and its help use 12px text at normal scale.
      await page.addStyleTag({
        content:
          '.settings-content label, .settings-content p {font-size: 15px !important}',
      });
      await select.scrollIntoViewIfNeeded();
      await expect(select).toBeInViewport({ ratio: 1 });
      expect(
        await content.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await page.screenshot({ path: info.outputPath('larger.png') });
      await restart.scrollIntoViewIfNeeded();
      await expect(restart).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath('restart.png') });
    });
  }
}
