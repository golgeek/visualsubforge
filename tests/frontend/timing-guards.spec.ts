import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout, waitForWorkspaceResize } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`timing guards ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const editor = page.locator('.editor');
      const bar = page.locator('main > footer');
      const status = bar.locator('.message');
      const start = editor.getByLabel(text.t('editor:cueStart'), {
        exact: true,
      });
      const end = editor.getByLabel(text.t('editor:cueEnd'), { exact: true });
      const cue = editor.locator('textarea');
      const message = text.t('operations:timingOrder');
      for (const large of [false, true]) {
        for (const action of ['setStart', 'setEnd'] as const) {
          await page.goto(
            '/tests/frontend/cue-editor/?groupMenu&echo=' +
              (action === 'setStart' ? '9' : '0.5') +
              '&language=' +
              query,
          );
          await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
          // Let the editor finish measuring its initial controls before timing the command.
          await expect(
            editor.locator('.issue-strip .issue').first(),
          ).toBeVisible();
          if (large)
            await page.addStyleTag({
              content:
                'main > footer,main > footer span{font-size:16px!important}',
            });
          await page.evaluate(async () => {
            await document.fonts.ready;
          });
          await waitForWorkspaceResize(page);
          const before = await Promise.all([
            start.inputValue(),
            end.inputValue(),
            cue.inputValue(),
          ]);
          await expectStableLayout(
            editor,
            'input, .editorfooter button',
            async () => {
              await host.evaluate(
                (el, detail) =>
                  el.dispatchEvent(
                    new CustomEvent('fixture-native-clipboard', { detail }),
                  ),
                action,
              );
              await expect(status).toHaveText(message);
            },
          );
          await expect(start).toHaveValue(before[0]);
          await expect(end).toHaveValue(before[1]);
          await expect(cue).toHaveValue(before[2]);
          await expect(status).toHaveAttribute('title', message);
          await bar.scrollIntoViewIfNeeded();
          expect(
            await status.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
          if (action === 'setStart')
            await bar.screenshot({
              path: info.outputPath((large ? 'large-' : '') + 'order.png'),
            });
        }
      }
    });
  }
}
