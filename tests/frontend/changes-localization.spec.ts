import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'changes');
  const kind = text.getFixedT(null, 'exchange');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`review file failures ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/version-comparison/?draftSafety&reviewDrafts&removalLanguage=' +
          query,
      );
      const host = page.locator('#test');
      const status = page.locator('main > footer .message');
      const detail = 'EIO • Élodie 東京.srt';
      await expect(page.locator('button.comparison')).toBeVisible();
      await page.evaluate(() => document.fonts.ready);
      for (const large of [false, true]) {
        if (large)
          await page.addStyleTag({
            content: 'main > footer .message{font-size:16px!important}',
          });
        for (const [command, action, cause, key] of [
          ['compareOriginal', 'inspect', { kind: 'sameFile' }, 'sameFile'],
          [
            'compareOriginal',
            'attach',
            { kind: 'future', detail },
            'openFailed',
          ],
          ['openReviewPackage', 'inspectPackage', detail, 'packageFailed'],
          [
            'startReview',
            'start',
            { kind: 'wrongExtension', detail },
            'wrongExtension',
          ],
          [
            'startReview',
            'start',
            { kind: 'originalChanged' },
            'originalChanged',
          ],
          ['startReview', 'start', detail, 'startFailed'],
          ['exportReviewPackage', 'export', detail, 'exportFailed'],
          ['endReview', 'detach', detail, 'editFailed'],
        ] as const) {
          await expect(page.locator('main')).toHaveAttribute(
            'aria-busy',
            'false',
          );
          await status.scrollIntoViewIfNeeded();
          await expectStableLayout(page.locator('main'), 'footer', async () => {
            await host.evaluate(
              (el, { action, command, cause }) => {
                el.dataset.rejectReview = action;
                el.dataset.reviewFailure = JSON.stringify(cause);
                el.dispatchEvent(
                  new CustomEvent('fixture-command', { detail: command }),
                );
              },
              { action, command, cause },
            );
            if (action === 'export') {
              const dialog = page.locator('dialog[open]');
              await expect(dialog).toBeVisible();
              const name = dialog.locator('.name input');
              if (await name.count()) await name.fill('Sam');
              await dialog
                .getByRole('button', { name: kind('anyway'), exact: true })
                .or(
                  dialog.getByRole('button', {
                    name: kind('continue'),
                    exact: true,
                  }),
                )
                .click();
            }
            await expect(status).toHaveText(t(key));
          });
          if (typeof cause === 'string' || 'detail' in cause)
            await expect(status).toHaveAttribute('title', detail);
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
            path: info.outputPath(key + (large ? '-large' : '') + '.png'),
          });
          await expect(page.locator('button.comparison')).toBeVisible();
        }
      }
    });
    test(`localized changes ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const panel = page.getByRole('region', { name: t('title'), exact: true });
      const host = page.locator('#test');
      const button = (name: string) =>
        panel.getByRole('button', { name, exact: true });
      const overview = panel.locator('.overview');
      const nav = panel.getByRole('navigation', { name: t('filters') });
      const block = panel.locator('.block-card');
      const open = async (mode: string) => {
        await page.goto(
          '/tests/frontend/version-comparison/?draftSafety&reviewLayout=' +
            mode +
            '&removalLanguage=' +
            query,
        );
        await page.locator('button.comparison').click();
        await expect(overview).toBeVisible();
        await expect(panel).toHaveAttribute('aria-busy', 'false');
        await page.evaluate(() => document.fonts.ready);
      };
      for (const large of [false, true]) {
        const capture = async (
          name: string,
          anchor: Locator,
          align: 'start' | 'end' = 'start',
          region = panel,
        ) => {
          await anchor.evaluate(
            (el, block) => el.scrollIntoView({ block }),
            align,
          );
          await expect
            .poll(() =>
              region.evaluate((el) => el.scrollWidth - el.clientWidth),
            )
            .toBeLessThanOrEqual(1);
          await region.screenshot({
            path: info.outputPath(name + (large ? '-large' : '') + '.png'),
          });
        };
        const load = async (mode: string) => {
          await open(mode);
          if (large)
            await page.addStyleTag({
              content:
                '[data-comment-pane], [data-comment-pane] :is(p,button,summary,span,label,b,small,input,details,footer){font-size:16px!important}',
            });
        };
        await load('base');
        await expect(overview).toContainText(t('count', { count: 5 }));
        await expect(block).toContainText('+0.400 s');
        await capture('overview', overview);
        await overview.locator('summary').click();
        const options = overview.locator('details');
        await expect(options).toContainText(
          new Intl.NumberFormat(text.language).format(80.5),
        );
        await expect(options.getByLabel(t('tolerance'))).toHaveValue('1');
        await capture('options', options);
        await capture('flags', options, 'end');
        await overview.locator('summary').click();
        await capture('shift', block);
        const expand = button(t('expand'));
        await expand.focus();
        await expand.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await expectStableLayout(block, 'button', async () => {
          await expand.press('Enter');
          await expect(button(t('collapse'))).toBeFocused();
          await expect(panel).toHaveAttribute('aria-busy', 'false');
        });
        await capture('expanded', block);
        await capture('offset', panel.locator('article footer').first(), 'end');
        await expect(panel.locator('article footer').first()).toContainText(
          t('in', { delta: '+0.400 s' }),
        );
        const split = button(t('select', { kind: kind('kind_split') }));
        await split.click();
        const editor = page.locator('.original[data-comment-pane]');
        await expect(editor.locator('.compare')).toBeVisible();
        await expect(editor).toContainText('Part A');
        await expect(editor).toContainText(text.t('measurements:too_fast'));
        await expect(editor).toContainText(t('unrated'));
        await capture('detail', editor.locator('.compare'), 'start', editor);
        await capture('rating', editor.locator('.compare'), 'end', editor);
        const bulk = panel.locator(':scope > button').first();
        await capture('report', button(t('export')), 'end');
        const added = nav.getByRole('button', {
          name: kind('kind_added'),
          exact: true,
        });
        await host.evaluate((el) => {
          el.dataset.rejectFilter = 'added';
        });
        await added.focus();
        await added.evaluate((el) =>
          el.scrollIntoView({ block: 'center', inline: 'center' }),
        );
        await expectStableLayout(
          panel,
          '.overview, .filters, nav button',
          async () => {
            await added.press('Enter');
            const alert = panel.getByRole('alert');
            await expect(alert).toHaveText(t('unavailable'));
            await expect(alert).toHaveAttribute(
              'title',
              'Comparison page read failed',
            );
            await expect(added).toBeFocused();
            await expect(bulk).toBeDisabled();
          },
        );
        await capture('unavailable', overview);
        await host.evaluate((el) => {
          delete el.dataset.rejectFilter;
        });
        await nav.getByRole('button', { name: t('all'), exact: true }).click();
        await expect(panel.getByRole('alert')).toHaveCount(0);
        await expect(bulk).toBeEnabled();
        await host.evaluate((el) => {
          el.dataset.holdFilter = 'added';
        });
        await added.focus();
        await added.evaluate((el) =>
          el.scrollIntoView({ block: 'center', inline: 'center' }),
        );
        await expectStableLayout(
          panel,
          '.filters, .drafts, nav button',
          async () => {
            await added.press('Enter');
            await expect(host).toHaveAttribute('data-waiting-filter', 'added');
            await expect(bulk).toBeDisabled();
            await host.dispatchEvent('release-added');
            await expect(panel).toHaveAttribute('aria-busy', 'false');
            await expect(panel.getByRole('article')).toHaveCount(0);
            await expect(added).toBeFocused();
          },
        );
        await expect(bulk).toHaveText(
          t('revertFiltered', { count: 0, filter: kind('kind_added') }),
        );
        await capture('filtered', nav);
        await load('mixed');
        await expect(panel).toContainText(t('convert', { other: 'ASS' }));
        await expect(button(t('revertBlock'))).toBeDisabled();
        await expect(button(t('revertBlock'))).toHaveAttribute(
          'title',
          t('mismatch', { working: 'SRT', other: 'ASS' }) +
            ' ' +
            t('convert', { other: 'ASS' }),
        );
        await capture('mixed', panel.locator('p').first());
        await expect(panel).toContainText(t('across'));
        await load('style');
        await expect(panel).toContainText(t('empty'));
        await expect(panel).toContainText(t('cue_layout'));
        await expect(panel).toContainText(t('style_definitions'));
        await capture('render', panel.locator(':scope > p').first());
      }
      await open('vtt');
      await expect(button(t('revertBlock'))).toBeDisabled();
      await expect(button(t('revertBlock'))).toHaveAttribute(
        'title',
        t('mismatch', { working: 'SRT', other: 'WebVTT' }),
      );
    });
  }
}
