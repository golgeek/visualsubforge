import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';
import { expectStableUnderPointer } from './stable-under-pointer';

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`statistics recovery ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const t = text.getFixedT(null, 'statistics');
      const host = page.locator('#test');
      const dock = host.locator('.review-dock');
      const panel = dock.locator('.statistics');
      const report = panel.getByRole('table', { name: t('metrics') });
      const alert = panel.getByRole('alert');
      const retry = panel.getByRole('button', { name: t('retry') });
      const next = panel.getByRole('button', { name: t('next') });
      const nav = panel.locator('nav');
      const failure = nav.locator('.page-error');
      for (const size of ['normal', 'large']) {
        for (const trial of ['scope', 'worker']) {
          await page.goto(
            '/tests/frontend/statistics/?language=' +
              query +
              '&failure=' +
              trial,
          );
          if (size === 'large')
            await page.addStyleTag({
              content:
                '.review-dock :is(button,select,span,td,th,p,summary,label,small,li,strong) {font-size:16px!important}',
            });
          await expect(alert).toHaveText(
            t(trial === 'scope' ? 'scopeChanged' : 'failed'),
          );
          await expect(alert).toHaveAttribute(
            'title',
            trial === 'scope'
              ? 'Excluded cue numbers must be within the selected scope'
              : 'Worker failed • Été <b>東京</b>',
          );
          await expect(report).toHaveCount(0);
          await page.evaluate(() => document.fonts.ready);
          await retry.evaluate((el) => el.scrollIntoView({ block: 'start' }));
          await dock.scrollIntoViewIfNeeded();
          await retry.focus();
          if (trial === 'scope') {
            await expectStableLayout(panel, '.retry', async () => {
              await expect(host).toHaveAttribute('data-attempts', '3');
              await expect(retry).toBeFocused();
              await expect(retry).toBeEnabled();
            });
          }
          await expect(alert).toBeInViewport({ ratio: 0.99 });
          await expect(retry).toBeInViewport({ ratio: 0.99 });
          await dock.screenshot({
            path: info.outputPath(trial + '-' + size + '.png'),
          });
          expect(
            await panel.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
          await host.dispatchEvent('resolve');
          await retry.click();
          await expect(report).toBeVisible();
          await expect(alert).toHaveCount(0);
        }
        await nav.evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await dock.scrollIntoViewIfNeeded();
        await next.focus();
        await expect(next).toBeInViewport({ ratio: 0.99 });
        await host.evaluate((el) => el.setAttribute('data-refuse', ''));
        await expectStableLayout(
          dock,
          'header button,.scope select,.statistics nav button',
          async () => {
            await next.press('Enter');
            await expect(failure).toBeVisible();
            await expect(failure).toHaveText(t('pageFailed'));
            await expect(failure).toHaveAttribute(
              'title',
              'Failed to read page 2',
            );
            await expect(next).toBeFocused();
            expect(
              await nav.evaluate((el) => el.scrollWidth - el.clientWidth),
            ).toBeLessThanOrEqual(1);
            await dock.screenshot({
              path: info.outputPath('page-' + size + '.png'),
            });
            await host.evaluate((el) => el.removeAttribute('data-refuse'));
            await next.press('Enter');
            await expect(failure).toBeHidden();
            await expect(nav).toContainText(
              text.t('findings:page', { first: 101, last: 200, total: 205 }),
            );
            await expect(next).toBeFocused();
          },
        );
      }
    });
    test(`localized statistics ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto('/tests/frontend/statistics/?language=' + query);
      const profileName = text.t('profiles:subset', { code: 'SW4 US FR' });
      const notes = (
        ['strict', 'cuts', 'legacy', 'consecutive', 'pixels'] as const
      ).map((key) => text.t(`profiles:${key}`));
      const host = page.locator('#test');
      const dock = page.locator('.review-dock');
      const panel = dock.locator('.statistics');
      const metrics = panel.getByRole('table', {
        name: text.t('statistics:metrics'),
      });
      const distribution = panel.getByRole('table', {
        name: text.t('statistics:distribution'),
      });
      const nav = panel.locator('nav');
      const next = nav.getByRole('button', { name: text.t('statistics:next') });
      const list = panel.locator('.findings');
      const link = metrics.locator('[data-nav-key=duration-minimum-2]');
      await expect(metrics).toBeVisible();
      await expect(panel).toHaveAccessibleName(text.t('statistics:title'));
      await expect(link).toHaveAttribute(
        'title',
        text.t('statistics:go', { number: 2 }),
      );
      await expect(metrics.locator('tbody tr')).toHaveCount(6);
      await expect(distribution.locator('tbody tr')).toHaveCount(9);
      await expect(metrics.locator('tbody tr').first()).toContainText(
        new Intl.NumberFormat(text.language, {
          maximumFractionDigits: 3,
        }).format(1633.333333),
      );
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      const capture = async (key: string, target?: Locator) => {
        if (target)
          await target.evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await dock.scrollIntoViewIfNeeded();
        await dock.screenshot({ path: info.outputPath(key + '.png') });
        const overflow = await dock.evaluate((el) =>
          [
            el,
            ...el.querySelectorAll(
              'header,nav,button,select,.statistics,table,th,td,.finding,details,.review-options',
            ),
          ]
            .filter((e) => e.scrollWidth > e.clientWidth + 1)
            .slice(0, 4)
            .map((e) => [
              e.tagName,
              e.className,
              e.scrollWidth - e.clientWidth,
            ]),
        );
        expect.soft(overflow, key).toEqual([]);
      };
      const profile = panel.locator('strong').filter({ hasText: profileName });
      const limits = panel.locator('details li');
      await expect(profile).toHaveText(profileName);
      await capture('initial');
      await capture('profile', profile);
      await capture('metrics', metrics);
      await expectStableUnderPointer(
        page,
        link,
        () => link.click(),
        async () => {
          await expect(link).toBeFocused();
          await expect(panel).toBeVisible();
        },
      );
      await capture('rates', distribution);
      await panel.locator('summary').click();
      await expect(limits).toHaveText(notes);
      await capture('coverage', panel.locator('details'));
      await capture('limits', limits.first());
      await capture('width', limits.last());
      const first = list.locator('.finding').first();
      await expect(first).toContainText(
        text.t('findings:minimumRs', { value: 5 }),
      );
      await expect(first.locator('small')).toHaveText(
        text.t('findings:why_rs_low'),
      );
      const scene = list
        .locator('.finding')
        .filter({ hasText: '00:00:04,000' })
        .first();
      await expect(scene).toContainText(
        text.t('findings:sceneWindow', { left: '3870', right: '4130' }),
      );
      await expect(scene).toContainText(
        text.t('findings:cutStart', { time: '00:00:04,000' }),
      );
      await expect(scene).toContainText(text.t('findings:checkedCuts'));
      await capture('outliers', list);
      await capture('cut', scene);
      await page.addStyleTag({
        content:
          '.review-dock :is(button,select,span,td,th,p,summary,label,small,li,strong) {font-size:16px!important}',
      });
      await capture('profile-large', profile);
      await capture('limits-large', limits.first());
      await capture('width-large', limits.last());
      await capture('large', metrics);
      await capture('large-rates', distribution);
      await capture('outliers-large', first);
      await capture('cut-large', scene);
      await capture('cut-note', scene.locator('small'));
      await capture('paging', nav);
      await host.evaluate((el) => el.setAttribute('data-delay', ''));
      await expectStableLayout(
        dock,
        'header button,.scope select,.statistics nav button',
        async () => {
          await expectStableUnderPointer(
            page,
            next,
            () => next.click(),
            async () => {
              await expect(host).toHaveAttribute('data-reading', '');
              await expect(list).toHaveAttribute('aria-busy', 'true');
              await expect(next).toBeFocused();
              await capture('pending');
              await host.dispatchEvent('resume');
              await expect(nav).toContainText(
                text.t('findings:page', { first: 101, last: 200, total: 205 }),
              );
              await expect(next).toBeFocused();
            },
          );
        },
      );
      await capture('settled');
      await next.press('Enter');
      await expect(next).toBeDisabled();
      await expect(list.locator('.finding')).toHaveCount(5);
      await capture('last');
      await panel
        .getByRole('button', { name: text.t('statistics:back') })
        .click();
      await expect(
        nav.getByRole('button', { name: text.t('statistics:previous') }),
      ).toBeFocused();
    });
  }
}
