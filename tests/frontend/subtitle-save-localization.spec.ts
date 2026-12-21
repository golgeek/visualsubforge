import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  const ui = text.getFixedT(null, 'workspace');
  const action = text.t('actions:saveAs');
  const detail = '~/字幕/Épisode-01/تجربة/' + 'x'.repeat(42) + '.srt\nOS 5';
  const errors = [
    ['saveBusy', ui('saveBusy')],
    ['saveAsRequired', ui('saveAsRequired', { action })],
    ['saveProtected', ui('saveProtected')],
    ['saveFormat', ui('saveFormat', { extension: 'srt' })],
    ['saveDirectory', ui('saveDirectory', { detail })],
    ['saveDestination', ui('saveDestination', { detail })],
    ['saveReplace', ui('saveReplace', { detail })],
    ['saveFailed', ui('saveFailed', { detail })],
    ['saveChangedOnDisk', ui('saveChangedOnDisk', { action })],
  ] as const;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`subtitle save warning ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const body = page.locator('body');
      const toolbar = page.locator('.save-actions');
      const save = toolbar.getByRole('button', {
        name: ui('save'),
        exact: true,
      });
      const footer = page.locator('main > footer');
      const status = footer.locator('.message');
      const warning = status.getByText(ui('finderTags'), { exact: true });
      for (const scale of ['base', 'large']) {
        await page.goto(
          '/tests/frontend/projects/?referenceTrial=destinations&language=' +
            query,
        );
        await expect(save).toBeEnabled();
        if (scale === 'large')
          await page.addStyleTag({
            content:
              'main > footer,main > footer span{font-size:16px!important}',
          });
        await body.evaluate((el: HTMLElement, detail) => {
          el.dataset.tagWarning = detail;
        }, detail);
        // The fixture removes its heading only after restoring the project.
        await expect(page.locator('#result')).toHaveCount(0);
        await page.evaluate(async () => {
          await document.fonts.ready;
          // Let ResizeObserver apply the visible workspace measurements
          // before sampling the save itself, including its first frame.
          await new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
          );
        });
        await save.focus();
        await expect(save).toBeInViewport({ ratio: 1 });
        await expectStableLayout(
          body,
          'main > footer, .save-actions button, .editor textarea',
          async () => {
            await save.press('Enter');
            await expect(warning).toHaveAttribute('title', detail);
            await expect(status).toHaveText(
              text.t('project:bothSaved') + ' · ' + ui('finderTags'),
            );
            await expect(page.locator('.document-line')).toContainText(
              ui('saved'),
            );
          },
        );
        await expect(page.locator('.editor textarea')).toHaveValue(
          'Project cue',
        );
        await footer.scrollIntoViewIfNeeded();
        expect(
          await status.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
        await footer.screenshot({
          path: info.outputPath('tags-' + scale + '.png'),
        });
        await body.evaluate((el: HTMLElement) => {
          delete el.dataset.tagWarning;
        });
        await toolbar
          .getByRole('combobox', { name: ui('saveMenu') })
          .selectOption('saveAs');
        await expect(body).toHaveAttribute(
          'data-working-subtitle',
          '/copy.srt',
        );
        await expect(warning).toHaveCount(0);
        await expect(status).toHaveText(text.t('project:subtitleSuccess'));
      }
    });

    test(`subtitle save recovery ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/projects/?referenceTrial=destinations&language=' +
          query,
      );
      const body = page.locator('body');
      const toolbar = page.locator('.save-actions');
      const save = toolbar.getByRole('button', {
        name: ui('save'),
        exact: true,
      });
      const select = toolbar.getByRole('combobox', { name: ui('saveMenu') });
      const footer = page.locator('main > footer');
      const status = footer.locator('.message');
      const state = page.locator('.document-line');
      const editor = page.locator('.editor textarea');
      await expect(state).toContainText(ui('unsaved'));
      await expect(save).toBeEnabled();
      await expect(editor).toHaveValue('Project cue');
      await expect(select.locator('option[value=saveAs]')).toHaveText(action);
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      const original = await body.getAttribute('data-working-subtitle');
      expect(original).toBeTruthy();
      let requests = 0;
      for (const large of [false, true]) {
        if (large)
          await page.addStyleTag({
            content:
              '.save-actions :is(button,select),.document-line,main > footer,main > footer span{font-size:16px!important}',
          });
        const prefix = large ? 'large-' : '';
        for (const [kind, expected] of errors) {
          await body.evaluate(
            (el: HTMLElement, options) => {
              el.dataset.saveError = options.kind;
              el.dataset.saveDetail = options.detail;
            },
            { kind, detail },
          );
          await save.scrollIntoViewIfNeeded();
          await save.focus();
          await expectStableLayout(toolbar, 'button,select', async () => {
            await save.press('Enter');
            await expect(status).toHaveText(expected);
            await expect(save).toBeEnabled();
          });
          await expect(status).toHaveAttribute('title', expected);
          await expect(body).toHaveAttribute(
            'data-subtitle-writes',
            String(++requests),
          );
          await expect(body).not.toHaveAttribute('data-project-writes', /.+/);
          await expect(body).toHaveAttribute(
            'data-working-subtitle',
            original!,
          );
          await expect(state).toContainText(ui('unsaved'));
          await expect(editor).toHaveValue('Project cue');
          if (kind === 'saveChangedOnDisk')
            await toolbar.screenshot({
              path: info.outputPath(prefix + 'controls.png'),
            });
          await footer.scrollIntoViewIfNeeded();
          expect(
            await footer.evaluate((el) =>
              Math.max(
                el.scrollHeight - el.clientHeight,
                el.scrollWidth - el.clientWidth,
              ),
            ),
          ).toBeLessThanOrEqual(1);
          if (width === 400 || !expected.includes(detail))
            expect(
              await status.evaluate((el) => el.scrollWidth - el.clientWidth),
            ).toBeLessThanOrEqual(1);
          await footer.screenshot({
            path: info.outputPath(prefix + kind + '.png'),
          });
        }
      }
      await body.evaluate((el: HTMLElement) => {
        delete el.dataset.saveError;
      });
      await select.selectOption('saveAs');
      await expect(body).toHaveAttribute('data-working-subtitle', '/copy.srt');
      await expect(body).toHaveAttribute(
        'data-subtitle-writes',
        String(requests + 1),
      );
      await expect(body).not.toHaveAttribute('data-project-writes', /.+/);
      await expect(state).toContainText(ui('saved'));
      await expect(editor).toHaveValue('Project cue');
      await expect(status).toHaveText(text.t('project:subtitleSuccess'));
      await footer.screenshot({ path: info.outputPath('copy.png') });
    });
  }
}
