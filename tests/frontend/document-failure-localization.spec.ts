import { expect, test, type Locator } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const menu = text.getFixedT(null, 'cueMenu');
  const editor = text.getFixedT(null, 'editor');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized document recovery ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const status = page.locator('footer .message');
      const draft = page.locator('.editor textarea');
      const url =
        '/tests/frontend/cue-editor/?groupMenu&clipboard&noMedia&language=' +
        query;
      const start = async () => {
        await page.goto(url);
        await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
        await page.evaluate(async () => {
          await document.fonts.ready;
        });
      };
      const detail =
        '~/Sous-titres/東京/تجربة/Épisode-0000000000000000000000000000000000000000.srt\nOS 5';
      const capture = async (root: Locator, name: string) => {
        await root.screenshot({ path: info.outputPath(name + '.png') });
        expect(
          await root.evaluate((el) =>
            [el, ...el.querySelectorAll('button,[role=alert]')]
              .filter(
                (e) =>
                  e.scrollWidth > e.clientWidth + 1 ||
                  e.scrollHeight > e.clientHeight + 1,
              )
              .map((e) => [
                e.tagName,
                e.className,
                e.scrollHeight,
                e.clientHeight,
                e.scrollWidth,
                e.clientWidth,
              ]),
          ),
        ).toEqual([]);
      };
      const enlarge = async () => {
        await page.addStyleTag({
          content:
            '.editorfooter :is(button,span),footer,footer span{font-size:16px!important}',
        });
      };
      await start();
      let calls = 0;
      const transfer = async (
        failure: string,
        expected: string,
        name: string,
        offline = false,
      ) => {
        await host.evaluate(
          (el: HTMLElement, options) => {
            el.dataset.clipboardError = options.failure;
            el.dataset.clipboardDetail = options.detail;
            el.dataset.offline = options.offline ? 'true' : '';
            el.dispatchEvent(
              new CustomEvent('fixture-native-clipboard', {
                detail: 'pasteCues',
              }),
            );
          },
          { failure, detail, offline },
        );
        await expect(status).toHaveText(expected);
        await expect(status).toHaveAttribute('title', expected);
        await expect(host).toHaveAttribute(
          'data-clipboard-calls',
          String(++calls),
        );
        await capture(page.locator('footer'), name);
      };
      const reads = await host.getAttribute('data-status-reads');
      await transfer('clipboardBusy', menu('clipboardBusy'), 'busy');
      await transfer(
        'clipboardUnavailable',
        menu('clipboardUnavailable', { detail }),
        'external',
      );
      await expect(host).toHaveAttribute('data-status-reads', reads!);
      await expect(page.locator('[data-cue-id="4"]')).toHaveCount(0);
      await transfer(
        'staleRevision',
        menu('verify', { message: editor('staleRevision') }),
        'stale',
      );
      const lost = menu('pasteRefreshed', {
        message: editor('outcomeUnknown'),
      });
      await transfer('outcomeUnknown', lost, 'lost');
      await expect(page.locator('[data-cue-id="4"]')).toHaveCount(1);
      await expect(page.locator('[data-cue-id="6"]')).toHaveCount(0);
      await enlarge();
      await capture(page.locator('footer'), 'large-lost');
      await transfer(
        'clipboardUnavailable',
        menu('clipboardUnavailable', { detail }),
        'large-external',
      );
      await transfer(
        'outcomeUnknown',
        menu('pasteOffline', { message: editor('outcomeUnknown') }),
        'large-offline',
        true,
      );
      await expect(page.locator('[data-cue-id="6"]')).toHaveCount(0);

      for (const mode of ['staleRevision', 'outcomeUnknown'] as const) {
        await start();
        const offline = mode === 'staleRevision';
        await host.evaluate(
          (el: HTMLElement, options) => {
            el.dataset.editFailure = options.mode;
            el.dataset.offline = options.offline ? 'true' : '';
          },
          { mode, offline },
        );
        const value = 'Mon brouillon — 東京';
        const bar = page.locator('.editorfooter');
        const alert = bar.getByRole('alert');
        const retry = bar.getByRole('button', {
          name: editor('retry'),
          exact: true,
        });
        await draft.fill(value);
        const expected = editor(offline ? 'refreshFailed' : 'refreshed', {
          message: editor(mode),
        });
        await expect(alert).toHaveText(expected);
        await expect(draft).toHaveAccessibleDescription(expected);
        await expect(draft).toHaveValue(value);
        await expect(retry).toBeEnabled();
        await capture(bar, mode);
        await enlarge();
        await capture(bar, mode + '-large');
        await expect(host).toHaveAttribute('data-edit-requests', '1');
        if (offline) {
          await host.evaluate((el: HTMLElement) => {
            delete el.dataset.offline;
          });
          await expect(retry).toBeInViewport({ ratio: 1 });
          await expectStableLayout(
            page.locator('.editor'),
            '.editorfooter button, textarea',
            async () => {
              await retry.click();
              await expect(alert).toHaveText(editor('reviewEdit'));
            },
          );
          await expect(host).toHaveAttribute('data-edit-requests', '1');
          await expect(draft).toHaveValue(value);
          await capture(bar, 'recovered');
        }
      }
    });
  }
}
