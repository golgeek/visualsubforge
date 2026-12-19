import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'plugins');
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`plugin results ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const query = language === 'pseudo' ? 'en&pseudo' : language;
      await page.goto(
        '/tests/frontend/plugins/?vssFolder&batch&language=' + query,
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
      const run = button(t('runEnabled', { total: 3 }));
      const status = dialog.getByRole('status');
      await expect(run).toBeEnabled();
      await page.evaluate(() => document.fonts.ready);
      await photo('run', run.locator('..'));
      await expectStableLayout(
        dialog.locator('.run-controls'),
        'button',
        async () => {
          await run.evaluate((el) => (el as HTMLButtonElement).click());
          await expect(host).toHaveAttribute('data-starts', '1');
          await expect(status).toHaveText(
            t('checking', {
              current: 1,
              total: 3,
              checker: 'vss-speed/manifest.json',
            }),
          );
        },
      );
      await photo('progress', status);
      await button(t('cancelChecks')).click();
      await expect(status).toHaveText(t('cancellingChecks'));
      await photo('stopping', status);
      await host.evaluate((el) => el.dispatchEvent(new Event('finish-check')));
      await expect(status).toHaveText(t('cancelledChecks'));
      await expect(host).toHaveAttribute('data-starts', '1');
      await photo('cancelled', status);
      await page.addStyleTag({
        content:
          'dialog :is(p,strong,select,label,button,li,.toolbar,[role=alert]){font-size:16px!important}',
      });
      await run.click();
      const results = dialog.getByRole('region', { name: t('combined') });
      const heading = results.getByRole('heading');
      await expect(heading).toHaveText(t('findings', { total: 202 }));
      const alert = results.getByRole('alert');
      await expect(alert).toContainText(t('incomplete'));
      await expect(alert).toContainText(
        '/fixtures/broken/manifest.json · Missing script',
      );
      await photo('failure', alert);
      const filter = results.getByRole('combobox', { name: t('filter') });
      const selected = results.getByRole('checkbox', {
        name: t('selectedOnly'),
      });
      await expect(filter.locator('option').nth(2)).toContainText(
        t('phase_failed'),
      );
      await photo('filter', filter.locator('..'));
      const note = results.locator('.note');
      await expect(note).toContainText(t('coverage_checked'));
      await expect(note).toContainText(t('approximate'));
      await photo('note', note);
      const rows = results.getByRole('listitem');
      await expect(rows).toHaveCount(50);
      await expect(rows.first()).toContainText('<b>literal</b> 1');
      await expect(rows.locator('b')).toHaveCount(0);
      const pager = results.locator('.pager');
      const next = button(t('nextFindings'));
      const previous = button(t('previousFindings'));
      await expect(previous).toBeDisabled();
      await photo('pager', pager);
      await expectStableLayout(pager, 'button,span', async () => {
        await next.click();
        await expect(pager).toContainText(
          t('page', { first: 51, last: 100, total: 202 }),
        );
      });
      await photo('second', pager);
      async function checkFirstRow() {
        const first = rows.first();
        await expect(first).toBeInViewport();
        const bar = (await pager.boundingBox())!;
        expect((await first.boundingBox())!.y).toBeGreaterThanOrEqual(
          bar.y + bar.height - 1,
        );
      }
      await photo('row', rows.first());
      await checkFirstRow();
      await filter.selectOption('1');
      await expect(heading).toHaveText(t('findings', { total: 0 }));
      await photo('empty', results.getByText(t('emptyFilter')));
      await filter.selectOption('0');
      await selected.check();
      await expect(rows).toHaveCount(1);
      await photo('one', filter.locator('..'));
      await selected.uncheck();
      await expect(previous).toBeDisabled();
      await next.click();
      await expect(pager).toContainText(
        t('page', { first: 51, last: 100, total: 101 }),
      );
      await pager.scrollIntoViewIfNeeded();
      await expectStableLayout(pager, 'button,span', async () => {
        await next.click();
        await expect(next).toBeDisabled();
      });
      await expect(rows).toHaveCount(1);
      await photo('last', pager);
      await previous.click();
      await rows.last().scrollIntoViewIfNeeded();
      await expectStableLayout(pager, 'button,span', async () => {
        await next.click();
        await expect(rows).toHaveCount(1);
      });
      await checkFirstRow();
      await photo('pinned', dialog);
      await previous.click();
      await button(t('cue', { number: 51 })).click();
      await expect(results).toHaveCount(0);
      await expect(host).toHaveAttribute('data-starts', '4');
    });
  }
}
