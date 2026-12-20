import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'updates');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`update actions ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const bar = page.getByRole('region', { name: t('title') });
      const button = (name: string) =>
        bar.getByRole('button', { name, exact: true });
      const fail = (kind: string) =>
        host.evaluate((el, k) => {
          el.dataset.updateFailure = k;
        }, kind);
      const palette = async (
        id: 'checkUpdates' | 'settings',
        search: string,
      ) => {
        await page.keyboard.press('Control+k');
        const dialog = page.locator('dialog[open]');
        await dialog.locator('input').first().fill(search);
        await dialog.locator('[data-action="' + id + '"]').click();
      };
      await page.addInitScript(() =>
        sessionStorage.removeItem('update-consent'),
      );
      for (const large of [false, true]) {
        await page.goto(
          '/tests/frontend/start-screen/?preview&consent&answer=newer&language=' +
            query,
        );
        if (large)
          await page.addStyleTag({
            content:
              '.updates,.updates :is(button,span),dialog,dialog :is(label,p,span,button,input){font-size:16px!important}',
          });
        await expect(button(t('decline'))).toBeEnabled();
        await page.evaluate(() => document.fonts.ready);
        const capture = async (name: string) => {
          expect(
            await bar.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
          await bar.screenshot({
            path: info.outputPath(name + (large ? '-large' : '') + '.png'),
          });
        };
        const rejectConsent = async () => {
          await expect(host).toHaveAttribute('data-saving-consent', 'yes');
          await host.dispatchEvent('release-consent');
        };
        const decline = button(t('decline'));
        await fail('consent');
        await decline.scrollIntoViewIfNeeded();
        await decline.focus();
        await expectStableLayout(bar, 'button', async () => {
          await decline.press('Enter');
          await rejectConsent();
          await expect(bar.getByRole('alert')).toHaveText(t('consentFailed'));
          await expect(bar.getByRole('alert')).toHaveAttribute(
            'title',
            'EACCES • 東京',
          );
          await expect(decline).toBeFocused();
        });
        await capture('consent');
        await expect(host).not.toHaveAttribute('data-update-checks', /.+/);
        await fail('');
        await decline.click();
        await expect(bar).toHaveCount(0);
        await palette('checkUpdates', 'Check for Updates');
        const view = button(t('view'));
        const later = button(t('later'));
        await expect(view).toBeEnabled();
        await view.scrollIntoViewIfNeeded();
        await expectStableLayout(bar, 'button', async () => {
          for (const [reason, key, action] of [
            ['browser', 'openFailed', view],
            ['storage', 'dismissFailed', later],
            ['invalidVersion', 'invalidVersion', view],
            ['future', 'openFailed', view],
          ] as const) {
            await fail(reason);
            await action.press('Enter');
            await expect(bar.getByRole('alert')).toHaveText(t(key));
            await expect(action).toBeFocused();
            await expect(bar.getByRole('status')).toContainText('0.2.0');
            if (reason !== 'future') await capture(reason);
          }
          await fail('');
          await view.click();
          await expect(bar.getByRole('alert')).toHaveCount(0);
          await expect(host).toHaveAttribute('data-opened-version', '0.2.0');
        });
        await later.click();
        await expect(host).toHaveAttribute('data-dismissed-version', '0.2.0');
        await expect(bar).toHaveCount(0);
        await palette('settings', 'Settings');
        const dialog = page.getByRole('dialog');
        await dialog
          .getByRole('button', { name: text.t('settings:advanced') })
          .click();
        const checkbox = dialog.getByRole('checkbox', { name: t('setting') });
        await expect(checkbox).not.toBeChecked();
        await checkbox.evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await checkbox.focus();
        await fail('consent');
        await expectStableLayout(
          dialog,
          'main,nav,footer button,.settings-content input[type=checkbox]',
          async () => {
            await checkbox.press('Space');
            await rejectConsent();
            await expect(dialog.getByRole('alert')).toHaveText(
              t('consentFailed'),
            );
            await expect(checkbox).not.toBeChecked();
            await expect(checkbox).toBeFocused();
          },
        );
        await expect(dialog.getByRole('alert')).toBeInViewport({ ratio: 1 });
        expect(
          await dialog
            .getByRole('alert')
            .evaluate((el) => el.scrollHeight - el.clientHeight),
        ).toBeLessThanOrEqual(1);
        await dialog.screenshot({
          path: info.outputPath(large ? 'settings-large.png' : 'settings.png'),
        });
        await fail('');
        await checkbox.press('Space');
        await expect(checkbox).toBeChecked();
        await expect(dialog.getByRole('alert')).toHaveCount(0);
      }
    });
  }
}
