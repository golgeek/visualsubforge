import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'legacyImport');
  const format = new Intl.NumberFormat(text.language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized legacy import ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const dialog = page.getByRole('dialog', { name: t('title') });
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const report = dialog.getByRole('region', { name: t('region') });
      const receipt = dialog.getByRole('region', { name: t('created') });
      const review = button(t('review'));
      const create = button(t('create'));
      const close = button(t('close'));
      const locate = button(t('locateSubtitles'));
      const cues = (count: number) =>
        t('cues', { count, total: format.format(count), format: 'ASS' });
      for (const large of [false, true]) {
        await page.goto(
          '/tests/frontend/legacy-import/?preview&language=' +
            query +
            (large ? '&noPlayback' : ''),
        );
        if (large)
          await page.addStyleTag({
            content: 'dialog[open]{font-size:16px!important}',
          });
        await expect(close).toBeFocused();
        await page.evaluate(() => document.fonts.ready);
        const capture = async (key: string, anchor?: Locator) => {
          if (anchor)
            await anchor.evaluate((el) =>
              el.scrollIntoView({ block: 'start' }),
            );
          await expect(close).toBeInViewport({ ratio: 1 });
          expect(
            await dialog.evaluate((root) =>
              [
                root,
                ...root.querySelectorAll(
                  '.content,fieldset,button,header,article,dd,li,section',
                ),
              ]
                .filter((el) => el.scrollWidth > el.clientWidth + 1)
                .map((el) => el.tagName),
            ),
          ).toEqual([]);
          await dialog.screenshot({
            path: info.outputPath(key + (large ? '-large' : '') + '.png'),
          });
        };
        await expect(review).toBeDisabled();
        await button(t('choose')).click();
        await expect(review).toBeEnabled();
        await dialog.locator('.content').evaluate((el) => (el.scrollTop = 0));
        await capture('initial');
        const media = button(t('locateMedia'));
        const reset = button(t('resetMedia'));
        await media.scrollIntoViewIfNeeded();
        await expectStableLayout(
          dialog,
          'header, .choices button,.actions button',
          async () => {
            await media.click();
            await expect(reset).toBeEnabled();
            const path = dialog.locator('.reference .path').first();
            await expect(path).toContainText('/movie.mkv');
            expect(
              await path.evaluate((el) => {
                el.scrollTop = el.scrollHeight;
                return el.scrollTop > 0;
              }),
            ).toBe(true);
          },
        );
        await reset.click();
        await expect(reset).toBeDisabled();
        await review.scrollIntoViewIfNeeded();
        await expectStableLayout(
          dialog,
          'header, header button,.actions button',
          async () => {
            await review.click();
            await expect(report).toBeVisible();
          },
        );
        await expect(create).toBeDisabled();
        await expect(report).toContainText(cues(1));
        await expect(report.getByRole('alert')).toHaveCount(2);
        const unavailable = report.locator('article').last().getByRole('alert');
        await expect(unavailable).toHaveText(
          t('fileUnavailable', { detail: 'ENOENT • 字幕.ass' }),
        );
        await capture('missing', unavailable);

        // Return to the file controls before changing the source. Discarding
        // the old report also removes its scroll range.
        await dialog.locator('.content').evaluate((el) => (el.scrollTop = 0));
        await locate.scrollIntoViewIfNeeded();
        await expectStableLayout(
          dialog,
          'header, .choices button,.actions button',
          async () => {
            await locate.click();
            await expect(report).toHaveCount(0);
            await expect(dialog).toContainText('/new/字幕.ass');
          },
        );
        await expect(button(t('resetSubtitles'))).toBeEnabled();
        await review.click();
        await expect(create).toBeEnabled();
        await expect(report).toContainText(
          t('relocated', { field: 'SubtitlesFile' }),
        );
        await expect(report).toContainText(cues(12345));
        await expect(report).toContainText(
          t('position', {
            position: format.format(1501),
            start: format.format(1000),
            span: format.format(15000),
          }),
        );
        await expect(report).toContainText(
          t('line', { field: 'Dictionary', line: '8' }),
        );
        const defaults = report.getByText(
          t('defaults', { profile: text.t('profiles:defaultName') }),
          { exact: true },
        );
        await expect(defaults).toBeVisible();
        await capture('profile', defaults);
        await capture('paths', report);
        await capture(
          'details',
          report.getByText(cues(12345), { exact: true }),
        );
        const notices = report.getByRole('listitem');
        await expect(notices.first()).toContainText(t('dictionary'));
        await expect(notices.nth(1)).toContainText(t('intervalLabel'));
        await expect(notices.nth(1)).toContainText(t('interval'));
        await expect(notices.last()).toContainText(t('textPipe'));
        await expect(notices.last()).toContainText(
          '<img src=x onerror=alert(1)>',
        );
        await expect(report.locator('img')).toHaveCount(0);
        await capture('notice', notices.first());
        await capture('literal', notices.last());
        await capture('create', create);
        await create.click();
        await expect(receipt).toContainText('/new/Été.vsfproject');
        await expect(receipt).toBeInViewport();
        await capture('created', receipt);
        if (large) await capture('unavailable', receipt.locator('p').last());
        const open = button(t('open'));
        if (large) {
          await expect(open).toBeDisabled();
          await expect(receipt).toContainText(t('unavailable'));
          await page.keyboard.press('Escape');
        } else await open.click();
        await expect(page.locator('#test')).toHaveAttribute(
          'data-saved',
          JSON.stringify({
            path: '/new/Été.vsfproject',
            open: !large,
            publications: 1,
          }),
        );
        await page.goto(
          '/tests/frontend/legacy-import/?preview&failures&language=' + query,
        );
        if (large)
          await page.addStyleTag({
            content: 'dialog[open]{font-size:16px!important}',
          });
        await button(t('choose')).click();
        await locate.click();
        await review.click();
        const error = dialog.locator('.content > [role=alert]');
        await expect(error).toHaveText(
          t('duplicateKey', {
            field: '[visualsubsync] videosource',
            line: '3',
          }),
        );
        await expect(error).toBeInViewport();
        await expect(report).toHaveCount(0);
        await capture('duplicate', error);
        await review.click();
        await expect(create).toBeEnabled();
        await create.click();
        await expect(error).toHaveText(
          text.t('project:createExists', { path: '/new/Été.vsfproject' }),
        );
        await expect(error).toBeInViewport();
        await expect(create).toBeEnabled();
        await capture('occupied', error);
        await create.click();
        await expect(error).toHaveText(t('subtitlesChanged'));
        await expect(error).toBeInViewport();
        await expect(create).toBeDisabled();
        await capture('stale', error);
        await review.click();
        await expect(error).toHaveCount(0);
        await create.click();
        await expect(receipt).toContainText('/new/Été.vsfproject');
      }
    });
  }
}
