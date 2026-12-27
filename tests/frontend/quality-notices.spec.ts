import { expectStableLayout } from './stable-layout';
import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`missing issue index ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const bar = page.locator('main > footer');
      const status = bar.locator('.message');
      const message = text.t('workspace:checks', {
        error: text.t('issues:missingIndex'),
      });
      for (const large of [false, true]) {
        await page.goto(
          '/tests/frontend/cue-editor/?groupMenu&missingIndex&language=' +
            query,
        );
        await expect(host).toHaveAttribute('data-index-pending', 'true');
        await expect(status).toHaveText(text.t('workspace:ready'));
        if (large)
          await page.addStyleTag({
            content:
              'main > footer,main > footer span{font-size:16px!important}',
          });
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
        await bar.scrollIntoViewIfNeeded();
        const scroll = await page.evaluate(() => scrollY);
        await expectStableLayout(
          host,
          '.editorfooter button, main > footer, main > footer .message',
          async () => {
            await host.dispatchEvent('release-index');
            await expect(status).toHaveText(message);
          },
        );
        await expect(status).toHaveAttribute('title', message);
        expect(await page.evaluate(() => scrollY)).toBe(scroll);
        await expect(page.locator('.editor textarea')).toHaveValue('One issue');
        expect(
          await status.evaluate((el) => el.scrollHeight - el.clientHeight),
        ).toBeLessThanOrEqual(1);
        await bar.screenshot({
          path: info.outputPath((large ? 'large-' : '') + 'index.png'),
        });
        expect
          .soft(await status.evaluate((el) => el.scrollWidth - el.clientWidth))
          .toBeLessThanOrEqual(1);
      }
    });
  }
}

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`quality failures ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const status = page.locator('main > footer .message');
      const panel = page.locator('.problems');
      const dialog = page.getByRole('dialog', {
        name: text.t('issues:dialog'),
      });
      const metric = page.locator('.metric-slot [role="alert"]');
      const alert = panel.locator('.status-slot [role="alert"]');
      const again = panel.getByRole('button', {
        name: text.t('findings:again'),
        exact: true,
      });
      const pause = panel.getByRole('button', {
        name: text.t('findings:pause'),
        exact: true,
      });
      const reason = text.t('issues:readFailed');
      const failed = text.t('findings:failed');
      const check = (error: string) => text.t('workspace:checks', { error });
      const fault = async (value: string) =>
        host.evaluate((el, v) => (el.dataset.checkFault = v), value);
      for (const large of [false, true]) {
        await page.goto(
          '/tests/frontend/cue-editor/?explanations&editorMetrics&checkFault=read&language=' +
            query,
        );
        if (large)
          await page.addStyleTag({
            content:
              '.metric-slot,.metric-slot span,dialog p,dialog button,.problems header,.problems header *,main > footer,main > footer span{font-size:16px!important}',
          });
        const photo = async (area: typeof host, name: string) => {
          await area.screenshot({
            path: info.outputPath((large ? 'large-' : '') + name + '.png'),
          });
          expect
            .soft(
              await area.evaluate((el) => el.scrollWidth - el.clientWidth),
              name,
            )
            .toBeLessThanOrEqual(1);
        };
        await expect(metric).toHaveText(
          text.t('editor:metricsError', { error: reason }),
        );
        await expect(metric).toHaveAttribute(
          'title',
          'Diagnostic: read timed out',
        );
        await expect(status).toHaveText(check(reason));
        await expect(status).toHaveAttribute(
          'title',
          'Diagnostic: read timed out',
        );
        await photo(page.locator('.metric-slot'), 'metrics');
        await photo(page.locator('main > footer'), 'footer');
        await fault('future');
        await expect(status).toHaveAttribute('title', check(reason));
        await fault('');
        const details = page.locator('.issue-strip .explain');
        await details.click();
        await expect(dialog.locator('li').first()).toBeVisible();
        await photo(dialog, 'before');
        await expectStableLayout(dialog, 'h2,footer button', async () => {
          await fault('worker');
          await expect(dialog.getByText(failed, { exact: true })).toBeVisible();
        });
        await expect(dialog.getByText(failed, { exact: true })).toHaveAttribute(
          'title',
          'Worker failed',
        );
        await photo(dialog, 'dialog');
        await dialog
          .getByRole('button', { name: text.t('issues:file') })
          .click();
        await expect(alert).toHaveText(failed);
        await expect(alert).toHaveAttribute(
          'title',
          failed + ' · Worker failed',
        );
        await photo(panel.locator('header'), 'worker');
        expect
          .soft(
            await panel
              .locator('.status-slot')
              .evaluate((el) => el.scrollWidth - el.clientWidth),
            'reserved status width',
          )
          .toBeLessThanOrEqual(1);
        expect
          .soft(
            await alert.evaluate((el) => el.scrollHeight - el.clientHeight),
            'worker',
          )
          .toBeLessThanOrEqual(1);
        await fault('');
        await again.click();
        await expect(alert).toHaveCount(0);
        await expect(panel.locator('.finding').first()).toBeAttached();
        await pause.scrollIntoViewIfNeeded();
        await host.evaluate((el) => (el.dataset.pauseFault = 'yes'));
        await expectStableLayout(
          panel,
          'header button,.filters select',
          async () => {
            await pause.click();
            await expect(alert).toHaveText(text.t('issues:pauseFailed'));
          },
        );
        await expect(alert).toHaveAttribute('title', /Worker still running/);
        await photo(panel.locator('header'), 'pause');
        expect
          .soft(
            await alert.evaluate((el) => el.scrollHeight - el.clientHeight),
            'pause',
          )
          .toBeLessThanOrEqual(1);
        await again.click();
        await expect(alert).toHaveCount(0);
        await expect(status).toHaveText(text.t('workspace:ready'));
        await host.evaluate((el) => (el.dataset.pauseFault = 'late'));
        await pause.click();
        await expect(host).toHaveAttribute('data-pausing', 'yes');
        await again.click();
        await expect(pause).toBeEnabled();
        await host.dispatchEvent('release-pause');
        await expect(host).not.toHaveAttribute('data-pausing', 'yes');
        await expect(alert).toHaveCount(0);
        await expect(status).toHaveText(text.t('workspace:ready'));
        await expect(page.locator('.editor textarea')).toHaveValue('One issue');
      }
    });
  }
}

test('French Pause stays in place while waiting for suggestions at enlarged type', async ({
  page,
}) => {
  const t = localeText('fr').getFixedT(null, 'findings');
  await page.setViewportSize({ width: 400, height: 300 });
  await page.goto('/tests/frontend/issue-batch/?language=fr');
  const panel = page.locator('.problems');
  await expect(panel.locator('.apply-all')).toBeEnabled();
  await page.addStyleTag({
    content: '.problems header,.problems header *{font-size:16px!important}',
  });
  const host = page.locator('#test');
  await host.evaluate((el) => el.setAttribute('data-delay-checker', 'yes'));
  await panel.getByRole('button', { name: t('again'), exact: true }).click();
  await expect(host).toHaveAttribute('data-checker', 'waiting');
  await expect(panel.getByRole('status')).toHaveText(t('planning'));
  const pause = panel.getByRole('button', { name: t('pause'), exact: true });
  await pause.scrollIntoViewIfNeeded();
  await expectStableLayout(panel, 'header button,.filters select', async () => {
    await pause.click();
    await expect(panel.getByRole('status')).toHaveText(t('paused'));
    await host.dispatchEvent('checker-ready');
    await expect(panel.locator('.apply-all')).toBeDisabled();
  });
});
