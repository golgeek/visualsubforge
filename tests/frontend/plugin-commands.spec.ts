import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const ui = localeText(language);
  const t = ui.getFixedT(null, 'plugins');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`plugin commands ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const dialog = page.getByRole('dialog');
      const alert = dialog.getByRole('alert');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const fault = (command: string) =>
        host.evaluate((el, command) => {
          el.dataset.fault = command;
        }, command);
      const run = button(t('run'));
      for (const scale of ['base', 'large']) {
        const open = async (option: string) => {
          await page.goto(
            '/tests/frontend/plugins/?vssFolder&' +
              option +
              '&language=' +
              query,
          );
          await expect(dialog).toBeVisible();
          if (scale === 'large')
            await page.addStyleTag({
              content:
                'dialog :is(p,button,[role=alert]){font-size:16px!important}',
            });
          await page.evaluate(() => document.fonts.ready);
        };
        const check = async (key: string, message: string) => {
          await expect(alert).toContainText(message);
          await expect(alert).toHaveAttribute(
            'title',
            'VSF • 東京 / <b>réglages</b>',
          );
          await expect(alert).not.toContainText('東京');
          await alert.evaluate((el) => el.scrollIntoView({ block: 'center' }));
          await expect(alert).toBeInViewport({ ratio: 1 });
          expect(
            await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
          await dialog.screenshot({
            path: info.outputPath(scale + '-' + key + '.png'),
          });
        };
        await open('loadFailure');
        await check('load', t('loadFailed'));
        const reload = button(t('reload'));
        await fault('');
        await reload.click();
        await expect(alert).toHaveCount(0);
        const folder = button(t('importFolder'));
        await fault('choose_file');
        await button(t('choose')).click();
        await check('picker', ui.t('fileDialogs:unavailable'));
        await fault('plugin_inspect');
        await folder.click();
        await check('folder', t('inspectFailed'));
        await fault('plugin_choices_save');
        await folder.click();
        await button(t('trustImport')).click();
        await check('save', t('notSaved'));
        await run.click();
        await expect(host).toHaveAttribute('data-starts', '0');
        await expect(host).toHaveAttribute('data-saved', '');
        await expect(alert).toHaveText(t('notSaved'));
        await fault('');
        await reload.click();
        await expect(alert).toHaveCount(0);
        await expect(run).toBeDisabled();

        await open('single');
        for (const [command, key] of [
          ['plugin_start', 'startFailed'],
          ['plugin_view', 'viewFailed'],
        ] as const) {
          await fault(command);
          await run.scrollIntoViewIfNeeded();
          await expectStableLayout(
            dialog.locator('.run-controls'),
            'button',
            async () => {
              await run.click();
              await expect(alert).toHaveText(t(key));
            },
          );
          await check(key, t(key));
        }
        await fault('');
        await run.click();
        await expect(
          dialog.getByRole('region', { name: t('pluginFindings') }),
        ).toBeVisible();
        await fault('plugin_cancel');
        await run.click();
        await check('cancel', t('cancelFailed'));

        await open('changes');
        await button(t('previewFixes')).click();
        await fault('plugin_text');
        await button(t('readBefore', { number: 1 })).click();
        await check('text', t('textFailed'));

        if (scale === 'base') {
          // The full changes workflow covers this recovery at 16 px.
          await open('changes');
          await button(t('previewFixes')).click();
          await button(t('accept')).click();
          await expect(button(t('accepting'))).toBeDisabled();
          await host.dispatchEvent('finish-accept');
          const refresh = button(t('refreshAccepted'));
          await expect(refresh).toBeEnabled();
          for (const [key, detail] of [
            ['acceptFailed', 'Lost reply'],
            ['refreshFailed', 'Offline'],
          ] as const) {
            const warning = alert.filter({ hasText: t(key) });
            await expect(warning).toHaveText(t(key));
            await expect(warning).toHaveAttribute('title', detail);
            await warning.scrollIntoViewIfNeeded();
            await warning.screenshot({ path: info.outputPath(key + '.png') });
            await refresh.click();
          }
          await expect(refresh).toHaveCount(0);
        }

        await open('batch');
        await fault('plugin_start');
        await button(t('runEnabled', { total: 3 })).click();
        await check('batch', t('startFailed'));
        await expect(host).toHaveAttribute('data-starts', '0');
      }
    });
  }
}
