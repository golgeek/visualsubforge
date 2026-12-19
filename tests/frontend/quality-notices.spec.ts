import { expectStableLayout } from './stable-layout';
import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`missing issue index ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const bar = page.locator('main > footer');
      const status = bar.locator('.message');
      const message = text.t('workspace:checks', {
        error: text.t('issues:missingIndex'),
      });
      for (const large of [false, true]) {
        await page.goto(
          '/tests/frontend/cue-editor/?groupMenu&missingIndex&language=' +
            query,
        );
        await expect(host).toHaveAttribute('data-index-pending', 'true');
        await expect(status).toHaveText(text.t('workspace:ready'));
        if (large)
          await page.addStyleTag({
            content:
              'main > footer,main > footer span{font-size:16px!important}',
          });
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
        await bar.scrollIntoViewIfNeeded();
        const scroll = await page.evaluate(() => scrollY);
        await expectStableLayout(
          host,
          '.editorfooter button, main > footer, main > footer .message',
          async () => {
            await host.dispatchEvent('release-index');
            await expect(status).toHaveText(message);
          },
        );
        await expect(status).toHaveAttribute('title', message);
        expect(await page.evaluate(() => scrollY)).toBe(scroll);
        await expect(page.locator('.editor textarea')).toHaveValue('One issue');
        expect(
          await status.evaluate((el) => el.scrollHeight - el.clientHeight),
        ).toBeLessThanOrEqual(1);
        await bar.screenshot({
          path: info.outputPath((large ? 'large-' : '') + 'index.png'),
        });
        expect
          .soft(await status.evaluate((el) => el.scrollWidth - el.clientWidth))
          .toBeLessThanOrEqual(1);
      }
    });
  }
}
