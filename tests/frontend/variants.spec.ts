import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const lang of layoutLocales)
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(
      'Review separate files, invalidate changed names and remember options ' +
        lang +
        ' ' +
        width,
      async ({ page }, info) => {
        const t = localeText(lang).getFixedT(null, 'conversion');
        await page.setViewportSize({ width, height });
        await page.goto(
          '/tests/frontend/variants/?language=' +
            (lang === 'pseudo' ? 'en&pseudo' : lang),
        );
        const dialog = page.getByRole('dialog', { name: t('releaseTitle') });
        const button = (name: string) =>
          dialog.getByRole('button', { name, exact: true });
        const publish = button(t('releasePublish'));
        await button(t('releaseBrowse')).click();
        await expect(publish).toBeDisabled();
        await page.evaluate(() => document.fonts.ready);
        await expectStableLayout(dialog, 'header,footer button', async () => {
          await button(t('releaseReview')).click();
          await expect(publish).toBeEnabled();
        });
        for (const name of ['E03.ass', 'E03.srt', 'E03.no-tags.srt'])
          await expect(
            dialog.getByRole('heading', { name, exact: true }),
          ).toBeAttached();
        await dialog.screenshot({ path: info.outputPath('variants.png') });
        expect(
          await dialog
            .locator('.body')
            .evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
        await dialog
          .getByLabel(t('releaseEpisode'), { exact: true })
          .fill('E04');
        await expect(publish).toBeDisabled();
        await button(t('releaseReview')).click();
        await publish.click();
        await expect(dialog.getByRole('status')).toHaveText(t('complete'));
        expect(
          JSON.parse((await page.locator('#test').getAttribute('data-recipe'))!)
            .files[2].pattern,
        ).toBe('{episode}.no-tags.srt');
      },
    );
  }
test('Encoding losses stop publication and retry excludes completed files', async ({
  page,
}) => {
  await page.goto('/tests/frontend/variants/?language=en&race');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await button('Browse…').click();
  const extra = page.getByRole('checkbox', { name: 'Variant 4' });
  await extra.check();
  await button('Review files').click();
  await expect(page.getByText(/#5 · U\+6771/)).toBeVisible();
  await expect(button('Write files')).toBeDisabled();
  await extra.uncheck();
  await button('Review files').click();
  await button('Write files').click();
  await expect(
    page.getByRole('checkbox', { name: 'Variant 1' }),
  ).not.toBeChecked();
  await expect(page.getByRole('checkbox', { name: 'Variant 2' })).toBeChecked();
  await expect(
    page.getByRole('checkbox', { name: 'Variant 3' }),
  ).not.toBeChecked();
  await expect(page.getByRole('status')).toContainText('retry');
  await button('Review files').click();
  await button('Write files').click();
  await expect(page.getByRole('status')).toHaveText('Export complete');
});
