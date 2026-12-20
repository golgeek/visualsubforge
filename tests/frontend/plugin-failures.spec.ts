import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'plugins');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`plugin failures ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const dialog = page.getByRole('dialog');
      const alert = dialog.getByRole('alert');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const args = { name: 'Contrôle <b>東京</b>', seconds: 1 };
      for (const scale of ['base', 'large']) {
        await page.goto(
          '/tests/frontend/plugins/?vssFolder&single&failures&language=' +
            query,
        );
        const run = button(t('run'));
        await expect(run).toBeEnabled();
        if (scale === 'large')
          await page.addStyleTag({
            content:
              'dialog :is(p,button, [role=alert]){font-size:16px!important}',
          });
        await page.evaluate(() => document.fonts.ready);
        for (const [action, problem] of [
          ['run', 'checkerTimeout'],
          ['run', 'packageChanged'],
          ['previewFixes', 'previewTimeout'],
          ['retryPreview', 'retryChanged'],
          ['previewFixes', 'pauseForPreview'],
          ['run', 'provideRs'],
          ['run', 'scanScenes'],
          ['run', 'runnerFailed'],
          ['run', 'invalidReply'],
        ] as const) {
          const control = button(t(action));
          await control.scrollIntoViewIfNeeded();
          const trigger = async () => {
            await control.click();
            await expect(alert).toHaveText(t(problem, args));
          };
          await expectStableLayout(
            dialog.locator('.run-controls'),
            'button',
            trigger,
          );
          if (problem === 'runnerFailed')
            await expect(alert).toHaveAttribute(
              'title',
              'VSF • 東京 / vsf.exe',
            );
          await expect(alert.locator('b')).toHaveCount(0);
          await expect(button(t('applyAll'))).toHaveCount(0);
          const retry = button(t('retryPreview'));
          if (problem === 'previewTimeout') await expect(retry).toBeEnabled();
          else await expect(retry).toHaveCount(0);
          await alert.evaluate((el) => el.scrollIntoView({ block: 'center' }));
          await expect(alert).toBeInViewport({ ratio: 1 });
          expect(
            await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
          await dialog.screenshot({
            path: info.outputPath(scale + '-' + problem + '.png'),
          });
        }
        // A plugin can return the very same text as a VSF diagnostic.
        await run.click();
        await expect(alert).toHaveText('VSF • 東京 / vsf.exe');
        await expect(alert).not.toHaveAttribute('title');
        await expect(page.locator('#test')).toHaveAttribute(
          'data-starts',
          '10',
        );
      }
    });
  }
}
