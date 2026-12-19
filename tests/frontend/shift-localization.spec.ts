import { layoutLocales, localeText } from './locale-cases';
import { expect, test } from '@playwright/test';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized shift review ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto('/tests/frontend/batch-timing/?paged&language=' + query);
      const host = page.locator('#test');
      await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
      await host.dispatchEvent('open-shift');
      const dialog = page.locator('dialog.timing-review[open]');
      const body = dialog.locator('.review-content');
      const offset = dialog.locator('input[inputmode=numeric]');
      const scope = dialog.locator('select').first();
      const operation = dialog.locator('select').last();
      const changes = dialog.locator('.changes');
      const first = changes.locator('input').first();
      const apply = dialog.locator('.apply');
      const capture = async (key: string) => {
        await dialog.screenshot({ path: info.outputPath(key + '.png') });
        expect
          .soft(
            await dialog.evaluate((el) =>
              Math.max(
                ...[
                  el,
                  ...el.querySelectorAll('.review-content,footer,button,nav'),
                ].map((n) => n.scrollWidth - n.clientWidth),
              ),
            ),
            key,
          )
          .toBeLessThanOrEqual(1);
        for (const select of [scope, operation]) {
          const room = await select.evaluate((el: HTMLSelectElement) => {
            const ctx = document.createElement('canvas').getContext('2d')!;
            ctx.font = getComputedStyle(el).font;
            return (
              el.clientWidth -
              ctx.measureText(el.selectedOptions[0]!.text).width
            );
          });
          expect.soft(room, key).toBeGreaterThan(16);
        }
        await expect(apply).toBeInViewport({ ratio: 1 });
      };
      const top = async () => body.evaluate((el) => (el.scrollTop = 0));
      const bottom = async () =>
        body.evaluate((el) => (el.scrollTop = el.scrollHeight));
      await expect(apply).toContainText('104');
      await expect(offset).toBeFocused();
      await expect(scope).toHaveValue('following');
      if (language === 'fr') {
        await expect(dialog).toHaveAccessibleName(text.t('timing:title'));
        await expect(first).toHaveAccessibleName(
          text.t('timing:include', { number: 1 }),
        );
      }
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      await top();
      await capture('shift');
      await offset.fill('0');
      await expect(dialog.getByRole('alert')).toContainText('1');
      await expect(apply).toBeDisabled();
      await dialog.getByRole('alert').scrollIntoViewIfNeeded();
      await capture('invalid');
      await offset.fill('-120');
      await scope.selectOption('all');
      await expect(apply).toContainText('104');
      await expect(first).toBeChecked();
      await first.focus();
      const steady = async (count: number) => {
        await host.evaluate((el) => el.setAttribute('data-hold-page', 'true'));
        const reads = Number(await host.getAttribute('data-timing-reads'));
        await expectStableLayout(
          dialog,
          'footer button,.change:first-child input',
          async () => {
            await page.keyboard.press('Space');
            await expect(apply).toBeDisabled();
            await expect(changes).toHaveAttribute('aria-busy', 'true');
            await expect
              .poll(async () =>
                Number(await host.getAttribute('data-timing-reads')),
              )
              .toBeGreaterThan(reads);
            await expect(first).toBeFocused();
            await host.evaluate((el) => {
              el.removeAttribute('data-hold-page');
              el.dispatchEvent(new Event('release-page'));
            });
            await expect(apply).toContainText(String(count));
            await expect(apply).toBeEnabled();
            await expect(first).toBeFocused();
          },
        );
      };
      await steady(103);
      await expect(first).not.toBeChecked();
      const nav = dialog.locator('nav');
      await nav.locator('button').last().click();
      await expect(nav).toContainText('101–104 / 104');
      await bottom();
      await capture('last');
      await top();
      await page.addStyleTag({
        content:
          '.timing-review :is(button, label, select, input, small, p, span){font-size:16px!important}',
      });
      await scope.selectOption('playhead');
      await operation.selectOption('align');
      await expect(apply).toContainText('101');
      await expect(dialog.locator('.pending')).toContainText('00:00:05,015');
      await top();
      await capture('align-large');
      await first.focus();
      await steady(100);
      await first.scrollIntoViewIfNeeded();
      await capture('changes-large');
      await expectStableLayout(dialog, 'footer button', async () => {
        await scope.selectOption('selected');
        await expect(apply).toHaveText(
          text.t('timing:applyChanges', { count: 1 }),
        );
      });
      await top();
      await capture('one-large');
      await apply.click();
      await expect(dialog).toHaveCount(0);
      await expect(host).toHaveAttribute(
        'data-accepted-starts',
        /^\[5015,3000,/,
      );
      if (language === 'fr')
        await expect(page.locator('footer')).toContainText(
          text.t('timing:accepted'),
        );
    });
  }
}
