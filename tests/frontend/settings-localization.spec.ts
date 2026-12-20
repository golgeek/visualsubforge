import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'settings');
  const snap = text.getFixedT(null, 'snapping');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized settings ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const dialog = page.getByRole('dialog');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const feedback = dialog.locator('.feedback');
      const search = dialog.getByRole('searchbox', { name: t('search') });
      const gap = dialog.getByRole('spinbutton', { name: snap('between') });
      const distance = dialog.getByRole('spinbutton', {
        name: snap('distance'),
      });
      for (const large of [false, true]) {
        await page.goto('/tests/frontend/appearance/?project&preview=' + query);
        if (large)
          await page.addStyleTag({
            content:
              'dialog,dialog :is(button,input,select,span,p,label,textarea,summary,fieldset){font-size:16px!important}',
          });
        await expect(dialog).toHaveAccessibleName(t('title'));
        await expect(dialog.getByLabel(t('reviewer'))).toBeEnabled();
        await page.evaluate(() => document.fonts.ready);
        const capture = async (name: string, anchor?: Locator) => {
          if (anchor)
            await anchor.evaluate((el) =>
              el.scrollIntoView({ block: 'start' }),
            );
          expect(
            await dialog.evaluate((el) =>
              [
                el,
                ...el.querySelectorAll(
                  'nav,main,footer,button,[data-snapping],.feedback,p',
                ),
              ]
                .filter((item) => item.scrollWidth > item.clientWidth + 1)
                .map(
                  (item) => item.tagName + ' ' + item.textContent?.slice(0, 25),
                ),
            ),
          ).toEqual([]);
          if (['failure', 'invalid', 'retained', 'conflict'].includes(name)) {
            expect(
              await feedback.evaluate(
                (el) => el.scrollHeight - el.clientHeight,
              ),
            ).toBeLessThanOrEqual(1);
            await expect(feedback).toBeInViewport({ ratio: 1 });
            await expect(button(t('close'))).toBeInViewport({ ratio: 1 });
          }
          await dialog.screenshot({
            path: info.outputPath(name + (large ? '-large' : '') + '.png'),
          });
        };
        await capture('editing');
        await search.fill('zz-404');
        await expect(dialog.getByText(t('try'))).toBeVisible();
        await capture('empty');
        await search.fill(language === 'fr' ? 'magnetique' : 'magnetic');
        await expect(gap).toBeEnabled();
        await search.fill('snapping');
        await expect(button(t('timing'))).toHaveAttribute(
          'aria-current',
          'page',
        );
        await search.clear();
        await capture(
          'timing',
          dialog.getByRole('heading', { name: snap('title') }),
        );
        const initial = await gap.inputValue();
        await host.evaluate((el) => (el.dataset.holdSave = 'yes'));
        await gap.focus();
        await gap.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await expectStableLayout(
          dialog,
          'nav,main,[data-snapping] input,footer button',
          async () => {
            await gap.fill('234');
            await gap.dispatchEvent('change');
            await expect(host).toHaveAttribute('data-waiting', 'yes');
            await expect(feedback).toHaveText(t('saving'));
            await expect(gap).toBeFocused();
            await host.dispatchEvent('release-save');
            await expect(feedback).toHaveText(t('saved'));
            await expect(gap).toBeFocused();
          },
        );
        await expect(host).toHaveAttribute('data-gap', '234');
        await button(t('undo')).click();
        await expect(feedback).toHaveText(t('undone'));
        await expect(gap).toHaveValue(initial);
        await distance.fill('33');
        await distance.dispatchEvent('change');
        await expect(feedback).toContainText(
          snap('range', { min: '1', max: '32' }),
        );
        await expect(feedback).toContainText(snap('distance'));
        await capture('invalid', distance);
        await expect(host).toHaveAttribute('data-saves', '2');
        await host.evaluate((el) => (el.dataset.missingReceipt = 'yes'));
        await distance.fill('29');
        await distance.dispatchEvent('change');
        await expect(feedback).toContainText(t('identityError'));
        await capture('failure', distance);
        await button(t('check')).click();
        await expect(feedback).toHaveText(t('retained'));
        await expect(distance).toHaveValue('29');
        await capture('retained', distance);
        await expect(host).toHaveAttribute('data-saves', '2');
        await host.evaluate((el) => (el.dataset.conflict = 'yes'));
        await button(t('retry')).click();
        const sections = new Intl.ListFormat(text.language).format([
          t('qualityTiming'),
          text.t('shortcuts:title'),
        ]);
        await expect(feedback).toHaveText(
          t('conflict', { sections, check: t('check') }),
        );
        await expect(button(t('check'))).toBeEnabled();
        await capture('conflict', distance);
        await button(t('check')).click();
        await expect(feedback).toHaveText(t('retained'));
        await expect(distance).toHaveValue('29');
        await expect(host).toHaveAttribute('data-saves', '2');
        await button(t('retry')).click();
        await expect(host).toHaveAttribute('data-saves', '3');
        await button(snap('import')).click();
        await expect(host).toHaveAttribute('data-gap', '200');
        await expect(feedback).toHaveText(t('imported', { name: 'Guide été' }));
        await capture('import', button(snap('import')));
        await button(snap('export')).click();
        await expect(feedback).toHaveText(t('timingExport'));
        await expect(host).toHaveAttribute(
          'data-export',
          /"name":"Custom timing"/,
        );
        await button(t('video')).click();
        await capture(
          'video',
          dialog.getByRole('heading', { name: t('video') }),
        );
        await button(t('appearance')).click();
        await capture(
          'appearance',
          dialog.getByLabel(t('theme')).locator('..'),
        );
        await capture('density', dialog.getByText(t('densityHelp')));
        await button(t('language')).click();
        await capture(
          'words',
          dialog.getByRole('heading', { name: t('words') }),
        );
        await expect(dialog.getByLabel(t('french'))).toBeEnabled();
        await button(t('quality')).click();
        await capture(
          'counts',
          dialog.getByRole('heading', { name: t('flagged') }),
        );
        await button(t('timing')).click();
        await capture(
          'defaults',
          dialog.getByRole('heading', { name: t('defaults') }),
        );
        await button(t('editProject')).click();
        await expect(dialog).toHaveAccessibleName(t('project'));
        await button(t('timing')).click();
        await expect(button(t('applyProject'))).toBeEnabled();
        await capture(
          'project',
          dialog.getByRole('heading', { name: snap('title') }),
        );
      }
    });
  }
}
