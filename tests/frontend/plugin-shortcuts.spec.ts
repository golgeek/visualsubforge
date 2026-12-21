import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`VSS shortcuts ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const query = language === 'pseudo' ? 'en&pseudo' : language;
      await page.goto(
        '/tests/frontend/appearance/?pluginShortcuts&preview=' + query,
      );
      await page
        .getByRole('button', { name: text.t('shortcuts:title'), exact: true })
        .click();
      const panel = page.locator(
        'section[aria-labelledby="shortcuts-settings-title"]',
      );
      const filter = panel.getByRole('searchbox');
      await expect(filter).toBeEnabled();
      await filter.fill('Été & Tools');
      await page.evaluate(() => document.fonts.ready);
      const list = panel.locator('.bindings');
      await expect(list.getByRole('heading')).toHaveText(
        text.t('shortcuts:plugins'),
      );
      const rows = list.locator('.plugin-row');
      await expect(rows).toHaveCount(3);
      const row = rows.first();
      const input = row.getByRole('textbox', {
        name: text.t('shortcuts:binding', {
          action: 'Trim lines',
          mode: '1. Été & Tools',
        }),
      });
      await expect(input).toHaveAttribute(
        'placeholder',
        text.t('shortcuts:unassigned'),
      );
      const use = row.getByRole('button', {
        name: text.t('shortcuts:pluginUse', { key: 'F9' }),
      });
      const photo = async (name: string, area: Locator) => {
        await area.scrollIntoViewIfNeeded();
        await expect(area).toBeInViewport({ ratio: 0.98 });
        await area.screenshot({ path: info.outputPath(name + '.png') });
        const clipped = await list
          .locator('.plugin-feedback')
          .evaluateAll((notes) =>
            notes.some((note) => note.scrollHeight > note.clientHeight + 1),
          );
        expect.soft(clipped, name).toBe(false);
        expect(
          await panel.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
      };
      const native = text.t('shortcuts:pluginNative', {
        action: text.t('actions:mergeNext'),
      });
      await expect(rows.last()).toContainText(
        text.t('shortcuts:pluginInactive', { reason: native }),
      );
      await photo('instructions', list.locator(':scope > p').first());
      const warning = (target: Locator) =>
        width === 400 ? target.locator('.plugin-feedback') : target;
      const suggestion = width === 400 ? row.locator(':scope > p') : row;
      await photo('inactive', warning(rows.last()));
      if (width === 400) await photo('before', row.locator('label'));
      await photo('suggestion', suggestion);
      const fixed = '.plugin-row :is(strong,input,button)';
      await use.scrollIntoViewIfNeeded();
      await expectStableLayout(list, fixed, async () => {
        await use.click();
        await expect(input).toHaveValue('F9');
        await expect(use).toBeDisabled();
      });
      await photo('applied', width === 400 ? row.locator('label') : row);
      const alert = row.getByRole('alert');
      async function reject(key: string, reason: string) {
        await input.fill(key);
        await expectStableLayout(list, fixed, async () => {
          await input.press('Enter');
          await expect(alert).toHaveText(reason);
          await expect(input).toHaveValue('F9');
        });
      }
      await reject('CmdOrCtrl+Shift+J', native);
      await photo('native', warning(row));
      await page.addStyleTag({
        content:
          '.bindings :is(button, input, label, strong, small, p, .plugin-feedback) {font-size:16px!important}',
      });
      if (width === 400) {
        // A decorated window can leave only 384 px for the webview.
        await page.setViewportSize({ width: 384, height });
        await photo('inactive-large', warning(rows.last()));
        await page.setViewportSize({ width, height });
      }
      await reject(
        'F8',
        text.t('shortcuts:pluginDuplicate', {
          action: 'Uppercase',
          source: '1. Été & Tools',
        }),
      );
      await photo('duplicate', warning(row));
      await reject('Tab', text.t('shortcuts:pluginReserved'));
      await photo('reserved', warning(row));
      await input.fill('');
      await expectStableLayout(list, fixed, async () => {
        await input.press('Enter');
        await expect(use).toBeEnabled();
        await expect(alert).toHaveCount(0);
        await expect(input).toHaveValue('');
      });
      await photo('cleared', width === 400 ? row.locator('label') : row);
    });
  }
}
