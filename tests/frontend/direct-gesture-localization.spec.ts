import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'plugins');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`direct edge feedback ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/cue-editor/?groupMenu&directEdge&language=' + query,
      );
      const host = page.locator('#test');
      const panel = page.locator('.wave.panel');
      const canvas = panel.locator('.wavecanvas canvas');
      const bar = page.locator('main > footer');
      const status = bar.locator('.message');
      await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
      await expect(canvas).toHaveAttribute('title', /Été & Tools/u);
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      const fit = panel.getByRole('button', {
        name: text.t('waveform:fit'),
        exact: true,
      });
      await fit.click();
      const error = (detail: string) =>
        t('gestureError', { detail, title: t('title') });
      let starts = 0;
      for (const large of [false, true]) {
        if (large)
          await page.addStyleTag({
            content:
              'main > footer,main > footer span{font-size:16px!important}',
          });
        for (const [kind, expected] of [
          ['empty', t('gestureEmpty')],
          ['unavailable', error(t('gestureUnavailable'))],
          ['rejected', t('startFailed')],
          ['error', error('Été & Tools — <b>東京</b>')],
          ['hold', t('gestureCancelled')],
        ] as const) {
          await host.evaluate(
            (el, k) => el.setAttribute('data-gesture', k),
            kind,
          );
          await canvas.scrollIntoViewIfNeeded();
          const box = (await canvas.boundingBox())!;
          await expectStableLayout(panel, '.wavecanvas canvas', async () => {
            await canvas.dblclick({
              position: { x: Math.round(box.width / 20), y: 34 },
            });
            await expect(host).toHaveAttribute(
              'data-gesture-starts',
              String(++starts),
            );
            if (kind === 'hold') await page.keyboard.press('Escape');
            await expect(status).toHaveText(expected);
          });
          await expect(status.locator('b')).toHaveCount(0);
          if (kind === 'rejected')
            await expect(status).toHaveAttribute(
              'title',
              'Été & Tools — <b>東京</b>',
            );
          if (kind === 'error' || kind === 'unavailable')
            await expect(status).toHaveAttribute('title', expected);
          await bar.scrollIntoViewIfNeeded();
          if (width === 400 || kind === 'rejected')
            expect(
              await status.evaluate((el) => el.scrollWidth - el.clientWidth),
            ).toBeLessThanOrEqual(1);
          await bar.screenshot({
            path: info.outputPath((large ? 'large-' : '') + kind + '.png'),
          });
        }
      }
      await expect(page.locator('.editor textarea')).toHaveValue('One issue');
      await expect(page.locator('[data-cue-id="1"]')).toContainText(
        '00:00:01,000',
      );
    });
  }
}
