import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'plugins');
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`plugin refusal ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const query = language === 'pseudo' ? 'en&pseudo' : language;
      const dialog = page.getByRole('dialog');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      for (const [kind, key] of [
        ['packageChanged', 'acceptChanged'],
        ['refused', 'acceptRefused'],
        ['future', 'acceptFailed'],
      ] as const) {
        await page.goto(
          '/tests/frontend/plugins/?vssFolder&changes&language=' + query,
        );
        await page
          .locator('#test')
          .evaluate((el, reason) => (el.dataset.refusal = reason), kind);
        const preview = button(t('previewFixes'));
        await preview.click();
        await button(t('accept')).click();
        const alert = dialog.getByText(t(key), { exact: true });
        await expect(alert).toHaveAttribute(
          'title',
          'Été • 東京 / <b>manifest.json</b>',
        );
        await expect(preview).toBeEnabled();
        await expect(button(t('refreshAccepted'))).toHaveCount(0);
        for (const scale of ['base', 'large']) {
          if (scale === 'large')
            await page.addStyleTag({
              content: 'dialog :is(button,p){font-size:16px!important}',
            });
          await alert.scrollIntoViewIfNeeded();
          await expect(alert).toBeInViewport({ ratio: 1 });
          expect(
            await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
          await dialog.screenshot({
            path: info.outputPath(kind + '-' + scale + '.png'),
          });
        }
      }
    });

    test(`plugin changes ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const query = language === 'pseudo' ? 'en&pseudo' : language;
      await page.goto(
        '/tests/frontend/plugins/?vssFolder&changes&language=' + query,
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
      const preview = button(t('previewFixes'));
      await preview.click();
      await page.evaluate(() => document.fonts.ready);
      const changes = dialog.getByRole('region', { name: t('changes') });
      const title = changes.getByRole('heading', { level: 3 });
      await expect(title).toHaveText(t('proposals', { total: 51 }));
      await photo('changes', title);
      await photo('breaks', changes.getByText(t('lineBreaks')));
      const rows = changes.getByRole('article');
      await expect(rows).toHaveCount(50);
      await expect(rows.first()).toContainText('Été 😀');
      await expect(rows.first()).toContainText('00:00:01,000');
      await expect(rows.nth(1)).toContainText(t('outside'));
      await photo('outside', rows.nth(1).getByRole('heading'));
      await page.addStyleTag({
        content:
          'dialog :is(h3,h4,strong,p,button,pre,.pager){font-size:16px!important}',
      });
      const pager = changes.locator('.pager').first();
      await photo('first', pager);
      await expectStableLayout(pager, 'button,span', async () => {
        await button(t('nextChanges')).click();
        await expect(rows).toHaveCount(1);
        await expect(pager).toContainText(
          t('page', { first: 51, last: 51, total: 51 }),
        );
      });
      await photo('last', pager);
      await button(t('previousChanges')).click();
      await expect(rows).toHaveCount(50);
      for (const [label, index] of [
        ['before', 0],
        ['after', 1],
      ] as const) {
        const column = rows.first().locator('.comparison > div').nth(index);
        await photo(label, column);
        const header = column.locator('strong');
        await expect(header).toHaveText(t(label));
        const bar = (await pager.boundingBox())!;
        expect((await header.boundingBox())!.y).toBeGreaterThanOrEqual(
          bar.y + bar.height - 1,
        );
      }
      await button(t('readBefore', { number: 1 })).click();
      const detail = dialog.getByRole('region', { name: t('fullText') });
      await expect(detail.getByRole('heading')).toHaveText(
        t('originalText', { number: 1 }),
      );
      const partial = detail.locator('pre');
      await expect(partial).toHaveText('😀');
      await photo('text', detail);
      await expectStableLayout(
        detail,
        '.pager button,.pager span',
        async () => {
          await button(t('nextChunk')).click();
          await expect(partial).toHaveText('<b>Été</b>');
        },
      );
      await expect(detail.locator('b')).toHaveCount(0);
      await photo('next', detail);
      await button(t('firstChunk')).click();
      await expect(partial).toHaveText('😀');
      await button(t('readAfter', { number: 2 })).click();
      await expect(detail.getByRole('heading')).toHaveText(
        t('modifiedText', { number: 2 }),
      );
      await photo('acceptNotice', changes.getByText(t('acceptNotice')));
      const accept = button(t('accept'));
      await photo('accept', accept);
      await expectStableLayout(changes, 'button[data-alternate]', async () => {
        await accept.click();
        await expect(button(t('accepting'))).toBeDisabled();
      });
      await photo('applying', button(t('accepting')));
      await host.evaluate((el) => el.dispatchEvent(new Event('finish-accept')));
      const refresh = button(t('refreshAccepted'));
      await expect(refresh).toBeEnabled();
      const warning = dialog.getByText(t('acceptFailed'));
      await expect(warning).toHaveAttribute('title', 'Lost reply');
      await photo('unconfirmed', warning);
      await expect(preview).toBeDisabled();
      await photo('uncertain', refresh.locator('..'));
      await refresh.click();
      const failed = dialog.getByText(t('refreshFailed'));
      await expect(failed).toHaveAttribute('title', 'Offline');
      await expect(failed).toBeVisible();
      await photo('failed', failed);
      await refresh.click();
      await expect(refresh).toHaveCount(0);
      await expect(preview).toBeEnabled();
      await preview.click();
      await expect(changes).toContainText(t('noChanges'));
      await photo('empty', changes);
      await button(t('run')).click();
      await expect(changes).toContainText(t('readOnly'));
      await photo('readOnly', changes);
      await expect(accept).toHaveCount(0);
    });
  }
}
