import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';
import { expect, test } from '@playwright/test';
for (const language of layoutLocales) {
  const text = localeText(language);
  const fr = language === 'fr';
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1424, 836],
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized subtitle table ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const url = '/tests/frontend/cue-columns/?styled&language=' + query;
      await page.goto(url);
      const table = page.locator('.cue-table');
      const filter = table.locator('.list-filter');
      const chip = table.locator('.list-controls button[aria-pressed]');
      const first = table.locator('[data-cue-id="1"]');
      await expect(first.locator('[data-cell="text"]')).toHaveAttribute(
        'lang',
        '',
      );
      const columns = table.locator('.list-controls > button').first();
      const dialog = page.locator('dialog[open]');
      const capture = async (name: string) => {
        await table.screenshot({ path: info.outputPath(name + '.png') });
        const sizes = await table.evaluate((el) => {
          const tools = el.querySelector('.table-tools')!;
          const list = el.querySelector('.cue-list')!;
          const time = el.querySelector('[data-cell=start]');
          const header = el.querySelector(
            '.column-heading[data-column=start]',
          )!;
          return {
            hidden: tools.scrollWidth - tools.clientWidth,
            vertical: tools.scrollHeight - tools.clientHeight,
            clipped: time ? time.scrollWidth - time.clientWidth : 0,
            height: list.clientHeight,
            offset: time
              ? Math.abs(
                  time.getBoundingClientRect().left -
                    header.getBoundingClientRect().left,
                )
              : 0,
          };
        });
        if (width >= 1100)
          expect.soft(sizes.vertical, name).toBeLessThanOrEqual(1);
        expect.soft(sizes.hidden, name).toBeLessThanOrEqual(1);
        expect.soft(sizes.clipped, name).toBeLessThanOrEqual(1);
        expect.soft(sizes.offset, name).toBeLessThanOrEqual(1);
        expect.soft(sizes.height, name).toBeGreaterThanOrEqual(60);
      };
      await expect(first).toBeVisible();
      await expect(chip).toContainText('3');
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      await capture('list');
      if (fr) {
        await expect(columns).toHaveText(text.t('table:choose'));
        await expect(filter).toHaveAccessibleName(text.t('table:filter'));
      }
      const list = table.locator('.cue-list');
      const jump = table.locator('.cue-followbar').getByRole('button');
      const steady = (action: () => Promise<void>) =>
        expectStableLayout(
          table,
          '.list-controls > button,.list-filter,.cue-followbar label,.header-clip,.cue-list',
          action,
        );
      // A pane screenshot can scroll its ancestors to centre a tall pane.
      // Position the controls first and capture outside the sampled frames.
      const align = () =>
        table.evaluate((el) => el.scrollIntoView({ block: 'start' }));
      await align();
      await steady(async () => {
        await list.evaluate((el) => (el.scrollTop = 1000));
        await expect(jump).toBeVisible();
      });
      await capture('paused');
      await align();
      await steady(async () => {
        await jump.click();
        await expect(jump).toHaveCount(0);
      });
      await steady(async () => {
        await filter.fill('#9000');
        await expect(table.locator('.cue-row')).toHaveCount(1);
        await expect(table.locator('.cue-row')).toContainText('Subtitle 9000');
        await chip.click();
        await expect(chip).toHaveAttribute('aria-pressed', 'true');
        await filter.fill('#1');
        await expect(table.locator('.empty')).toBeVisible();
      });
      await capture('no-match');
      await align();
      await steady(async () => {
        await filter.clear();
        await expect(table.locator('.cue-row')).toHaveCount(3);
      });
      await columns.click();
      await expect(dialog).toBeVisible();
      const option = (id: string) =>
        dialog.locator('li[data-column="' + id + '"]');
      await expect(option('issue').locator('input')).toBeDisabled();
      await expect(option('text').locator('input')).toBeDisabled();
      await expect(option('actor')).toBeVisible();
      if (fr)
        await expect(
          option('duration').locator('button').first(),
        ).toHaveAccessibleName(
          text.t('table:up', { label: text.t('table:col_duration') }),
        );
      await option('duration').locator('input').check();
      await option('duration').locator('button').first().click();
      await dialog.evaluate((el) => (el.scrollTop = 0));
      await dialog.screenshot({ path: info.outputPath('chooser.png') });
      const density = dialog.locator('input[value=comfortable]');
      await density.check();
      await dialog.evaluate((el) => (el.scrollTop = el.scrollHeight));
      await dialog.screenshot({ path: info.outputPath('density.png') });
      await dialog.locator(':scope > button').last().click();
      await expect(dialog).toHaveCount(0);
      await expect(table.locator('.cue-row').first()).toHaveCSS(
        'height',
        '32px',
      );
      await expect(table.locator('.column-heading').nth(3)).toHaveAttribute(
        'data-column',
        'duration',
      );
      await capture('filtered');
      await page.addStyleTag({
        content:
          '.cue-table :is(button,input:not([type=checkbox]),label,.column-heading,.cue-count),dialog[open] :is(p,label,legend,button) {font-size:16px!important}',
      });
      await capture('large');
      await columns.click();
      await expect(dialog).toBeVisible();
      await dialog.screenshot({ path: info.outputPath('chooser-large.png') });
      await dialog.evaluate((el) => (el.scrollTop = el.scrollHeight));
      await dialog.screenshot({ path: info.outputPath('density-large.png') });
      expect(
        await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await dialog.press('Escape');
      await expect(dialog).toHaveCount(0);
      await page.goto(
        '/tests/frontend/version-comparison/?removalLanguage=' + query,
      );
      await expect(table.locator('.removed-tag')).toBeVisible();
      await capture('review');
      await page.addStyleTag({
        content:
          '.cue-table :is(button,label,.column-heading,input:not([type=checkbox]),.stepper) {font-size:16px!important}',
      });
      await capture('review-large');
      await page.goto(url + '&empty');
      await expect(table.locator('.first-cue button').first()).toBeVisible();
      await capture('empty');
    });
  }
}
