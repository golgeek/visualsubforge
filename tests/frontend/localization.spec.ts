import { expect, test } from '@playwright/test';

for (const language of ['en', 'fr', 'pseudo']) {
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`appearance language ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const french = language === 'fr';
      const options =
        language === 'pseudo' ? 'preview=en&pseudo' : 'preview=' + language;
      await page.goto('/tests/frontend/appearance/?' + options);
      await expect(page.locator('html')).toHaveAttribute(
        'lang',
        french ? 'fr' : 'en',
      );
      await expect(page.locator('html')).toHaveAttribute('dir', 'ltr');
      await page.getByRole('button', { name: 'Appearance' }).click();
      const select = page.locator('.language-choice select');
      await expect(select).toBeEnabled();
      await expect(select).toHaveValue(french ? 'fr' : 'en');
      if (language !== 'pseudo') {
        await expect(select).toHaveAccessibleName(
          french ? 'Langue de l’interface' : 'Interface language',
        );
      }
      await select.selectOption('');
      await expect(select).toHaveValue('');
      await select.scrollIntoViewIfNeeded();
      await page.screenshot({ path: info.outputPath('automatic.png') });
      await select.selectOption(french ? 'en' : 'fr');
      await expect(
        page.getByText(
          french
            ? /Redémarrez/
            : language === 'pseudo'
              ? /Reestaart/
              : /Restart VisualSubForge/,
        ),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Close', exact: true }),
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
      const restart = page
        .getByRole('status')
        .filter({ hasText: /Redémarrez|Reestaart|Restart VisualSubForge/ });
      await restart.scrollIntoViewIfNeeded();
      await expect(restart).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath('restart.png') });
    });
  }
}
