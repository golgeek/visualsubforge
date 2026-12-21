import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const ui = localeText(language);
  const t = ui.getFixedT(null, 'findings');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized language advice ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const dock = page.locator('.review-dock');
      const strip = page.locator('.issue-strip');
      const dialog = page.locator('dialog[open]');
      const capture = async (key: string, root: Locator, target?: Locator) => {
        if (target) {
          await target.evaluate((el) => el.scrollIntoView({ block: 'start' }));
          await expect(target).toBeInViewport();
        }
        await root.screenshot({ path: info.outputPath(key + '.png') });
        expect(
          await root.evaluate((el) =>
            [el, ...el.querySelectorAll('.finding,small,button,li,p')]
              .filter((e) => e.scrollWidth > e.clientWidth + 1)
              .map((e) => e.className),
          ),
        ).toEqual([]);
      };
      const scale = async () => {
        await page.addStyleTag({
          content:
            '.review-dock :is(button,select,span,td,th,p,summary,label,small,li,strong),.editor :is(button,span,strong,select,small,label,input),dialog[open]{font-size:16px!important}',
        });
      };
      await page.goto(
        '/tests/frontend/cue-editor/?inspector&noMedia&language=' + query,
      );
      const spelling = dock.locator('.finding').nth(1);
      const typography = dock.locator('.finding').nth(2);
      await expect(spelling).toContainText(t('reviewSpelling'));
      await expect(spelling).toContainText(t('quoted', { word: 'Wrd' }));
      await expect(
        spelling.getByRole('button', { name: t('suggest'), exact: true }),
      ).toBeEnabled();
      await expect(typography).toContainText(t('reviewTypography'));
      await expect(
        typography.getByRole('button', { name: t('correction') }),
      ).toHaveCount(0);
      await spelling.locator('.primary').click();
      await expect(strip.locator('.detail span')).toContainText(
        t('quoted', { word: 'Wrd' }),
      );
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      for (const size of ['base', 'large']) {
        if (size === 'large') await scale();
        await capture(
          size + '-word',
          dock,
          spelling.getByText(t('advice_spelling'), { exact: true }),
        );
        await capture(
          size + '-manual',
          dock,
          typography.getByText(t('protectedText'), { exact: true }),
        );
        const chips = strip.locator('.chips button[aria-pressed]');
        const launch = strip.locator('.explain');
        // At minimum height the editor and review dock scroll into view separately.
        // Finish that navigation before measuring a text change under the pointer.
        await strip.scrollIntoViewIfNeeded();
        await expect(chips.first()).toBeInViewport({ ratio: 1 });
        await expectStableLayout(
          strip,
          '.chips button,.explain,.actions button',
          async () => {
            await chips.first().click();
            await expect(strip.locator('.detail span')).toContainText(
              t('reviewSpelling'),
            );
            await capture(size + '-strip', strip);
            await chips.nth(1).click();
            await expect(strip.locator('.detail span')).toContainText(
              t('protectedText'),
            );
            await capture(size + '-protected', strip);
          },
        );
        await launch.click();
        const entries = dialog.locator('li');
        await expect(entries.first()).toContainText(t('advice_spelling'));
        await expect(entries.last()).toContainText(t('advice_ellipsis'));
        await expect(entries.last()).toContainText(t('protectedText'));
        await capture(size + '-dialog', dialog);
        await expectStableLayout(dialog, 'footer button', async () => {
          await entries
            .last()
            .evaluate((el) => el.scrollIntoView({ block: 'end' }));
          await capture(size + '-bottom', dialog);
          for (const button of await dialog.locator('footer button').all())
            await expect(button).toBeInViewport({ ratio: 1 });
        });
        await dialog.press('Escape');
        await expect(launch).toBeFocused();
      }
      await page.goto('/tests/frontend/statistics/?language=' + query);
      const skipped = dock.getByText(t('skippedWords', { count: 3 }), {
        exact: true,
      });
      const markup = dock.getByText(t('markup_unbalancedHtml'), {
        exact: true,
      });
      await expect(skipped).toBeVisible();
      for (const size of ['base', 'large']) {
        if (size === 'large') await scale();
        await capture(size + '-skipped', dock, skipped);
        await capture(size + '-markup', dock, markup);
      }
    });
  }
}
