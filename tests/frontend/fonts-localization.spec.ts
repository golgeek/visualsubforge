import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'fonts');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized fonts ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const dialog = page.getByRole('dialog', { name: t('title') });
      const host = page.locator('#test');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const attachment = dialog.getByRole('combobox', {
        name: t('attachment'),
        exact: true,
      });
      const status = dialog.getByRole('status');
      for (const large of [false, true]) {
        await page.goto('/tests/frontend/font-authoring/?language=' + query);
        if (large)
          await page.addStyleTag({
            content:
              'body, dialog, dialog :is(table,button,select,.note),.shortcut-help {font-size:16px!important}',
          });
        await expect(status).toHaveText(t('reviewing'));
        await page.evaluate(() => document.fonts.ready);
        const capture = async (
          name: string,
          anchor: Locator,
          root = dialog,
          block: 'start' | 'end' = 'start',
        ) => {
          await anchor.evaluate(
            (el, block) => el.scrollIntoView({ block }),
            block,
          );
          expect(
            await root.evaluate((el) =>
              [el, ...el.querySelectorAll('button,th,td,dd,dt,p,li')]
                .filter((item) => item.scrollWidth > item.clientWidth + 1)
                .map((item) => item.tagName),
            ),
          ).toEqual([]);
          await root.screenshot({
            path: info.outputPath(name + (large ? '-large' : '') + '.png'),
          });
        };
        await expect(button(t('addFile'))).toBeDisabled();
        await capture('draft', dialog.locator('header'));
        await capture('decision', dialog.locator('.draft'));
        await button(t('discard')).click();
        await expect(dialog).toContainText(t('records', { count: 1 }));
        const refresh = button(t('refresh'));
        await refresh.focus();
        await refresh.evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await expectStableLayout(
          dialog,
          'header button,.actions button,.video-actions button',
          async () => {
            await refresh.press('Enter');
            await expect(status).toHaveText(t('pending'));
            await expect(refresh).toBeFocused();
            await expect(refresh).toBeDisabled();
            await expect(attachment).toBeDisabled();
            await host.dispatchEvent('release-inventory');
            await expect(status).toHaveText(t('reviewing'));
            await expect(dialog).toContainText(t('records', { count: 2 }));
            await expect(refresh).toBeFocused();
          },
        );
        await capture('actions', dialog.locator('.actions'));
        await capture('inventory', dialog.locator('label').last());
        await attachment.focus();
        await attachment.evaluate((el) =>
          el.scrollIntoView({ block: 'start' }),
        );
        await expectStableLayout(dialog, 'select', async () => {
          await attachment.selectOption({ index: 1 });
          await expect(attachment).toBeFocused();
          await expect(dialog.locator('dl')).toContainText('<b>Affiche');
          await expect(dialog.locator('dl b')).toHaveCount(0);
          await expect(button(t('previewRemoval'))).toBeDisabled();
        });
        await capture('graphic', dialog.locator('label').last());
        await attachment.selectOption({ index: 0 });
        await button(t('embed')).click();
        const video = dialog.getByRole('combobox', { name: t('videoFont') });
        await expect(video).toContainText('../fixture.ttf');
        await video.selectOption('6');
        await expect(video).toContainText(t('fallback', { index: 6 }));
        await capture('video', dialog.locator('label').first());
        await button(t('preview')).click();
        const review = dialog.getByRole('region', { name: t('review') });
        await expect(review).toContainText(t('tooLarge'));
        await capture('limit', review.getByRole('alert'));
        await button(t('replaceFile')).click();
        await expect(review).toContainText(t('omitted'));
        await capture('proposal', review);
        await capture('warning', review.getByRole('alert'));
        await button(t('previewRemoval')).click();
        await expect(review).toContainText(t('fallbackWarning'));
        await expect(
          review.getByRole('table', { name: t('proposal') }),
        ).toContainText(t('removed'));
        await expect(button(t('accept'))).toBeEnabled();
        await capture('remove', button(t('accept')), dialog, 'end');
        await capture('note', dialog.locator('.note'));
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        const notices = host.locator('details');
        await expect(notices).toHaveAccessibleName(t('notices'));
        await notices.locator('summary').press('Enter');
        await expect(notices).toContainText(t('noticeCount', { count: 2 }));
        await expect(notices.locator('li').first()).toHaveText(
          '<b>Fixture.ttf</b>',
        );
        await expect(notices.locator('b')).toHaveCount(0);
        await capture('notices', notices.locator('summary'), notices);
        await capture('renderer', notices.locator('ul'), notices, 'end');
      }
    });
  }
}
