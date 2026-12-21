import { expect, test } from '@playwright/test';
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
    test(`word list retry ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const panel = page.locator('.problems');
      const alert = panel.getByRole('alert');
      const add = panel.getByRole('button', { name: t('add'), exact: true });
      const editor = page.locator('.editor textarea');
      for (const large of [false, true]) {
        await page.goto(
          '/tests/frontend/text-editing/?tools=spelling&language=' + query,
        );
        await expect(add).toBeEnabled();
        if (large)
          await page.addStyleTag({
            content:
              '.problems,.problems :is(span,button,select,label,small){font-size:16px!important}',
          });
        await page.evaluate(() => document.fonts.ready);
        const original = await editor.inputValue();
        await add.scrollIntoViewIfNeeded();
        await add.focus();
        const top = () =>
          panel.locator('.findings').evaluate((el) => el.scrollTop);
        const scroll = await top();
        for (const [kind, key] of [
          ['storage', 'wordsStorage'],
          ['stale', 'wordsStale'],
          ['invalidList', 'wordsInvalid'],
          ['notReady', 'wordsNotReady'],
          ['future', 'wordsUnavailable'],
        ] as const) {
          await host.evaluate((el, failure) => {
            el.dataset.wordFailure = failure;
          }, kind);
          await expectStableLayout(
            panel,
            'header button,.filters button,.finding button',
            async () => {
              await add.press('Enter');
              await expect(host).toHaveAttribute('data-word-pending', 'yes');
              await expect(add).toBeDisabled();
              await expect(add).toBeFocused();
              await host.dispatchEvent('release-word');
              await expect(alert).toHaveText(t(key));
              await expect(alert).toHaveAttribute(
                'title',
                t(key) + ' · Dictionary • 東京',
              );
              await expect(add).toBeEnabled();
              await expect(add).toBeFocused();
            },
          );
          expect(await top()).toEqual(scroll);
          await expect(editor).toHaveValue(original);
          if (kind === 'storage' || kind === 'invalidList')
            await panel.screenshot({
              path: info.outputPath(kind + (large ? '-large' : '') + '.png'),
            });
          expect
            .soft(
              await alert.evaluate((el) => [
                el.scrollWidth - el.clientWidth,
                el.scrollHeight - el.clientHeight,
              ]),
              kind,
            )
            .toEqual([0, 0]);
        }
        await host.evaluate((el) => delete el.dataset.wordFailure);
        await add.press('Enter');
        await expect(alert).toHaveCount(0);
        await expect(add).toHaveCount(0);
        await expect(editor).toHaveValue(original);
      }
    });
  }
}
