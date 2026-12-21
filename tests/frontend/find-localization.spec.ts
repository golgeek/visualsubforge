import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const ui = localeText(language);
  const t = ui.getFixedT(null, 'find');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height, mode] of [
    [1100, 720, 'basic'],
    [400, 300, 'basic'],
    [1026, 700, 'small'],
  ] as const) {
    test(`localized Find ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/text-editing/?find=' + mode + '&language=' + query,
      );
      await page.addStyleTag({ content: '#result, #checks {display:none}' });
      const editor = page.getByLabel(ui.t('editor:text'), { exact: true });
      await expect(editor).toHaveValue(/été/);
      await editor.press('ControlOrMeta+f');
      const bar = page.getByRole('search', { name: t('title') });
      const field = bar.getByRole('textbox', { name: t('field') });
      const status = bar.getByRole('status');
      const next = bar.getByRole('button', { name: t('next') });
      const capture = async (name: string) => {
        expect(
          await bar.evaluate((el) =>
            [el, ...el.querySelectorAll('[role=status],button')]
              .filter((n) => n.scrollWidth > n.clientWidth + 1)
              .map((n) => n.textContent),
          ),
        ).toEqual([]);
        // Rounded scroll widths can hide a subpixel overflow that drops a glyph.
        expect(
          await status.evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return (
              range.getBoundingClientRect().width -
              el.getBoundingClientRect().width
            );
          }),
        ).toBeLessThanOrEqual(0);
        const row = page.locator('[data-cue-id="1"]');
        expect(
          await page.locator('.cue-list').evaluate((el) => el.clientHeight),
        ).toBeGreaterThanOrEqual((await row.boundingBox())!.height);
        await bar.screenshot({ path: info.outputPath(name + '.png') });
      };
      await expect(field).toBeFocused();
      await expect(next).toHaveAttribute('title', t('nextKey'));
      await expect(
        bar.getByRole('button', { name: t('previous') }),
      ).toHaveAttribute('title', t('previousKey'));
      await expect(
        bar.getByRole('checkbox', { name: t('matchCase') }),
      ).toBeVisible();
      await field.fill('été');
      await expect(status).toHaveText(t('matches', { count: 3 }));
      await capture('count');
      const fixed = 'button,input,[role=status]';
      await expectStableLayout(bar, fixed, async () => {
        await field.press('Enter');
        await expect(status).toHaveText(
          t('position', { position: 1, total: 3 }),
        );
        await field.fill('slow');
        await field.press('Enter');
        await expect(status).toHaveText(t('searching'));
        await capture('pending');
        await field.fill('absent');
        await field.press('Enter');
        await expect(status).toHaveText(t('none'));
        await page.locator('#test').dispatchEvent('release-search');
        await expect(page.locator('#test')).toHaveAttribute(
          'data-cancelled',
          /\b2\b/,
        );
        await expect(status).toHaveText(t('none'));
      });
      await page.addStyleTag({
        content:
          '.find-bar,.find-bar :is(input,label,button,span){font-size:16px!important}',
      });
      await capture('large');
      await expectStableLayout(bar, fixed, async () => {
        await field.fill('été');
        await field.press('Enter');
        await expect(status).toHaveText(
          t('position', { position: 1, total: 3 }),
        );
        await field.press('Shift+Enter');
        await expect(status).toHaveText(
          t('position', { position: 3, total: 3 }),
        );
      });
      await capture('position-large');
      await expectStableLayout(bar, fixed, async () => {
        await field.fill('unavailable');
        await field.press('Enter');
        await expect(status).toHaveText(t('failed'));
        await expect(status).toHaveAttribute('title', /Worker unavailable/);
      });
      await capture('failed-large');
      await bar.getByRole('button', { name: t('close') }).click();
      await expect(editor).toBeFocused();
    });
  }
}
