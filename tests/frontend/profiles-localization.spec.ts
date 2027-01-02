import { expect, test, type Locator } from '@playwright/test';
import { builtinQualityProfiles } from './ipc-contract-samples';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';
const pack = builtinQualityProfiles.find((p) => p.id === 'sw4-us-fr-subset')!;
for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'profiles');
  const settings = text.getFixedT(null, 'settings');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized profiles ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const dialog = page.getByRole('dialog');
      const host = page.locator('#test');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const field = (name: string) => dialog.getByLabel(name, { exact: true });
      const select = dialog.getByRole('combobox', {
        name: settings('quality'),
      });
      const feedback = dialog.locator('.feedback');
      for (const large of [false, true]) {
        await page.goto('/tests/frontend/appearance/?preview=' + query);
        if (large)
          await page.addStyleTag({
            content:
              'dialog, dialog :is(button,input,select,span,p,label,textarea,summary,fieldset,li,pre,details){font-size:16px!important}',
          });
        await button(settings('quality')).click();
        await expect(select).toBeEnabled();
        await page.evaluate(() => document.fonts.ready);
        const capture = async (name: string, anchor: Locator) => {
          await anchor.evaluate((el) => el.scrollIntoView({ block: 'start' }));
          expect(
            await dialog.evaluate((root) =>
              [
                ...root.querySelectorAll(
                  'main,button,fieldset,summary,pre,li,p,label,details,footer',
                ),
              ]
                .filter((el) => el.scrollWidth > el.clientWidth + 1)
                .map((el) => el.tagName + ' ' + el.textContent?.slice(0, 30)),
            ),
          ).toEqual([]);
          await dialog.screenshot({
            path: info.outputPath(name + (large ? '-large' : '') + '.png'),
          });
        };
        const heading = dialog.getByRole('heading', {
          name: settings('quality'),
        });
        await capture('default', heading);
        await expect(select.locator('option')).toHaveCount(
          builtinQualityProfiles.length,
        );
        await expect(dialog.locator('.coverage')).toHaveText(t('complete'));
        await select.focus();
        await host.evaluate((el) => (el.dataset.holdSave = 'yes'));
        await expectStableLayout(
          dialog,
          'main, .coverage, #quality-settings-title + div :is(select,button,summary),footer button',
          async () => {
            await select.selectOption(pack.id);
            await expect(host).toHaveAttribute('data-waiting', 'yes');
            await expect(dialog.locator('.coverage')).toHaveText(t('partial'));
            await host.dispatchEvent('release-save');
            await expect(host).toHaveAttribute('data-profile', pack.id);
            await expect(select).toBeFocused();
          },
        );
        await capture('pack', heading);
        await expect(field(t('customName'))).toHaveValue('SW4 US FR');
        await capture('coverage', dialog.locator('.coverage'));
        const about = dialog.getByText(t('about'), { exact: true });
        await about.click();
        await expect(dialog.getByText(t('pixels'))).toBeVisible();
        await expect(dialog.getByText(pack.source)).toBeVisible();
        await capture('about', about);
        await capture('limits', dialog.getByText(t('consecutive')));
        await about.click();
        await button(t('export')).click();
        await expect(feedback).toHaveText(settings('qualityExport'));
        expect(
          JSON.parse((await host.getAttribute('data-export'))!).profile,
        ).toEqual(pack);
        const search = dialog.getByRole('searchbox');
        await search.fill('dictionary');
        const manage = button(t('manage'));
        await expect(manage).toHaveAccessibleDescription(
          t('profile') + ' · ' + t('subset', { code: 'SW4 US FR' }),
        );
        await expect(select).toBeHidden();
        await expect(button(t('import'))).toBeHidden();
        await expect(button(t('export'))).toBeHidden();
        await expect(dialog.locator('.coverage')).toBeHidden();
        await expect(about).toBeHidden();
        await capture('language-profile', manage);
        const dictionary = field(t('dictionary'));
        await expect(dictionary).toBeDisabled();
        await expect(dictionary).toHaveValue('fr');
        await button(t('customize')).press('Enter');
        await expect(dictionary).toBeFocused();
        await expect(dictionary).toBeEnabled();
        await manage.press('Enter');
        await expect(search).toHaveValue('');
        await expect(select).toBeFocused();
        await expect(select).toBeInViewport();
        await expect(field(t('customName'))).toBeEnabled();
        await expect(host).toHaveAttribute('data-profile', /^custom-/);
        const generated = t('customTitle', {
          name: t('subset', { code: 'SW4 US FR' }),
        });
        const compact = t('customShort', { name: 'SW4 US FR' });
        const name = field(t('customName'));
        await expect(name).toHaveValue(compact);
        await expect(select.locator('option:checked')).toHaveText(compact);
        await capture('suggested', name.locator('..'));
        if (language !== 'pseudo')
          expect(
            await name.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
        await about.click();
        await expect(
          dialog.getByText(generated, { exact: true }),
        ).toBeVisible();
        await expect(dialog.getByText(t('pixels'))).toBeVisible();
        const publisher = dialog.getByText(t('localPublisher'), {
          exact: false,
        });
        await expect(publisher).toBeVisible();
        await capture('custom', about);
        await capture('publisher', publisher);
        await about.click();
        await button(t('export')).click();
        await expect
          .poll(
            async () =>
              JSON.parse((await host.getAttribute('data-export'))!).profile,
          )
          .toMatchObject({
            name: pack.name + ' (custom)',
            publisher: 'Local customization',
            limitations: pack.limitations,
          });
        for (const blank of ['', '   ', '\u2003']) {
          await name.fill(blank);
          if (!blank) await expect(feedback).toContainText(t('required'));
          await button(settings('language')).click();
          await expect(manage).toHaveAccessibleDescription(
            t('profile') + ' · ' + t('unnamed'),
          );
          await manage.press('Enter');
          await expect(select).toBeFocused();
          await expect(name).toHaveValue(blank);
          if (!blank) await expect(feedback).toContainText(t('required'));
        }
        await field(t('customName')).fill('Été <東京>');
        await expect(feedback).toHaveText(settings('saved'));
        await capture('name', field(t('customName')).locator('..'));
        const min = field(t('minimumMs'));
        await min.fill('0');
        await min.dispatchEvent('change');
        await expect(feedback).toContainText(
          text.t('snapping:range', { min: '1', max: '3600000' }),
        );
        await capture('invalid', min);
        await expect(min).toBeInViewport({ ratio: 1 });
        await min.fill('900');
        await min.dispatchEvent('change');
        await expect(feedback).toHaveText(settings('saved'));
        await capture('speed', field(t('minimumRs')).locator('..'));
        await capture('lines', field(t('lines')).locator('..'));
        await capture('gaps', field(t('gaps')).locator('..'));
        await button(settings('language')).click();
        await expect(manage).toHaveAccessibleDescription(
          t('profile') + ' · Été <東京>',
        );
        await expect(dictionary).toHaveValue('fr');
        await capture('dictionary', dictionary.locator('..'));
        await host.evaluate((el) => (el.dataset.holdSave = 'yes'));
        await dictionary.selectOption('en-US');
        await expect(host).toHaveAttribute('data-waiting', 'yes');
        await manage.press('Enter');
        await expect(select).toBeFocused();
        await expect(name).toHaveValue('Été <東京>');
        await button(settings('language')).click();
        await expect(dictionary).toHaveValue('en-US');
        await expect(host).toHaveAttribute('data-dictionary', 'fr');
        await host.dispatchEvent('release-save');
        await expect(host).toHaveAttribute('data-dictionary', 'en-US');
        await expect(page.locator('html')).toHaveAttribute(
          'lang',
          text.language,
        );
        await capture('spelling', field(t('spelling')).locator('..'));
        const sources = dialog.getByText(t('sources'), { exact: true });
        await sources.click();
        await capture('sources', sources);
        const read = button(t('read'));
        await read.focus();
        await read.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        const noticeError = dialog.locator('#notices-error');
        await host.evaluate((el) => (el.dataset.failNotices = 'yes'));
        await expectStableLayout(
          dialog,
          'main,details button,footer button',
          async () => {
            await read.press('Enter');
            await expect(noticeError).toHaveText(t('readFailed'));
            await expect(noticeError).toHaveAttribute(
              'title',
              'IPC / notices / 東京',
            );
            await expect(read).toHaveAccessibleDescription(t('readFailed'));
            await expect(read).toBeFocused();
            await expect(read).toBeEnabled();
            await expect(noticeError).toBeInViewport({ ratio: 1 });
          },
        );
        await dialog.screenshot({
          path: info.outputPath(
            large ? 'notice-error-large.png' : 'notice-error.png',
          ),
        });
        await host.evaluate((el) => (el.dataset.holdNotices = 'yes'));
        await expectStableLayout(
          dialog,
          'main,details button,footer button',
          async () => {
            await read.click();
            await expect(host).toHaveAttribute('data-pending', 'yes');
            await expect(read).toBeFocused();
            await expect(noticeError).toHaveCount(0);
            await expect(read).not.toHaveAttribute('aria-describedby');
            await host.dispatchEvent('release-notices');
            await expect(dialog.getByText(t('hashes'))).toBeVisible();
            await expect(read).toBeFocused();
          },
        );
        await dialog.getByText(t('frenchNotice')).click();
        await expect(dialog.getByText('Grammalecte • été')).toBeVisible();
        await capture('notices', read);
        await capture('license', dialog.getByText(t('frenchNotice')));
        await button(settings('advanced')).click();
        await capture(
          'counting',
          dialog.getByRole('heading', { name: t('counting') }),
        );
        await capture('basis', field(t('basis')).locator('..'));
        await expect(field(t('basis'))).toHaveValue('vss_overlap_v1');
        const counting = field(t('measure'));
        await expect(counting).toHaveValue('vss_utf16_v1');
        await counting.focus();
        await expectStableLayout(
          dialog,
          'main, [data-profile-rules] select, footer button',
          async () => {
            await counting.selectOption('visible_utf16_v1');
            await expect(counting).toHaveValue('visible_utf16_v1');
            await expect(counting).toBeFocused();
          },
        );
        await capture('visible-text', counting.locator('..'));
        await button(settings('quality')).click();
        await expect(field(t('customName'))).toHaveValue('Été <東京>');
        await button(t('export')).click();
        await expect(feedback).toHaveText(settings('qualityExport'));
        expect(
          JSON.parse((await host.getAttribute('data-export'))!).profile,
        ).toMatchObject({
          name: 'Été <東京>',
          textAlgorithm: 'visible_utf16_v1',
          languageTools: { dictionary: 'en-US' },
          rules: { duration: { minimumMs: 900 } },
          limitations: pack.limitations,
        });
        await select.selectOption(pack.id);
        await button(t('customize')).press('Enter');
        await expect(name).toBeFocused();
        await expect(name).toBeInViewport();
        await select.selectOption(pack.id);
        await button(settings('advanced')).click();
        await button(t('customize')).press('Enter');
        await expect(counting).toBeFocused();
        await expect(counting).toBeInViewport();
      }
    });
  }
}
