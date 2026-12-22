import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';
for (const lang of layoutLocales) {
  const t = localeText(lang).getFixedT(null, 'styles');
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test('Review a sequence ' + lang + ' ' + width, async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/block/?language=' +
          (lang === 'pseudo' ? 'en&pseudo' : lang),
      );
      const host = page.locator('#test');
      const dialog = page.getByRole('dialog', { name: t('blockTitle') });
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const apply = button(t('blockApply'));
      const preview = button(t('blockReview'));
      await button(t('blockChoose')).click();
      await dialog.getByLabel(t('blockLast')).fill('2');
      await preview.focus();
      await expectStableLayout(
        dialog,
        'header button,footer button',
        async () => {
          await preview.press('Enter');
          await expect(dialog.getByLabel(t('blockEvents'))).toHaveValue('1');
          await expect(apply).toBeDisabled();
        },
      );
      await dialog.getByLabel(t('blockKeep')).check();
      await expect(apply).toBeEnabled();
      await dialog.getByLabel(t('blockLayer')).fill('1');
      await expect(host).toHaveAttribute('data-cancelled', 'yes');
      await expect(apply).toBeDisabled();
      await preview.click();
      await dialog.getByLabel(t('blockKeep')).check();
      await dialog
        .getByRole('button', { name: new RegExp('15980 ms') })
        .click();
      await expect(host).toHaveAttribute('data-seek', '15.98');
      await dialog.getByLabel(t('shotCuts')).selectOption('16000');
      await expect(host).toHaveAttribute('data-seek', '16');
      expect(
        await dialog.evaluate((el) =>
          [
            el,
            ...el.querySelectorAll('header,footer,.body,.review,form,button'),
          ]
            .filter((e) => e.scrollWidth > e.clientWidth + 1)
            .map((e) => e.tagName),
        ),
      ).toEqual([]);
      await dialog.screenshot({ path: info.outputPath('block.png') });
      await apply.press('Enter');
      await expect(host).toHaveAttribute('data-edit', '[44,1,true]');
    });
  }
}
test('Cancel before acceptance', async ({ page }) => {
  const t = localeText('en').getFixedT(null, 'styles');
  await page.goto('/tests/frontend/block/?language=en&pending');
  for (const name of [t('blockChoose'), t('blockReview'), t('blockCancel')])
    await page.getByRole('button', { name, exact: true }).click();
  await expect(page.locator('#test')).toHaveAttribute('data-cancelled', 'yes');
  await expect(
    page.getByRole('button', { name: t('blockApply') }),
  ).toBeDisabled();
});

test('Sequence import explains missing styles and UTF-8 input in French', async ({
  page,
}) => {
  const t = localeText('fr').getFixedT(null, 'styles');
  for (const [code, label] of [
    ['missingStyle:Gare', t('sequenceStyle', { name: 'Gare' })],
    ['sequenceEncoding', t('sequenceEncoding')],
  ] as const) {
    await page.goto('/tests/frontend/block/?language=fr&failure=' + code);
    for (const name of [t('blockChoose'), t('blockReview')])
      await page.getByRole('button', { name }).click();
    await expect(page.getByText(label)).toBeVisible();
  }
});
