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
        for (const name of [
          'E03.export.ass',
          'E03.export.srt',
          'E03.export.no-tags.srt',
        ])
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
        ).toBe('{episode}.export.no-tags.srt');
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

test('Each release decision requires fresh review and stays out of project options', async ({
  page,
}) => {
  const t = localeText('fr').getFixedT(null, 'conversion');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await page.goto(
    '/tests/frontend/variants/?language=fr&exact&replace&project=a',
  );
  await button(t('releaseBrowse')).click();
  await page
    .getByRole('checkbox', { name: t('releaseVariant', { index: 4 }) })
    .check();
  await button(t('releaseReview')).click();
  await expect(
    page.getByText(t('issue_precision_required')).first(),
  ).toBeVisible();
  await button(t('nearest')).click();
  await expect(page.getByText('/demo/release/E03.export.ass')).toBeVisible();
  await button(t('releaseReplace')).click();
  await expect(button(t('releasePublish'))).toBeDisabled();
  await page.getByLabel(t('releaseChange', { text: '東京' })).fill('Tokyo');
  await button(t('releaseTry')).click();
  await expect(page.getByText('#5 · 東京 → Tokyo')).toBeVisible();
  await page.getByLabel(t('releaseSample'), { exact: true }).fill('2');
  await expect(button(t('releasePublish'))).toBeDisabled();
  await button(t('releaseReview')).click();
  await expect(page.getByText('#5 · 東京 → Tokyo')).toBeVisible();
  await expect(button(t('releaseRevoke'))).toBeVisible();
  await button(t('releasePublish')).click();
  await expect(page.getByRole('status')).toHaveText(t('complete'));
  await expect(page.locator('#test')).not.toHaveAttribute(
    'data-recipe',
    /digest|Tokyo|demo/,
  );
  await page.reload();
  await expect(page.getByLabel(t('releaseFolder'))).toHaveValue(
    '/demo/release',
  );
  await button(t('releaseReview')).click();
  await expect(button(t('releaseReplace'))).toBeVisible();
  await page.goto('/tests/frontend/variants/?language=fr&project=b');
  await expect(page.getByLabel(t('releaseFolder'))).toHaveValue('/demo/');
});

test('First export keeps the source folder and groups all filenames, even after a sample change', async ({
  page,
}) => {
  await page.goto('/tests/frontend/variants/?language=en&bulk');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });
  await expect(page.getByLabel('Output folder')).toHaveValue('/demo/');
  await page.getByRole('checkbox', { name: 'Variant 4' }).check();
  await button('Review files').click();
  for (const name of ['ass', 'srt', 'no-tags.srt', 'ansi.srt'])
    await expect(
      page.getByRole('heading', { name: 'E03.export.' + name, exact: true }),
    ).toBeAttached();
  const t = localeText('en').getFixedT(null, 'conversion');
  await page.getByLabel(t('releaseChange', { text: '東京' })).fill('Tokyo');
  await button(t('releaseAllMatches', { text: '東京' })).click();
  await expect(button('Write files')).toBeEnabled();
  await page.getByLabel(t('releaseSample'), { exact: true }).fill('3');
  await button('Review files').click();
  await button('Write files').click();
  await expect(page.getByRole('status')).toHaveText('Export complete');
});
