import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'exchange');
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`review import counts ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/version-comparison/?draftSafety&reviewDrafts&removalLanguage=' +
          (language === 'pseudo' ? 'en&pseudo' : language),
      );
      const host = page.locator('#test');
      const status = page.locator('main > footer .message');
      // Importing opens Changes. Settle that pane before measuring the
      // effect of new counts on the editor and workspace footers.
      await page.locator('button.comparison').click();
      await expect(
        page.locator('section[data-comment-pane] article').first(),
      ).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      for (const large of [false, true]) {
        if (large)
          await page.addStyleTag({
            content: 'main > footer .message{font-size:16px!important}',
          });
        for (const [added, resolved] of [
          [1, 0],
          [0, 1],
          [100000, 10000],
        ] as const) {
          await status.scrollIntoViewIfNeeded();
          await host.evaluate(
            (el, [added, resolved]) => {
              el.dataset.added = String(added);
              el.dataset.resolved = String(resolved);
              el.dispatchEvent(
                new CustomEvent('fixture-command', {
                  detail: 'openReviewPackage',
                }),
              );
            },
            [added, resolved] as const,
          );
          const keep = page
            .getByRole('dialog')
            .getByRole('button', { name: t('mine'), exact: true });
          await expect(keep).toBeVisible();
          await expectStableLayout(page.locator('main'), 'footer', async () => {
            await keep.click();
            await expect(status).toHaveText(
              t('importSummary', {
                added: t('addedMessages', { count: added }),
                resolved: t('resolvedThreads', { count: resolved }),
              }),
            );
          });
          await status.scrollIntoViewIfNeeded();
          await expect(status).toBeInViewport({ ratio: 0.99 });
          expect(
            await status.evaluate((el) =>
              Math.max(
                el.scrollWidth - el.clientWidth,
                el.scrollHeight - el.clientHeight,
              ),
            ),
          ).toBeLessThanOrEqual(1);
          await page.screenshot({
            path: info.outputPath(
              'messages-' + added + (large ? '-large' : '') + '.png',
            ),
          });
        }
      }
    });
    test(`localized exchange ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/exchange/?language=' +
          (language === 'pseudo' ? 'en&pseudo' : language),
      );
      const host = page.locator('#test');
      const dialog = page.getByRole('dialog');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const fixed = 'header button, h2, footer button';
      const prompt = async (mode: string) => {
        await host.evaluate(
          (el, detail) =>
            el.dispatchEvent(new CustomEvent('prompt', { detail })),
          mode,
        );
        await expect(
          button(t(mode === 'save' ? 'later' : 'cancel')),
        ).toBeFocused();
        await page.evaluate(() => document.fonts.ready);
      };
      const result = async (value: unknown) =>
        expect(host).toHaveAttribute('data-answer', JSON.stringify(value));
      await expect(host).toHaveAttribute('data-ready', 'true');
      for (const large of [false, true]) {
        if (large)
          await page.addStyleTag({
            content: 'dialog[open]{font-size:16px!important}',
          });
        const capture = async (name: string, anchor?: Locator) => {
          if (anchor)
            await anchor.evaluate(
              (el, end) => el.scrollIntoView({ block: end ? 'end' : 'start' }),
              name.endsWith('-end'),
            );
          for (const control of await dialog
            .locator('header button,footer button')
            .all())
            await expect(control).toBeInViewport({ ratio: 1 });
          expect(
            await dialog.evaluate((el) =>
              [el, ...el.querySelectorAll('section,h2,ul,li,label,button,p')]
                .filter((n) => n.scrollWidth > n.clientWidth + 1)
                .map((n) => n.textContent?.slice(0, 28)),
            ),
          ).toEqual([]);
          await dialog.screenshot({
            path: info.outputPath(name + (large ? '-large' : '') + '.png'),
          });
        };
        await prompt('save');
        await capture('save');
        await page.keyboard.press('Escape');
        await result('later');
        await prompt('swap');
        await expect(dialog).toContainText('Épisode–字幕'.repeat(9) + '.srt');
        await expect(dialog).not.toContainText('private');
        await capture('swap');
        await button(t('keep')).click();
        await result('keep');
        await prompt('sameFormat');
        await expect(dialog).toContainText(t('unnamed'));
        await expect(button(t('theirs'))).toBeEnabled();
        await capture('merge');
        await button(t('theirs')).click();
        await result('theirs');
        for (const mode of ['mismatch', 'webvtt']) {
          await prompt(mode);
          await expect(button(t('theirs'))).toBeDisabled();
          const other = mode === 'webvtt' ? 'WebVTT' : 'ASS';
          const warning = t('mismatch', { working: 'SRT', other });
          await expect(dialog).toContainText(warning);
          await expect(button(t('theirs'))).toHaveAttribute(
            'title',
            warning +
              (mode === 'mismatch' ? ' ' + t('convert', { other }) : ''),
          );
          await capture(mode);
          if (width === 400)
            await capture(mode + '-end', dialog.locator('p').last());
          await button(t('open')).click();
          await result('open');
        }
        await prompt('complete');
        await capture('complete');
        await button(t('continue')).click();
        await result({ kind: 'export', author: 'Élodie' });
        await prompt('single');
        await expect(dialog).toContainText(
          t('checked', { count: 1, checked: '0', total: '1' }),
        );
        await capture('single');
        await button(t('review', { count: 1, total: '1' })).click();
        await result('review');
        await prompt('report');
        const list = dialog.getByRole('list', { name: t('unchecked') });
        await expect(list.getByRole('listitem')).toHaveCount(40);
        await expect(list.getByRole('listitem').first()).toContainText(
          t('removed', { number: '2' }),
        );
        await capture('report');
        const next = button(t('next'));
        await next.scrollIntoViewIfNeeded();
        await expectStableLayout(dialog, fixed + ',.pages button', async () => {
          await next.click();
          await expect(list.getByRole('listitem')).toHaveCount(1);
          await expect(next).toBeDisabled();
        });
        await capture('last', list);
        const send = button(t('anyway'));
        const input = dialog.getByRole('textbox', { name: t('name') });
        await expect(send).toBeDisabled();
        await input.fill(' Élodie ');
        await expect(send).toBeEnabled();
        await expect(
          dialog.getByText(t('reportIncludes'), { exact: true }),
        ).toBeVisible();
        await capture('name', input);
        const readable = dialog.getByRole('checkbox', { name: t('readable') });
        await readable.scrollIntoViewIfNeeded();
        await expectStableLayout(dialog, fixed + ',.readable', async () => {
          await readable.check();
          await expect(
            dialog.getByText(t('readableHelp'), { exact: true }),
          ).toBeVisible();
          await expect(input).toHaveCount(0);
          await readable.uncheck();
          await expect(input).toHaveValue(' Élodie ');
        });
        await input.clear();
        await expect(send).toBeDisabled();
        await readable.check();
        await capture('readable', readable);
        await send.click();
        await result({ kind: 'readable', author: '' });
      }
    });
  }
}
