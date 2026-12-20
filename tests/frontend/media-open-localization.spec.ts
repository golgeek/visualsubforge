import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'playback');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`media open errors ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const start = '/tests/frontend/start-screen/?preview&language=' + query;
      const host = page.locator('#test');
      const screen = page.locator('.start-screen');
      const open = screen.locator('.actions button').first();
      const bar = page.locator('main > footer');
      const status = bar.locator('.message');
      const path = '/東京/Épisode/مقطع.mkv';
      const drop = async (file: string) =>
        host.evaluate(
          (el, file) =>
            el.dispatchEvent(
              new CustomEvent('fixture-drop', { detail: [file] }),
            ),
          file,
        );
      const detail = 'libmpv — <input> EIO 5';
      const styles =
        'main > footer,main > footer span,.start-screen .actions button{font-size:16px!important}';
      const capture = async (name: string, expected: string) => {
        await expect(status).toHaveText(expected);
        await expect(status).toHaveAttribute('title', expected);
        await bar.scrollIntoViewIfNeeded();
        if (width === 400)
          expect(
            await status.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
        await bar.screenshot({ path: info.outputPath(name + '.png') });
      };
      await page.goto(start);
      await expect(open).toBeEnabled();
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      const race = await page.evaluate(async () => {
        const fixture = './media-race.ts';
        const { mediaRace } = await import(fixture);
        return mediaRace();
      });
      expect(race).toEqual({
        markers: null,
        errors: [
          text.t('scenes:readChanged'),
          text.t('scenes:menuChanged'),
          t('discardChanged'),
          t('changed'),
          t('timedOut'),
          t('openFailed', { detail: 'libmpv • Épisode 東京' }),
          t('rangeFailed', { detail: 'EIO' }),
        ],
      });
      for (const large of [false, true]) {
        if (large) await page.addStyleTag({ content: styles });
        for (const [failure, reason, expected] of [
          ['previousSurvived', 'missing', t('openMissing', { path })],
          ['previousSurvived', 'denied', t('openDenied', { path })],
          ['previousSurvived', '', t('openFailed', { detail })],
          ['cleared', 'changed', t('cleared', { reason: t('changed') })],
          ['cleared', 'timedOut', t('cleared', { reason: t('timedOut') })],
          [
            'cleared',
            '',
            t('cleared', { reason: t('openFailed', { detail }) }),
          ],
        ] as const) {
          await host.evaluate(
            (el, o) => Object.assign((el as HTMLElement).dataset, o),
            { mediaFailure: failure, reason, detail },
          );
          await open.scrollIntoViewIfNeeded();
          await expectStableLayout(screen, '.actions button', async () => {
            await drop(path);
            await expect(status).toHaveText(expected);
            await expect(open).toBeEnabled();
          });
          await capture(
            (large ? 'large-' : '') + (reason || failure),
            expected,
          );
        }
      }
      await drop('/Épisode.srt');
      await expect(page.locator('.editor textarea')).toHaveValue(
        'Accepted text',
      );
      await page.goto(start + '&noPlayback');
      await expect(open).toBeEnabled();
      await drop(path);
      await capture('native', t('nativeRequired'));
      await page.addStyleTag({ content: styles });
      await capture('large-native', t('nativeRequired'));
      await page.goto('/tests/frontend/extraction/?preview=' + query);
      await expect(
        page.locator('header.toolbar nav button').first(),
      ).toBeEnabled();
      await host.evaluate((el) =>
        el.setAttribute('data-missing-media', 'true'),
      );
      await page.evaluate(() => window.dispatchEvent(new Event('drop-video')));
      const kept = t('stillOpen', {
        reason: t('openMissing', { path: '/synthetic/Next.mkv' }),
      });
      await capture('kept', kept);
      await page.addStyleTag({ content: styles });
      await capture('large-kept', kept);
      await expect(screen).toHaveCount(0);
    });
  }
}
