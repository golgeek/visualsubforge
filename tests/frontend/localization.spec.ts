import { expectStableLayout } from './stable-layout';
import { allLocales, localeText } from './locale-cases';
import { expect, test } from '@playwright/test';

test('Automatic uses the OS list for startup and the restart hint even in an English webview', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'languages', { value: ['en'] });
  });
  await page.goto(
    '/tests/frontend/appearance/?preview=automatic&systemLanguage=fr-CA&systemLanguage=en-US',
  );
  const text = localeText(allLocales.includes('fr-CA') ? 'fr-CA' : 'fr');
  await expect(page.locator('html')).toHaveAttribute('lang', text.language);
  await page
    .getByRole('button', { name: text.t('settings:appearance') })
    .click();
  const picker = page.locator('.language-choice select');
  await expect(picker).toHaveValue('');
  const hint = page.getByText(text.t('appearance:restart'), { exact: true });
  await expect(hint).toBeHidden();
  // The desktop can still say fr while the plugin lookup changes region.
  await picker.selectOption('fr');
  await expect(hint).toBeVisible();
  await picker.selectOption('');
  await expect(hint).toBeHidden();
  await picker.selectOption('en');
  await expect(hint).toBeVisible();
  await picker.selectOption('');
  await expect(hint).toBeHidden();
  await page.goto('/tests/frontend/appearance/?preview=automatic');
  await expect(page.locator('html')).toHaveAttribute('lang', 'en');
});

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
      await page.evaluate(() => document.fonts.ready);
      const alternate = text.language === 'en' ? 'fr' : 'en';
      const stableChoice = async () => {
        await select.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await select.focus();
        const section = page.locator('section:has(.language-choice)');
        await expectStableLayout(section, 'select, input', async () => {
          for (const value of ['', alternate, text.language]) {
            await select.selectOption(value);
            await expect(select).toHaveValue(value);
            await expect(select).toBeFocused();
            await page.evaluate(() => new Promise(requestAnimationFrame));
          }
        });
      };
      await stableChoice();
      await select.selectOption('');
      await expect(select).toHaveValue('');
      await select.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('automatic.png') });
      await select.selectOption(alternate);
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

      await page.addStyleTag({
        content:
          'dialog,dialog :is(button,input,select,span,p,label){font-size:16px!important}',
      });
      await stableChoice();
      await select.selectOption(alternate);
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
