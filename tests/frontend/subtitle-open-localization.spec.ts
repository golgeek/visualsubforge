import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const lang of layoutLocales) {
  const text = localeText(lang);
  const query = lang === 'pseudo' ? 'en&pseudo' : lang;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`subtitle open failures ${lang} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/start-screen/?preview&language=' + query,
      );
      const start = page.locator('.start-screen');
      const open = start.getByRole('button', {
        name: text.t('start:open'),
        exact: true,
      });
      const host = page.locator('#test');
      const bar = page.locator('main > footer');
      const status = bar.locator('.message');
      await expect(open).toBeEnabled();
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      for (const large of [false, true]) {
        if (large)
          await page.addStyleTag({
            content:
              '.start-screen .actions button,main > footer,main > footer span{font-size:16px!important}',
          });
        for (const kind of [
          'openMissing',
          'openFailed',
          'openEncoding',
          'openInput',
          'openWorkspaceChanged',
        ] as const) {
          const detail =
            kind === 'openFailed'
              ? '~/Épisode/東京/تجربة/' + 'abc'.repeat(12) + '.srt\nOS 5'
              : 'Line 3 — invalid timestamp <00:08:61>';
          const message =
            kind === 'openFailed' || kind === 'openInput'
              ? text.t(`workspace:${kind}`, { detail })
              : text.t(`workspace:${kind}`);
          await host.evaluate(
            (el: HTMLElement, opts) => {
              el.dataset.openFailure = opts.kind;
              el.dataset.openDetail = opts.detail;
            },
            { kind, detail },
          );
          // A footer capture scrolls away from the still-focused button at minimum size.
          await open.scrollIntoViewIfNeeded();
          await open.focus();
          await expect(open).toBeInViewport();
          await expectStableLayout(start, '.actions button', async () => {
            await open.press('Enter');
            await expect(status).toHaveText(message);
            await expect(open).toBeEnabled();
          });
          await expect(status).toHaveAttribute('title', message);
          await expect(start).toBeVisible();
          await bar.scrollIntoViewIfNeeded();
          expect(
            await bar.evaluate((el) =>
              Math.max(
                el.scrollWidth - el.clientWidth,
                el.scrollHeight - el.clientHeight,
              ),
            ),
          ).toBeLessThanOrEqual(1);
          if (kind !== 'openFailed' || width === 400)
            expect(
              await status.evaluate((el) => el.scrollWidth - el.clientWidth),
            ).toBeLessThanOrEqual(1);
          await bar.screenshot({
            path: info.outputPath((large ? 'large-' : '') + kind + '.png'),
          });
        }
      }
      await host.evaluate((el: HTMLElement) => {
        delete el.dataset.openFailure;
      });
      await open.click();
      await expect(start).toHaveCount(0);
      await expect(page.locator('.editor textarea')).toHaveValue(
        'Accepted text',
      );
      await expect(status).not.toHaveAttribute(
        'title',
        text.t('workspace:openWorkspaceChanged'),
      );
    });
  }
}
