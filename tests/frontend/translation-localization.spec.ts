import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const ui = localeText(language);
  const t = ui.getFixedT(null, 'translation');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized reference ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const url =
        '/tests/frontend/projects/?referenceTrial=translation&delaySelection&largeReference&language=' +
        query;
      const panel = page.getByRole('region', { name: t('title') });
      const button = (name: string) =>
        panel.getByRole('button', { name, exact: true });
      const status = panel.locator('.summary [role=status]');
      const rows = panel.getByRole('group', { name: t('list') });
      const first = rows.locator('button').first();
      const firstText = first.locator('span[lang]');
      const second = rows.locator('button').nth(1);
      const selected = panel.getByRole('region', { name: t('selected') });
      const options = button(t('options'));
      const offset = panel.getByRole('textbox', { name: t('offsetField') });
      const raw = panel.getByRole('checkbox', { name: t('raw') });
      const capture = async (name: string, focus?: Locator) => {
        if (focus) await focus.scrollIntoViewIfNeeded();
        expect(
          await panel.evaluate((el) =>
            [
              el,
              ...el.querySelectorAll(
                'header,.actions,.summary,button,.reference-rows,.settings,pre',
              ),
            ]
              .filter((n) => n.scrollWidth > n.clientWidth + 1)
              .map((n) => [n.className, n.textContent?.slice(0, 60)]),
          ),
        ).toEqual([]);
        await panel.screenshot({ path: info.outputPath(name + '.png') });
      };
      for (const enlarged of [false, true]) {
        const key = enlarged ? '-large' : '';
        await page.goto(url);
        if (enlarged)
          await page.addStyleTag({
            content:
              '.translation,.translation :is(button,input,select,label,span,strong,.summary,p,pre,h3,h4) {font-size:16px!important}',
          });
        const attach = button(t('attach'));
        await expect(attach).toBeEnabled();
        await page.evaluate(() => document.fonts.ready);
        await capture('start' + key, attach);
        await attach.click();
        await expect(status).toHaveText(t('matchingCount', { count: 2 }));
        await expect(firstText).toHaveText('Été 世界');
        await expect(
          panel.getByText(t('offset', { value: '-1500' })),
        ).toBeVisible();
        await expect(panel.locator('.source')).toHaveAttribute(
          'title',
          /original\.srt$/,
        );
        if (width === 1100 && !enlarged)
          await expect(firstText).toBeInViewport({ ratio: 1 });
        await capture('matches' + key, firstText);
        await second.scrollIntoViewIfNeeded();
        await second.focus();
        const fixed =
          'header,header button,select,.summary,.reference-rows,.reference-rows button:first-child';
        await expectStableLayout(panel, fixed, async () => {
          await second.press('Enter');
          await expect(status).toHaveText(t('reading'));
          await expect(button(t('cancel'))).toBeEnabled();
          await capture('pending' + key);
          await page.evaluate(() =>
            window.dispatchEvent(new Event('vsf-test-release-selection')),
          );
          await expect(selected).toHaveText(/Reference 2/);
          await expect(status).toHaveText(t('matchingCount', { count: 2 }));
        });
        const limit = selected.getByText(t('tooLong', { limit: 64 }));
        await expect(limit).toBeVisible();
        await capture('limit' + key, limit);
        await first.press('Enter');
        await expect(selected).toContainText(t('layout'));
        const markup = selected.getByText(
          ui.t('findings:markup_unsupportedHtml'),
        );
        await expect(markup).toBeVisible();
        await capture('markup' + key, markup);
        await expect(selected.locator('pre').first()).toHaveText('Été 世界');
        await capture('reading' + key, selected.locator('pre').first());
        await raw.check();
        await expect(firstText).toContainText('<i>Été 世界</i><img');
        await expect(panel.locator('img')).toHaveCount(0);
        await capture('raw' + key, firstText);
        await raw.uncheck();
        const headerControls = () =>
          panel.locator('header button').evaluateAll((buttons) =>
            buttons.map((button) => {
              const { offsetTop, offsetLeft } = button as HTMLElement;
              return [offsetTop, offsetLeft];
            }),
          );
        const beforeOffset = await headerControls();
        await options.click();
        await offset.fill('1.5');
        await offset.press('Enter');
        await expect(panel.getByRole('alert')).toHaveText(t('wholeNumber'));
        await capture('invalid' + key, panel.getByRole('alert'));
        await capture('settings' + key, button(t('refresh')));
        await offset.fill('+25');
        await offset.press('Enter');
        await expect(
          panel.getByText(t('offset', { value: '+25' })),
        ).toBeVisible();
        await expect(status).toHaveText(t('matchingCount', { count: 2 }));
        expect(await headerControls()).toEqual(beforeOffset);
        await expectStableLayout(panel, fixed, async () => {
          await page
            .getByLabel(ui.t('editor:cueStart'), { exact: true })
            .evaluate((el) => {
              // Keep the draft pending even if capturing takes longer than auto-commit.
              (el as HTMLInputElement).value = '00:00:';
              el.dispatchEvent(new Event('input', { bubbles: true }));
            });
          await expect(status).toHaveText(t('draft'));
        });
        await capture('draft' + key, status);
        await expect(status).toHaveText(t('draft'));
        await panel
          .getByRole('combobox', { name: t('view') })
          .selectOption({ label: t('browse') });
        await expect(status).toHaveText(t('referenceCount', { count: 201 }));
        await button(t('next')).click();
        await expect(first).toContainText('Reference 101');
        await capture('paging' + key, button(t('previous')));
        await page.goto(url);
        if (enlarged)
          await page.addStyleTag({
            content:
              '.translation,.translation :is(button,input,select,label,span,strong,.summary,p,pre,h3,h4) {font-size:16px!important}',
          });
        await attach.click();
        await second.press('Enter');
        await expect(status).toHaveText(t('reading'));
        await page.evaluate(() =>
          window.dispatchEvent(new Event('vsf-test-fail-selection')),
        );
        const failure = panel.getByRole('alert');
        await expect(failure).toContainText(t('queryFailed'));
        await expect(failure.locator('span')).toHaveAttribute(
          'title',
          'Cannot read reference cue',
        );
        await expect(selected).toHaveCount(0);
        const retry = button(t('retry'));
        await capture('retry' + key, retry);
        await expect(retry).toBeInViewport({ ratio: 0.99 });
        await retry.click();
        await expect(failure).toHaveCount(0);
        await expect(selected).toContainText('Reference 2');
        await options.click();
        await page.evaluate(() => {
          document.body.dataset.badReference = '1';
          document.body.dataset.rejectOffset = '1';
        });
        await button(t('replace')).click();
        await expect(failure).toContainText(t('loadFailed'));
        await expect(failure.locator('span')).toHaveAttribute(
          'title',
          'Invalid reference file',
        );
        await capture('load' + key, failure);
        await expect(panel.locator('.source')).toHaveAttribute(
          'title',
          /original\.srt$/,
        );
        await offset.fill('+20');
        await offset.press('Enter');
        await expect(failure).toContainText(t('updateFailed'));
        await expect(failure.locator('span')).toHaveAttribute(
          'title',
          'EIO • référence 世界.srt',
        );
        await expect(button(t('apply'))).toBeFocused();
        await capture('update' + key, failure);
        await expect(offset).toHaveValue('+20');
        await expect(
          panel.getByText(t('offset', { value: '-1500' })),
        ).toBeVisible();
      }
    });
  }
}
