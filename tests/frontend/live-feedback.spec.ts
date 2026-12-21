import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'plugins');
  const table = text.getFixedT(null, 'table');
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`live columns ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const query = language === 'pseudo' ? 'en&pseudo' : language;
      await page.goto(
        '/tests/frontend/cue-columns/?feedback&language=' + query,
      );
      const host = page.locator('#test');
      const dialog = page.locator('dialog[open]');
      const photo = async (name: string, area: Locator) => {
        await area.scrollIntoViewIfNeeded();
        await area.screenshot({ path: info.outputPath(name + '.png') });
        expect
          .soft(
            await area.evaluate((el) => el.scrollWidth - el.clientWidth),
            name,
          )
          .toBeLessThanOrEqual(1);
      };
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const row = (id: number) => page.locator(`[data-cue-id="${id}"]`);
      await row(1).click();
      await page.evaluate(() => document.fonts.ready);
      await host.dispatchEvent('open-plugins');
      await expect(dialog).toHaveAccessibleName(t('title'));
      await photo('header', dialog.locator('header').first());
      await photo('choose', button(t('choose')));
      await button(t('choose')).click();
      await expect(button(t('run'))).toBeEnabled();
      await photo('run', button(t('run')));
      await button(t('run')).click();
      const group = dialog.locator('.general');
      const enable = group.getByRole('checkbox', { name: t('enable') });
      await enable.check();
      await expect(group).toContainText(t('how'));
      await photo('enable', group.locator('label').first());
      await photo('how', group.locator('.note').first());
      await photo('summary', group.locator('h4'));
      const enlarged = await page.addStyleTag({
        content:
          'dialog :is(header button, .general label, .general .note) {font-size:16px!important}',
      });
      await photo('enable-large', group.locator('label').first());
      await photo('how-large', group.locator('.note').first());
      await photo('header-large', dialog.locator('header').first());
      await enlarged.evaluate((el) => (el as HTMLStyleElement).remove());
      await button(t('close')).click();
      const live = page.getByRole('group', {
        name: text.t('editor:liveFeedback'),
      });
      const status = live.locator('span');
      const initial = 'RS 14 · CPS 10 · Good';
      await expect(status).toHaveText(initial);
      await photo('accepted', live);
      const toggle = page.locator('.list-controls > button').first();
      await toggle.click();
      const extras = dialog
        .locator('fieldset')
        .filter({ hasText: table('vssHint') });
      const column = (label: string) =>
        extras.getByRole('checkbox', { name: table('vssShow', { label }) });
      await expect(column(table('vssColumn', { number: 3 }))).not.toBeChecked();
      await column('Rating').check();
      await column('≈ Pixels').check();
      await photo('columns', extras);
      await page.addStyleTag({
        content:
          'dialog :is(fieldset, legend, label, p), .live, .live :is(strong,span,button) {font-size:16px!important}',
      });
      await photo('large', extras);
      await button(table('done')).click();
      await expect(row(1).locator('.plugin-value').first()).toHaveText('Good');
      const heading = page.locator('.column-heading[data-column="0"]');
      await expect(heading.locator('button')).toHaveAccessibleName(
        table('resize', { label: table('vssHeader', { label: 'Rating' }) }),
      );
      await heading.locator('button').focus();
      await page
        .locator('.header-clip')
        .evaluate((el) => el.scrollIntoView({ block: 'center' }));
      // The whole grid can scroll horizontally. A focused resize handle
      // must reveal the corresponding cells as well as the header.
      const cell = row(1).locator('.plugin-value').first();
      await expect.soft(cell).toBeInViewport({ ratio: 0.9, timeout: 1000 });
      expect
        .soft(
          Math.abs(
            (await heading.boundingBox())!.x - (await cell.boundingBox())!.x,
          ),
        )
        .toBeLessThanOrEqual(1);
      await page
        .locator('.header-clip')
        .screenshot({ path: info.outputPath('heading.png') });
      await page
        .locator('.cue-table')
        .screenshot({ path: info.outputPath('aligned.png') });
      const retry = live.getByRole('button', { name: t('retry') });
      const off = live.getByRole('button', {
        name: text.t('editor:disableFeedback'),
      });
      const steady = (action: () => Promise<void>) =>
        expectStableLayout(
          host,
          '.live,.live > *,.editor textarea,.wave,.video-panel,.cue-list',
          action,
        );
      for (const [id, response, expected] of [
        [2, 'empty', t('noStatus')],
        [3, 'failure', t('unavailable')],
      ] as const) {
        await host.evaluate((el, value) => {
          el.dataset.response = value;
        }, response);
        await row(id).dispatchEvent('click');
        await expect(host).toHaveAttribute('data-pending', response);
        await expect(status).toHaveText('…');
        await live.scrollIntoViewIfNeeded();
        await steady(async () => {
          await host.dispatchEvent('release-feedback');
          await expect(status).toHaveText(expected);
        });
        await expect(status).toHaveAttribute('title', expected);
        await photo(response, live);
        expect
          .soft(
            await status.evaluate((el) => el.scrollHeight - el.clientHeight),
            response,
          )
          .toBeLessThanOrEqual(1);
        expect
          .soft(
            await status.evaluate((el) => el.scrollWidth - el.clientWidth),
            response,
          )
          .toBeLessThanOrEqual(1);
      }
      await expect(retry).toBeEnabled();
      await steady(async () => {
        await retry.click();
        await expect(status).toHaveText(initial);
        await expect(row(1).locator('.plugin-value').first()).toHaveText(
          'Good',
        );
      });
      await expect(retry).toBeHidden();
      await photo('retried', live);
      await off.click();
      await expect(live).toHaveCount(0);
      await expect(heading).toHaveCount(0);
    });
  }
}
