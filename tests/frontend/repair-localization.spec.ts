import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized timing repair ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/scene-quality/?policy&language=' + query,
      );
      const dock = page.locator('.review-dock');
      const host = page.locator('#test');
      const apply = dock.locator('.apply');
      const policy = dock.locator('.policy-button');
      const scroll = dock.locator('.timing-review .scroll');
      const gap = dock.locator('.rules input').first();
      const spacing = dock.locator('.switch input').last();
      const capture = async (key: string, target?: Locator) => {
        if (target)
          await target.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        else await scroll.evaluate((el) => (el.scrollTop = 0));
        await dock.scrollIntoViewIfNeeded();
        await dock.screenshot({ path: info.outputPath(key + '.png') });
        const dimensions = await dock.evaluate((root) => {
          const view = root.querySelector('.timing-review .scroll')!;
          return {
            height: view.clientHeight,
            overflows: [
              root,
              ...root.querySelectorAll(
                'header,nav,.timing-review,.scroll,.policy,.rules,.change,.manual,button,footer,.preview-status',
              ),
            ]
              .filter((el) => el.scrollWidth > el.clientWidth + 1)
              .map(
                (el) => el.className + ' ' + (el.scrollWidth - el.clientWidth),
              ),
          };
        });
        expect.soft(dimensions.overflows, key).toEqual([]);
        expect.soft(dimensions.height, key).toBeGreaterThanOrEqual(64);
        await expect.soft(apply).toBeInViewport({ ratio: 1 });
        if (target) {
          const visible = await target.evaluate((el) => {
            const r = el.getBoundingClientRect();
            const view = el.closest('.scroll')!.getBoundingClientRect();
            return r.top >= view.top - 1 && r.bottom <= view.bottom + 1;
          });
          expect.soft(visible, key).toBeTruthy();
        }
      };
      await expect(apply).toBeEnabled();
      await expect(dock).toHaveAccessibleName(text.t('repair:panel'));
      await expect(apply).toHaveText(
        text.t('timing:applyChanges', { count: 2 }),
      );
      await expect(dock.locator('.scope select')).toHaveAccessibleName(
        text.t('timing:scopeLabel'),
      );
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      await capture('initial');
      await policy.click();
      await capture('policy', spacing);
      await spacing.check();
      await expect(apply).toBeEnabled();
      await dock.locator('.policy select').selectOption('nearest');
      await expect(apply).toBeEnabled();
      await capture('edges', dock.locator('.policy select'));
      await policy.click();
      const detail = dock.locator('.change .detail').first();
      await detail.click();
      await capture('times', detail);
      await page.addStyleTag({
        content:
          '.review-dock :is(button, label, small, select, p, .number, .preview-status, .policy span) {font-size: 16px !important}',
      });
      await capture('large');
      await gap.focus();
      await capture('rules-large', gap);
      await host.evaluate((el) => el.setAttribute('data-hold-reply', 'start'));
      await expectStableLayout(
        dock,
        'header button,.apply,.rules input',
        async () => {
          await gap.press('Space');
          await expect(host).toHaveAttribute('data-held-reply', 'start');
          await expect(apply).toBeDisabled();
          await expect(dock.locator('.results')).toHaveAttribute(
            'aria-busy',
            'true',
          );
          await expect(gap).toBeFocused();
          await dock.screenshot({ path: info.outputPath('updating.png') });
          await host.dispatchEvent('release-timing-reply');
          await expect(apply).toBeEnabled();
          await expect(gap).toBeFocused();
        },
      );
      await capture('protected', gap);
      await host.evaluate((el) => el.setAttribute('data-fail-start', '1'));
      await gap.check();
      await expect(dock.getByRole('alert')).toContainText(
        'Injected preview failure',
      );
      const retry = dock.locator('.preview-status button');
      await expect(retry).toHaveAccessibleName(text.t('timing:retry'));
      await capture('error');
      await host.evaluate((el) => el.removeAttribute('data-fail-start'));
      await retry.click();
      await expect(apply).toBeEnabled();
      await dock.locator('[data-nav-key=back-to-issues]').click();
      await expect(dock.locator('[data-review-timing]')).toBeFocused();
    });
  }
}
