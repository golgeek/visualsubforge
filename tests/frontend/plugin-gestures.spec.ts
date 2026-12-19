import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'plugins');
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`plugin gestures ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      const query = language === 'pseudo' ? 'en&pseudo' : language;
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/plugins/?vssFolder&assign&language=' + query,
      );
      const dialog = page.getByRole('dialog', { name: t('title') });
      const host = page.locator('#test');
      const photo = async (key: string, area: Locator) => {
        await area.scrollIntoViewIfNeeded();
        await area.screenshot({ path: info.outputPath(key + '.png') });
        expect
          .soft(
            await area.evaluate((el) => el.scrollWidth - el.clientWidth),
            key,
          )
          .toBeLessThanOrEqual(1);
      };
      const draft = dialog.getByRole('region', { name: t('draftTitle') });
      const run = dialog.getByRole('button', { name: t('run'), exact: true });
      await expect(draft).toContainText(t('draftHint'));
      await expect(run).toBeDisabled();
      await page.evaluate(() => document.fonts.ready);
      await photo('draft', draft);
      await page.addStyleTag({
        content:
          'dialog :is(button, label, select, p, summary){font-size:16px!important}',
      });
      await photo('draftLarge', draft);
      await draft.getByRole('button', { name: t('discardDraft') }).click();
      await expect(run).toBeEnabled();
      const panel = dialog.locator('.handlers');
      const heading = panel.locator('summary');
      await expect(heading).toHaveText(t('gestures', { total: 0 }));
      await heading.click();
      await photo('intro', panel.getByText(t('gestureHint')));
      await expect(panel.getByRole('checkbox')).toHaveCount(0);
      const split = panel.getByRole('combobox', { name: t('splitGesture') });
      const start = panel.getByRole('combobox', { name: t('startGesture') });
      const end = panel.getByRole('combobox', { name: t('endGesture') });
      const directStart = panel.getByRole('checkbox', {
        name: t('directStart'),
      });
      const directEnd = panel.getByRole('checkbox', { name: t('directEnd') });
      await split.selectOption('1');
      await expect(split).toHaveAttribute(
        'title',
        '/second/general/general_plugin.js',
      );
      await expect(panel.getByRole('checkbox')).toHaveCount(0);
      await start.focus();
      await photo('before', start.locator('../..'));
      await expectStableLayout(panel, 'summary,select', async () => {
        await start.selectOption('0');
        await expect(directStart).not.toBeChecked();
        await expect(heading).toHaveText(t('gestures', { total: 2 }));
      });
      await expect(host).toHaveAttribute(
        'data-start',
        t('previewHandler', { source: '1. General actions' }),
      );
      await photo('after', start.locator('../..'));
      await end.selectOption('1');
      await expect(heading).toHaveText(t('gestures', { total: 3 }));
      await directStart.focus();
      await expectStableLayout(panel, 'summary,select,input', async () => {
        await directStart.press('Space');
        await expect(directStart).toBeChecked();
        await expect(directStart).toBeFocused();
        await expect(directEnd).not.toBeChecked();
      });
      await expect(host).toHaveAttribute(
        'data-start',
        t('directHandler', { source: '1. General actions' }),
      );
      await expect(host).toHaveAttribute(
        'data-end',
        t('previewHandler', { source: '2. General actions' }),
      );
      await photo('summary', heading);
      await photo('split', split.locator('../..'));
      await photo('direct', start.locator('../..'));
      await photo('preview', end.locator('../..'));
      await photo('warning', panel.getByText(t('directHint')));
      await start.selectOption('1');
      await expect(directStart).not.toBeChecked();
      await start.selectOption('-1');
      await expect(directStart).toHaveCount(0);
      await expect(directEnd).not.toBeChecked();
      await end.selectOption('-1');
      await expect(panel.getByText(t('directHint'))).toHaveCount(0);
      await expect(heading).toHaveText(t('gestures', { total: 1 }));
      await expect(host).toHaveAttribute('data-start', '');
      await expect(host).toHaveAttribute('data-end', '');
      await expect(host).toHaveAttribute('data-starts', '0');
    });
  }
}
