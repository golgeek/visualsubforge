import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout, waitForWorkspaceResize } from './stable-layout';

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'findings');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized shot evidence ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const strip = page.locator('.issue-strip');
      const launch = strip.locator('.explain');
      const dialog = page.locator('dialog[open]');
      const check = async (
        prefix: string,
        bounds: string,
        evidence: string,
        coverage: string,
      ) => {
        await expect(strip.locator('.detail span')).toContainText(bounds);
        const photo = async (name: string) => {
          await dialog.screenshot({
            path: info.outputPath(prefix + name + '.png'),
          });
          for (const button of await dialog.locator('footer button').all())
            await expect(button).toBeInViewport({ ratio: 1 });
          expect(
            await dialog.evaluate(
              (el) =>
                el.scrollHeight <= el.clientHeight + 1 &&
                [el, ...el.querySelectorAll('.content,button,ol,li,p')].every(
                  (e) => e.scrollWidth <= e.clientWidth + 1,
                ),
            ),
          ).toBe(true);
        };
        await launch.click();
        const first = dialog.locator('li').first();
        await expect(first).toContainText(bounds);
        await expect(first).toContainText(evidence);
        await expect(first).toContainText(coverage);
        const content = dialog.getByRole('region');
        await expect(content).toBeFocused();
        await photo('-start');
        await expectStableLayout(dialog, 'footer button', async () => {
          await first.evaluate((el) => el.scrollIntoView({ block: 'end' }));
          await photo('-end');
          if (prefix.startsWith('chain')) {
            const end = dialog.locator('li').nth(1);
            const times = new Intl.ListFormat(
              localeText(language).language,
            ).format(['00:00:11,950', '00:00:12,050']);
            await expect(end).toContainText(t('mergedEnd', { times }));
            await end.evaluate((el) => el.scrollIntoView({ block: 'end' }));
            await photo('-merged');
            await page.keyboard.press('End');
            await expect(
              dialog.locator('li').last().locator('p'),
            ).toBeInViewport();
            await page.keyboard.press('Tab');
            await page.keyboard.press('Tab');
            await expect(dialog.locator('footer button').last()).toBeFocused();
          }
        });
        await dialog.press('Escape');
        await expect(launch).toBeFocused();
      };
      const enlarge = async () => {
        await page.addStyleTag({
          content:
            '.editor :is(button,span,strong,select,small,label,input),.review-dock :is(button,select,span,summary,small),dialog[open] {font-size:16px!important}',
        });
      };
      await page.goto(
        '/tests/frontend/cue-editor/?inspector&noMedia&language=' + query,
      );
      const dock = page.locator('.review-dock');
      const row = dock.locator('.finding').first();
      const bounds = t('sceneWindow', { left: '137995', right: '138255' });
      const evidence = t('cutStart', { time: '00:02:18,125' });
      await expect(row).toContainText(bounds);
      await expect(row).toContainText(evidence);
      await row.locator('.primary').click();
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      for (const scale of ['normal', 'large']) {
        if (scale === 'large') await enlarge();
        const reason = row.locator('small').first();
        await reason.evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await expect(reason).toBeInViewport();
        expect(
          await row.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
        await dock.screenshot({
          path: info.outputPath('panel-' + scale + '.png'),
        });
        await check('cut-' + scale, bounds, evidence, t('checkedCuts'));
      }
      await page.goto(
        '/tests/frontend/cue-editor/?explanations&provisional&language=' +
          query,
      );
      // The table can move while the first quality result fills the editor.
      // Pending coverage is shared by all cues, so verify the clicked row too.
      await expect(strip.locator('.detail span')).toHaveText(/\S/);
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      await waitForWorkspaceResize(page);
      const cue = page.locator('[data-cue-id="35"]');
      await cue.click();
      await expect(cue).toHaveAttribute('aria-pressed', 'true');
      await expect(strip.locator('.pending')).toBeVisible();
      for (const scale of ['normal', 'large']) {
        if (scale === 'large') await enlarge();
        await strip.screenshot({
          path: info.outputPath('strip-' + scale + '.png'),
        });
        await check(
          'chain-' + scale,
          t('sceneWindow', { left: '8870', right: '9320' }),
          t('chainStart', {
            total: 20,
            first: '00:00:09,000',
            last: '00:00:09,190',
          }),
          t('provisionalCuts'),
        );
      }
    });
  }
}
