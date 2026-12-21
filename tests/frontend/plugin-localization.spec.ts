import { expect, test } from '@playwright/test';
import { expectStableLayout } from './stable-layout';

for (const width of [400, 1100]) {
  test(
    'plugin display labels preserve shortcut, selection and saved width at ' +
      width,
    async ({ page }, info) => {
      await page.setViewportSize({ width, height: width === 400 ? 300 : 720 });
      const host = page.locator('#test');
      for (const [language, caption] of [
        ['en', 'Trim selected lines'],
        ['fr', 'Supprimer les espaces en fin de ligne'],
      ] as const) {
        await page.goto(
          '/tests/frontend/plugins/?vssFolder&hooks&palette&catalog&language=' +
            language,
        );
        const dialog = page.getByRole('dialog');
        const search = dialog.locator('input');
        await expect(search).toBeFocused();
        await expect(host).toHaveAttribute('data-shortcut', 'TrimLines');
        if (language === 'fr')
          await expect(host).toHaveAttribute(
            'data-duration',
            JSON.stringify(['Durée (ms)', true, 207]),
          );
        await page.addStyleTag({
          content: 'dialog :is(button,input,span){font-size:16px!important}',
        });
        await page.evaluate(() => document.fonts.ready);
        await search.fill('Selection tools');
        const result = dialog.locator('[id^=palette-plugin-]');
        await expect(result).toHaveCount(1);
        await expect(result).toContainText(caption);
        await expect(result).toContainText('F8');
        await expect(host).toHaveAttribute(
          'data-status',
          language === 'fr' ? '2 sous-titres sélectionnés' : 'Selected cues: 2',
        );
        await search.fill('Trim selected lines');
        await expect(result).toContainText(caption);
        await expectStableLayout(dialog, 'header button,input', async () => {
          await search.fill('no-such-plugin');
          await expect(result).toHaveCount(0);
          await search.fill(caption);
          await expect(result).toHaveCount(1);
        });
        await expect(search).toBeFocused();
        await expect
          .poll(() => result.evaluate((el) => el.scrollWidth - el.clientWidth))
          .toBeLessThanOrEqual(1);
        await page.screenshot({ path: info.outputPath(language + '.png') });
        await search.press('Enter');
        await expect(host).toHaveAttribute('data-action', 'TrimLines');
      }
    },
  );
}

test('Automatic passes the matched regional tag through the real plugin client', async ({
  page,
}) => {
  const url =
    '/tests/frontend/plugins/?vssFolder&hooks&palette&catalog&language=fr&systemLanguage=fr-CA&systemLanguage=en-US';
  for (const [suffix, title] of [
    ['&automatic', 'Durée en millisecondes'],
    ['', 'Durée (ms)'],
  ] as const) {
    await page.goto(url + suffix);
    await expect(page.locator('#test')).toHaveAttribute(
      'data-duration',
      new RegExp(title.replace(/[()]/g, '\\$&')),
    );
    await expect(page.locator('#test')).toHaveAttribute(
      'data-status',
      '2 sous-titres sélectionnés',
    );
    await expect(page.getByRole('dialog')).toContainText(
      'Supprimer les espaces en fin de ligne',
    );
  }
});
