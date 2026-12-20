import { expectStableLayout } from './stable-layout';
import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'settings');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`appearance command failures ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/version-comparison/?draftSafety&reviewDrafts&removalLanguage=' +
          query,
      );
      const root = page.locator('html');
      const host = page.locator('#test');
      const status = page.locator('main > footer .message');
      const command = (action: string) =>
        host.evaluate(
          (el, detail) =>
            el.dispatchEvent(new CustomEvent('fixture-command', { detail })),
          action,
        );
      await expect(page.locator('button.comparison')).toBeVisible();
      await expect(status).toHaveText(text.t('workspace:ready'));
      await page.evaluate(() => document.fonts.ready);
      for (const [action, attr, before, after] of [
        ['themeLight', 'data-theme', 'dark', 'light'],
        ['densityComfortable', 'data-density', 'compact', 'comfortable'],
      ] as const) {
        await expect(root).toHaveAttribute(attr, before);
        if (attr === 'data-density')
          await page.addStyleTag({
            content: 'main > footer .message{font-size:16px!important}',
          });
        await host.evaluate((el) =>
          el.setAttribute('data-reject-preference', 'true'),
        );
        await status.scrollIntoViewIfNeeded();
        await expectStableLayout(
          page.locator('main'),
          'footer, .wavecanvas canvas',
          async () => {
            await command(action);
            await expect(status).toHaveText(t('appearanceFailed'));
            await expect(status).toHaveAttribute('title', 'EIO • Élodie 東京');
          },
        );
        await expect(root).toHaveAttribute(attr, before);
        expect(
          await status.evaluate((el) =>
            Math.max(
              el.scrollWidth - el.clientWidth,
              el.scrollHeight - el.clientHeight,
            ),
          ),
        ).toBeLessThanOrEqual(1);
        await page.screenshot({ path: info.outputPath(action + '.png') });
        await host.evaluate((el) =>
          el.removeAttribute('data-reject-preference'),
        );
        await command(action);
        await expect(root).toHaveAttribute(attr, after);
        await expect(status).toHaveText(text.t('workspace:ready'));
        await expect(status).not.toHaveAttribute('title', /EIO/);
      }
    });
    test(`settings notices ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const dialog = page.getByRole('dialog');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const footer = page.locator('main > footer');
      const status = footer.locator('.message');
      for (const large of [false, true]) {
        await page.goto(
          '/tests/frontend/start-screen/?preview&projectRules&language=' +
            query,
        );
        await expect(
          page.locator('header.toolbar nav button').first(),
        ).toBeEnabled();
        if (large)
          await page.addStyleTag({
            content:
              'main > footer,main > footer span{font-size:16px!important}',
          });
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
        for (const state of ['saved', 'rulesMatch', 'rulesApplied'] as const) {
          await page.keyboard.press('Control+k');
          await dialog.locator('input').first().fill('Settings');
          await dialog.locator('[data-action="settings"]').click();
          await expect(dialog.getByLabel(t('reviewer'))).toBeEnabled();
          const notice = t(state, { save: text.t('workspace:save') });
          const finish = async (action: Locator) => {
            await action.scrollIntoViewIfNeeded();
            await expectStableLayout(
              host,
              '.start-screen .actions button',
              async () => {
                await action.click();
                await expect(dialog).toHaveCount(0);
                await expect(status).toHaveText(notice);
              },
            );
          };
          if (state === 'saved') {
            await dialog.getByLabel(t('reviewer')).fill('Élodie 東京');
            await finish(button(t('close')));
            await expect(host).toHaveAttribute('data-reviewer', 'Élodie 東京');
          } else {
            await button(t('timing')).click();
            await button(t('editProject')).click();
            await button(t('timing')).click();
            const gap = dialog.getByRole('spinbutton', {
              name: text.t('snapping:between'),
            });
            const value =
              state === 'rulesMatch' ? await gap.inputValue() : '234';
            await gap.fill(value);
            await gap.dispatchEvent('change');
            await finish(button(t('applyProject')));
            await expect(host).toHaveAttribute('data-rule-gap', value);
          }
          await expect(status.locator('span')).toHaveAttribute('title', notice);
          await footer.scrollIntoViewIfNeeded();
          expect(
            await status.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
          await footer.screenshot({
            path: info.outputPath((large ? 'large-' : '') + state + '.png'),
          });
        }
      }
    });
  }
}
