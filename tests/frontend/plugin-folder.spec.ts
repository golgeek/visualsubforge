import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'plugins');
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`plugin folder ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      const query = language === 'pseudo' ? 'en&pseudo' : language;
      await page.setViewportSize({ width, height });
      await page.goto('/tests/frontend/plugins/?vssFolder&language=' + query);
      const host = page.locator('#test');
      const dialog = page.getByRole('dialog', { name: t('title') });
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const open = button(t('importFolder'));
      await expect(open).toBeEnabled();
      await page.evaluate(() => document.fonts.ready);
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
      await photo('intro', dialog.getByText(t('intro'), { exact: true }));
      await photo('start', open.locator('..'));
      await open.click();
      const review = dialog.locator('.review');
      const approve = button(t('trustImport'));
      const cancel = button(t('cancelImport'));
      const entries = review.locator('.entries');
      const capacity = review.getByRole('status');
      const legacy = review.getByRole('checkbox', {
        name: t('readLegacy', { files: 'legacy.js' }),
      });
      await expect(legacy).not.toBeChecked();
      await expect(review).toContainText(t('trustNotice'));
      await expect(review.getByRole('alert')).toHaveText(
        t('unsupported', { files: 'broken.js' }),
      );
      await expect(entries.getByRole('checkbox')).toHaveCount(3);
      await photo('trust', review.getByText(t('trustNotice'), { exact: true }));
      await photo(
        'encoding',
        review.getByText(t('encodingNotice'), { exact: true }),
      );
      await photo('skipped', review.getByRole('alert'));
      await legacy.check();
      await expect(entries.getByRole('checkbox')).toHaveCount(4);
      await photo('legacy', legacy.locator('..'));
      await photo('entries', entries);
      await photo('folder', review.locator('p').first());
      await review.locator('summary').click();
      await photo('shared', review.locator('details'));
      await cancel.click();
      await expect(host).toHaveAttribute('data-saved', '');
      await expect(host).toHaveAttribute('data-starts', '0');
      await page.addStyleTag({
        content:
          'dialog :is(p, button, label, summary, legend, .plugin-path){font-size:16px!important}',
      });
      const scenario = (value: string) =>
        host.evaluate((el, name) => {
          el.dataset.scenario = name;
        }, value);
      await scenario('large');
      await open.click();
      await expect(review.getByRole('alert')).toHaveText(
        t('tooLarge', { files: 'large.js' }),
      );
      await expect(legacy).toHaveCount(0);
      await photo('oversized', review.getByRole('alert'));
      await photo('large', entries);
      await cancel.click();
      await scenario('limit');
      await open.click();
      await expect(approve).toBeDisabled();
      await expect(capacity).toContainText(t('overLimit', { count: 1 }));
      await approve.scrollIntoViewIfNeeded();
      const approval = review.locator('.approval');
      await photo('over', approval);
      await expectStableLayout(review, '.capacity,button', async () => {
        await entries
          .locator('input')
          .last()
          .evaluate((el) => (el as HTMLInputElement).click());
        await expect(approve).toBeEnabled();
        await expect(capacity).toContainText(
          t('capacity', { selected: 32, slots: 32, limit: 32 }),
        );
      });
      await photo('limit', approval);
      await photo('approve', approve);
      await cancel.click();
      await scenario('');
      await open.click();
      await expect(legacy).not.toBeChecked();
      await approve.click();
      await expect(host).toHaveAttribute(
        'data-saved',
        'duration.js,general/general_plugin.js,vérification_des_sous_titres_et_des_intervalles.js',
      );
      const checkers = dialog.locator('.checkers');
      await expect(checkers.locator('.checker')).toHaveCount(3);
      await photo('path', open.locator('..'));
      await photo('actions', button(t('refresh')).locator('..'));
      await photo('checkers', checkers);
      await photo('hint', dialog.getByText(t('checkerHint'), { exact: true }));
      await photo('run', button(t('runEnabled', { total: 3 })));
      await button(t('refresh')).click();
      await expect(review).toContainText(t('replaceFolder'));
      await photo(
        'replace',
        review.locator('p').filter({ hasText: t('replaceFolder') }),
      );
      await legacy.check();
      // On refresh, confirming the encoding makes a new checker available
      // without opting into that entry on the user's behalf.
      const extra = entries.getByRole('checkbox', { name: 'legacy.js' });
      await expect(extra).not.toBeChecked();
      await extra.check();
      await approve.click();
      await expect(host).toHaveAttribute('data-saved', /legacy\.js$/);
      await button(t('refresh')).click();
      await expect(legacy).toBeChecked();
      await cancel.click();
      await expect(host).toHaveAttribute('data-starts', '0');
    });
  }
}
