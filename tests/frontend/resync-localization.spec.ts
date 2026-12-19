import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'resync');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized resync ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const root = page.getByRole('dialog', { name: t('title') });
      const button = (name: string) =>
        root.getByRole('button', { name, exact: true });
      const choose = button(t('choose'));
      const analyze = button(t('analyze'));
      const again = button(t('again'));
      const accept = button(t('accept'));
      const status = root.getByRole('status');
      const region = (name: string) =>
        root.getByRole('region', { name, exact: true });
      const timings = region(t('cueDetails'));
      const sections = region(t('sectionDetails'));
      const fixed = 'h2,.footer button';
      for (const large of [false, true]) {
        await page.goto(
          '/tests/frontend/resync/?language=' + query + (large ? '&vtt' : ''),
        );
        if (large)
          await page.addStyleTag({
            content: 'dialog[open]{font-size:16px!important}',
          });
        await expect(choose).toBeFocused();
        await page.evaluate(() => document.fonts.ready);
        const capture = async (name: string, anchor?: Locator) => {
          if (anchor)
            await anchor.evaluate((el) =>
              el.scrollIntoView({ block: 'start' }),
            );
          for (const action of await root.locator('.footer button').all())
            await expect(action).toBeInViewport({ ratio: 1 });
          expect(
            await root.evaluate((el) =>
              [el, ...el.querySelectorAll('.content,h2,button,nav,th,td')]
                .filter((n) => n.scrollWidth > n.clientWidth + 1)
                .map((n) => n.textContent?.slice(0, 45)),
            ),
          ).toEqual([]);
          await root.screenshot({
            path: info.outputPath(name + (large ? '-large' : '') + '.png'),
          });
        };
        await expect(analyze).toBeDisabled();
        await choose.scrollIntoViewIfNeeded();
        await expect(choose).toBeInViewport({ ratio: 1 });
        await capture('source');
        await capture('draft', region(t('draft')));
        await button(t('applyDraft')).click();
        await expect(region(t('draft'))).toHaveCount(0);
        await choose.scrollIntoViewIfNeeded();
        await expectStableLayout(
          root,
          fixed + ',.source button,.start button',
          async () => {
            await choose.click();
            await expect(analyze).toBeEnabled();
            await expect(root).toContainText('/source.mkv');
          },
        );
        await analyze.scrollIntoViewIfNeeded();
        await expectStableLayout(root, fixed + ',.start button', async () => {
          await analyze.click();
          await expect(status).toHaveText(t('match'));
          await host.evaluate((el) =>
            el.setAttribute('data-stage', 'targetCuts'),
          );
          await expect(status).toHaveText(t('targetCuts'));
        });
        await capture('progress', root.locator('.start'));
        await button(t('cancel')).click();
        await expect(status).toHaveText(t('cancelled'));
        await expect(accept).toBeDisabled();
        await again.click();
        await expect(timings).toContainText(
          t(large ? 'vttReview' : 'timedEffectsNeedReview'),
        );
        await expect(root).toContainText(t(large ? 'vtt' : 'timed'));
        await expect(accept).toBeDisabled();
        await expect(status).toContainText(
          t('mapped', { count: 205, mapped: '204', total: '205' }),
        );
        await expect(sections).toContainText(
          new Intl.NumberFormat(text.language, {
            minimumFractionDigits: 6,
          }).format(1) + '×',
        );
        await capture('review', status);
        await capture('sections', sections);
        await timings.evaluate((el) => (el.scrollLeft = el.scrollWidth));
        await capture('issue', timings);
        await again.click();
        await expect(accept).toBeEnabled();
        await expect(timings).toContainText('Été — 字幕');
        await expect(timings).toContainText('00:00:01,500');
        const next = button(t('nextCues'));
        await next.scrollIntoViewIfNeeded();
        await expectStableLayout(root, fixed + ',nav button', async () => {
          await next.click();
          await expect(root).toContainText(
            t('range', { first: '101', last: '200', total: '205' }),
          );
        });
        await capture('pages', root.locator('nav'));
        await next.scrollIntoViewIfNeeded();
        await expectStableLayout(root, fixed + ',nav button', async () => {
          await next.click();
          await expect(timings.getByRole('row')).toHaveCount(6);
          await expect(next).toBeDisabled();
        });
        await capture('last', timings);
        await accept.click();
        await expect(root).toHaveCount(0);
        await expect(host).toHaveAttribute(
          'data-accepted',
          JSON.stringify({
            count: 205,
            start: 1500,
            text: 'Été — 字幕',
            protected: true,
          }),
        );
        await expect(page.locator('footer')).toContainText(t('accepted'));
      }
    });
  }
}
