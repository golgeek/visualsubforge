import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const ui = localeText(language);
  const t = ui.getFixedT(null, 'plugins');
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`plugin review ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const query = language === 'pseudo' ? 'en&pseudo' : language;
      await page.goto(
        '/tests/frontend/plugins/?vssFolder&single&language=' + query,
      );
      const host = page.locator('#test');
      const dialog = page.getByRole('dialog');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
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
      const run = button(t('run'));
      await run.click();
      const status = dialog.getByRole('status');
      await expect(status).toHaveText(
        t('reviewStatus', { phase: t('phase_reviewing') }),
      );
      await page.evaluate(() => document.fonts.ready);
      await expect(status).toHaveAttribute('data-plugin-phase', 'reviewing');
      await photo('status', status);
      const scope = dialog.locator('.review-scope');
      await expect(scope).toContainText(
        ui.t('timing:scopeCount', { count: 2 }),
      );
      await expect(scope).toContainText(t('selectedCues', { total: 0 }));
      await expect(scope).toContainText(t('coverage_checked'));
      await expect(scope).toContainText(t('approximate'));
      await expect(scope).toContainText('00:00:01,234');
      await photo('scope', scope);
      await page.addStyleTag({
        content:
          'dialog :is(p,summary,dt,dd,h3,li,button,pre,.pager){font-size:16px!important}',
      });
      const details = dialog.locator('.effective');
      await details.getByText(t('effective'), { exact: true }).click();
      await expect(details).toContainText(t('noTarget'));
      await expect(details).toContainText('800–7000 ms');
      await expect(details).toContainText('test.append');
      await expect(details).toContainText('extra_setting_'.repeat(5));
      if (width === 400) {
        for (const [name, anchor] of [
          ['settings', details.locator('summary')],
          ['package', details.getByText(t('packageName'), { exact: true })],
          ['custom', details.locator('dt').last()],
        ] as const) {
          await anchor.evaluate((el) => el.scrollIntoView({ block: 'center' }));
          await photo(name, dialog);
        }
      } else await photo('settings', details);
      const findings = dialog.getByRole('region', {
        name: t('pluginFindings'),
      });
      const rows = findings.getByRole('listitem');
      await expect(rows).toHaveCount(50);
      await expect(rows.first()).toHaveText(
        t('finding', { id: '1', message: '<b>literal finding</b>' }),
      );
      const pager = findings.locator('.pager');
      const next = button(t('nextFindings'));
      await photo('first', pager);
      await expectStableLayout(pager, 'button,span', async () => {
        await next.click();
        await expect(findings).toHaveAttribute('aria-busy', 'true');
        await expect(next).toBeDisabled();
        await host.evaluate((el) => el.dispatchEvent(new Event('finish-page')));
        await expect(rows).toHaveCount(1);
        await expect(pager).toContainText(
          t('page', { first: 51, last: 51, total: 51 }),
        );
      });
      await photo('last', pager);
      await photo('finding', rows.first());
      await button(t('previousFindings')).click();
      await expect(rows).toHaveCount(50);
      const log = dialog.getByText(t('log', { total: 1 }), { exact: true });
      await log.click();
      await expect(log.locator('..')).toContainText('<b>literal log</b>');
      await expect(dialog.locator('b')).toHaveCount(0);
      await photo('log', log.locator('..'));
      await run.click();
      await expect(scope).toContainText(
        ui.t('timing:scopeCount', { count: 1 }),
      );
      await expect(scope).toContainText(t('coverage_noMedia'));
      await photo('single', scope);
      await expect(findings).toContainText(t('noFindings'));
      await photo('empty', findings);
      await button(t('previewFixes')).click();
      const retry = button(t('retryPreview'));
      await expect(retry).toBeEnabled();
      await expect(status).toHaveText(
        t('reviewStatus', { phase: t('phase_failed') }),
      );
      await expect(status).toHaveAttribute('data-plugin-phase', 'failed');
      await photo('failed', status);
      await photo('retry', retry);
      await retry.click();
      await expect(findings).toBeVisible();
      await expect(host).toHaveAttribute('data-starts', '4');
      await expect(retry).toHaveCount(0);
      await dialog.locator('.scope select').selectOption('selected');
      await expect(findings).toHaveCount(0);
      const stale = dialog.getByText(t('reviewChanged'), { exact: true });
      await expect(stale).toBeVisible();
      await photo('stale', stale);
    });
  }
}
