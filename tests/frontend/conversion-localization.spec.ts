import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'conversion');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized conversion ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const root = page.getByRole('dialog', { name: t('title') });
      const button = (name: string) =>
        root.getByRole('button', { name, exact: true });
      const cancel = button(t('cancel'));
      const review = button(t('review'));
      const choose = button(t('choose'));
      const precision = root.getByRole('combobox', {
        name: t('precisionLabel'),
      });
      const report = root.getByRole('region', { name: t('report') });
      const header = 'header button,h2';
      const actions = header + ',.actions button,select';
      for (const large of [false, true]) {
        await page.goto('/tests/frontend/conversion/?language=' + query);
        if (large)
          await page.addStyleTag({
            content: 'dialog[open]{font-size:16px!important}',
          });
        await expect(cancel).toBeFocused();
        await page.evaluate(() => document.fonts.ready);
        expect(
          await cancel.evaluate((el) => {
            const range = document.createRange();
            range.selectNodeContents(el);
            return range.getClientRects().length;
          }),
        ).toBe(1);
        async function capture(name: string, anchor?: Locator) {
          if (anchor)
            await anchor.evaluate((el) =>
              el.scrollIntoView({ block: 'start' }),
            );
          await expect(cancel).toBeInViewport({ ratio: 1 });
          expect(
            await root.evaluate((el) =>
              [
                el,
                ...el.querySelectorAll(
                  'header,.content,fieldset,button,select,article,li',
                ),
              ]
                .filter((n) => n.scrollWidth > n.clientWidth + 1)
                .map((n) => n.textContent?.slice(0, 48)),
            ),
          ).toEqual([]);
          await root.screenshot({
            path: info.outputPath(name + (large ? '-large' : '') + '.png'),
          });
        }
        await expect(review).toBeDisabled();
        await capture('draft');
        await button(t('apply')).click();
        await expect(review).toBeEnabled();
        await expect(precision).toHaveValue('exact');
        await capture('options', root.locator('fieldset'));
        await review.scrollIntoViewIfNeeded();
        await expectStableLayout(root, actions, async () => {
          await review.click();
          await expect(button(t('cancelConversion'))).toBeEnabled();
          await button(t('cancelConversion')).click();
          await expect(root.getByRole('status')).toHaveText(t('cancelled'));
        });
        await capture('cancelled', review);
        await review.scrollIntoViewIfNeeded();
        await expectStableLayout(root, actions, async () => {
          await review.click();
          await expect(report.getByRole('alert')).toHaveText(t('blocked'));
        });
        await expect(choose).toBeDisabled();
        await capture('blocked', report.getByRole('alert'));
        const issue = report.locator('article.blocked');
        await expect(issue).toContainText(t('issue_precision_required'));
        await issue.locator('summary').click();
        await expect(issue).toContainText('1001–2000 ms → 1000–2000 ms');
        await capture('timing', issue);
        await precision.selectOption('nearest');
        await expect(report).toHaveCount(0);
        await review.click();
        await expect(choose).toBeEnabled();
        const canonical = report
          .locator('article')
          .filter({ hasText: t('issue_canonical') });
        await canonical.locator('summary').click();
        await expect(canonical).toContainText(t('detail_canonical'));
        await capture('details', canonical);
        await expect(report).toContainText(t('issue_rounded'));
        await expect(report).toContainText(
          t('loss', {
            total: new Intl.NumberFormat(text.language).format(10000),
          }),
        );
        await expect(report).toContainText(
          'Style <b>opaque</b> is not portable',
        );
        await expect(report).toContainText('<img src=x onerror=alert(1)>');
        await expect(report.locator('img,b')).toHaveCount(0);
        const path = '/fixture/' + 'Été字幕'.repeat(12) + '.ass';
        await capture('choose', choose);
        const alert = report.getByRole('alert');
        async function failure(code: string, message: string) {
          await choose.scrollIntoViewIfNeeded();
          await expectStableLayout(
            root,
            header + ',section>button',
            async () => {
              await choose.click();
              await expect(host).toHaveAttribute('data-picker', 'open');
              await host.evaluate(
                (el, { path, code }) => {
                  el.dataset.path = path;
                  el.dataset.failure = code;
                  el.dispatchEvent(new Event('pick'));
                },
                { path, code },
              );
              await expect(host).toHaveAttribute('data-publishing', path);
              await host.evaluate((el) =>
                el.dispatchEvent(new Event('finish')),
              );
              await expect(choose).toBeEnabled();
              await expect(alert).toHaveText(message);
              await expect(alert).toHaveAttribute(
                'title',
                'IO /données/été.ass',
              );
              await expect(alert).toBeInViewport({ ratio: 1 });
              await expect(choose).toBeInViewport({ ratio: 1 });
            },
          );
          await capture(code);
        }
        for (const code of [
          'destination',
          'directory',
          'protected',
          'busy',
          'write',
        ] as const)
          await failure(code, t(code));
        await failure('extension', t('extension', { extension: 'ass' }));
        await failure('future', t('write'));
        await host.evaluate((el) => {
          delete el.dataset.path;
          delete el.dataset.failure;
          el.dataset.loseReceipt = 'yes';
        });
        await expectStableLayout(root, header + ',section>button', async () => {
          await choose.click();
          await expect(host).toHaveAttribute('data-picker', 'open');
          await expect(cancel).toBeDisabled();
          await host.evaluate((el) => el.dispatchEvent(new Event('pick')));
          await expect(choose).toBeEnabled();
          await choose.click();
          await expect(host).toHaveAttribute('data-picker', 'open');
          await host.evaluate((el, path) => {
            el.setAttribute('data-path', path);
            el.dispatchEvent(new Event('pick'));
          }, path);
          await expect(host).toHaveAttribute('data-publishing', path);
          await expect(root).toContainText(t('publishing'));
          await expect(cancel).toBeDisabled();
        });
        await capture('publishing');
        await host.evaluate((el) => el.dispatchEvent(new Event('finish')));
        await expect(alert).toHaveText(t('retry'));
        await expect(alert).toHaveAttribute('title', 'IO /données/été.ass');
        await expect(choose).toBeDisabled();
        await expect(cancel).toBeDisabled();
        await capture('uncertain');
        await host.evaluate((el) => {
          delete el.dataset.lost;
        });
        const receipt = root.getByRole('region', { name: t('exported') });
        await expect(receipt).toContainText(path);
        await expect(receipt).toBeInViewport();
        await capture('receipt', receipt);
        await cancel.click();
        await expect(host).toHaveAttribute('data-receipt', path);
      }
    });
  }
}
