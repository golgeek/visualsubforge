import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';
import { expect, test } from '@playwright/test';

for (const language of layoutLocales) {
  const text = localeText(language);
  const fr = language === 'fr';
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized subtitle actions ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/cue-editor/?groupMenu&clipboard&markers&language=' +
          query,
      );
      const host = page.locator('#test');
      await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
      const row = (id: number) => page.locator('[data-cue-id="' + id + '"]');
      const menu = page.locator('.cue-menu');
      const capture = async (name: string) => {
        await expect(menu).toBeVisible();
        if (fr)
          await expect(menu).toHaveAccessibleName(text.t('cueMenu:title'));
        await menu.evaluate((el) => (el.scrollTop = 0));
        await menu.screenshot({ path: info.outputPath(name + '.png') });
        const bounds = await menu.evaluate((el) => {
          const b = el.getBoundingClientRect();
          return {
            x: b.left,
            y: b.top,
            right: b.right,
            bottom: b.bottom,
            hidden: el.scrollWidth - el.clientWidth,
          };
        });
        expect(bounds.x).toBeGreaterThanOrEqual(7);
        expect(bounds.y).toBeGreaterThanOrEqual(7);
        expect(bounds.right).toBeLessThanOrEqual(width - 7);
        expect(bounds.bottom).toBeLessThanOrEqual(height - 7);
        expect(bounds.hidden).toBeLessThanOrEqual(1);
        if (width === 400) {
          await menu.evaluate((el) => (el.scrollTop = el.scrollHeight));
          await menu.screenshot({ path: info.outputPath(name + '-end.png') });
        }
      };
      await row(1).click({ button: 'right' });
      await expect(menu.getByRole('menuitem', { name: /1/ })).toBeVisible();
      await capture('single');
      if (fr)
        await expect(
          menu.getByRole('menuitem', {
            name: text.t('operations:mergePrevious'),
          }),
        ).toBeDisabled();
      await page.keyboard.press('Escape');
      await expect(row(1)).toBeFocused();
      await row(2).click({ modifiers: ['Shift'] });
      await row(1).press('Shift+F10');
      await expect(menu.getByRole('menuitem').last()).toContainText('2');
      await capture('group');
      await menu.getByRole('menuitem').first().click();
      await expect(host).toHaveAttribute('data-clipboard-calls', '1');
      const footer = page.locator('footer');
      await expect(footer).toContainText(
        text.t('cueMenu:copy', {
          count: 2,
          start: '00:00:01,000',
          end: '00:00:12,000',
        }),
      );
      await footer.screenshot({ path: info.outputPath('copy.png') });
      const wave = page.locator('.wavecanvas canvas');
      await page.locator('.zoom > button').last().click();
      await wave.scrollIntoViewIfNeeded();
      const box = (await wave.boundingBox())!;
      await host.evaluate((el) => el.setAttribute('data-hold-marker', 'true'));
      const openWave = async (name: string) => {
        await wave.click({
          button: 'right',
          position: { x: Math.round(box.width * 0.115), y: 35 },
        });
        const paste = menu.getByRole('menuitem').nth(1);
        await expect(menu.getByRole('menuitem').nth(2)).toBeDisabled();
        await page.keyboard.press('ArrowDown');
        await expect(paste).toBeFocused();
        await menu.screenshot({ path: info.outputPath(name + '-pending.png') });
        await expectStableLayout(menu, 'button', async () => {
          await host.dispatchEvent('release-marker');
          await expect(menu).toContainText('00:00:');
        });
        await expect.soft(paste).toBeFocused();
        if (fr)
          await expect(
            menu.getByRole('menuitem', { name: text.t('cueMenu:cursor') }),
          ).toBeVisible();
      };
      await openWave('wave');
      await capture('wave');
      await page.keyboard.press('Escape');
      await page.addStyleTag({
        content: '.cue-menu :is(button,small){font-size:16px!important}',
      });
      await openWave('wave-large');
      await capture('wave-large');
      await page.keyboard.press('Escape');
      await row(1).press('Shift+F10');
      await capture('large');
      await page.keyboard.press('Escape');
      await expect(menu).toHaveCount(0);
    });
  }
}
