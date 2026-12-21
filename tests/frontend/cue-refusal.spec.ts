import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const ui = localeText(language);
  const t = ui.getFixedT(null, 'cueMenu');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`cue availability ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const menu = page.locator('.cue-menu');
      const row = (id: number) => page.locator('[data-cue-id="' + id + '"]');
      const item = (name: string) =>
        menu.getByRole('menuitem', { name, exact: true });
      const capture = async (
        name: string,
        label: string,
        reason: string,
        detail: string,
      ) => {
        const button = item(label);
        await expect(button).toBeDisabled();
        await expect(button).toHaveAttribute('title', detail);
        await expect(button.locator('small').first()).toHaveText(reason);
        await button.scrollIntoViewIfNeeded();
        await expect(button).toBeInViewport({ ratio: 1 });
        expect(
          await menu.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
        await menu.screenshot({ path: info.outputPath(name + '.png') });
      };
      for (const scale of ['base', 'large']) {
        await page.goto(
          '/tests/frontend/cue-editor/?groupMenu&midpoint&clipboard&markers&groupReply=webvtt&language=' +
            query,
        );
        await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
        if (scale === 'large')
          await page.addStyleTag({
            content: '.cue-menu :is(button,small){font-size:16px!important}',
          });
        await page.evaluate(() => document.fonts.ready);
        await row(2).click({ button: 'right' });
        const short = t('short', { step: 1 });
        await capture(scale + '-half', t('half'), short, 'Midpoint • 東京');
        await expect(item(t('half'))).toHaveAccessibleDescription(short);
        await page.keyboard.press('Escape');
        await expect(host).toHaveAttribute('data-midpoint-reason', short);
        await row(1).click({ modifiers: ['Shift'] });
        await row(1).press('Shift+F10');
        await capture(
          scale + '-merge',
          t('merge'),
          t('webVttMarkup'),
          'WebVTT • 東京',
        );
        const remove = item(t('delete', { count: 2 }));
        await expect(remove).toBeEnabled();
        await remove.scrollIntoViewIfNeeded();
        await expect(remove).toBeInViewport({ ratio: 1 });
        await menu.screenshot({ path: info.outputPath(scale + '-end.png') });
        await page.keyboard.press('Escape');

        const wave = page.locator('.wavecanvas canvas');
        await page.locator('.zoom > button').last().click();
        await wave.scrollIntoViewIfNeeded();
        const box = (await wave.boundingBox())!;
        await host.evaluate((el) => {
          el.dataset.holdMarker = 'true';
          el.dataset.markerFailure = 'true';
        });
        await wave.click({
          button: 'right',
          position: { x: Math.round(box.width * 0.115), y: 35 },
        });
        await expect(item(t('add'))).toHaveAccessibleDescription(t('locating'));
        await page.keyboard.press('ArrowDown');
        const paste = menu.getByRole('menuitem').nth(1);
        await expect(paste).toBeFocused();
        await expectStableLayout(menu, 'button', async () => {
          await host.dispatchEvent('release-marker');
          await expect(item(t('add'))).toHaveAccessibleDescription(
            t('markerFailed'),
          );
        });
        await expect(paste).toBeFocused();
        await capture(
          scale + '-marker',
          t('add'),
          t('markerFailed'),
          'Frame • 東京',
        );
        await expect(item(t('remove'))).toHaveAccessibleDescription(
          t('markerFailed'),
        );
        await page.keyboard.press('Escape');
      }
    });
  }
}
