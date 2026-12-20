import { expectStableLayout } from './stable-layout';
import { layoutLocales, localeText } from './locale-cases';
import { expect, test, type Locator, type Page } from '@playwright/test';

async function fits(area: Locator) {
  await expect(area).toBeVisible();
  expect(
    await area.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
}
async function enlarge(page: Page) {
  return page.addStyleTag({
    content: `
    :is(.toolbar, main > footer, .updates, dialog[open], .settings-content),
    :is(.toolbar, main > footer, .updates, dialog[open], .settings-content) :is(span,button,label,small,p) {
      font-size:16px !important;
    }
  `,
  });
}
for (const language of layoutLocales) {
  const text = localeText(language);
  const fr = language === 'fr';

  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized workspace updates ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/start-screen/?preview&consent&answer=failed&language=' +
          query,
      );
      const toolbar = page.locator('header.toolbar');
      const footer = page.locator('main > footer');
      const updates = page.locator('.updates');
      await expect(updates).toBeVisible();
      await expect(toolbar.locator('nav button').first()).toBeEnabled();
      if (fr) {
        await expect(toolbar).toContainText(text.t('workspace:noSubtitles'));
        await expect(footer.locator('.message')).toHaveText(
          text.t('workspace:ready'),
        );
        await expect(updates).toHaveAccessibleName(text.t('updates:title'));
        await expect(updates).toContainText(text.t('updates:privacy'));
      }
      await fits(toolbar);
      await fits(footer);
      await fits(updates);
      await page.screenshot({
        path: info.outputPath('start.png'),
        fullPage: true,
      });
      await enlarge(page);
      await fits(toolbar);
      await fits(updates);
      const image = await updates.screenshot({
        path: info.outputPath('consent.png'),
      });
      // A transparent native-video backdrop can hide clickable DOM nodes.
      const contrast = await page.evaluate(async (png) => {
        const bitmap = await createImageBitmap(
          new Blob([Uint8Array.from(atob(png), (c) => c.charCodeAt(0))], {
            type: 'image/png',
          }),
        );
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        const ctx = canvas.getContext('2d')!;
        ctx.drawImage(bitmap, 0, 0);
        const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
        let low = 255,
          high = 0;
        for (let i = 0; i < pixels.length; i += 4) {
          low = Math.min(low, pixels[i]!);
          high = Math.max(high, pixels[i]!);
        }
        return high - low;
      }, image.toString('base64'));
      expect(contrast).toBeGreaterThan(60);
      await expect(page.locator('#test')).not.toHaveAttribute(
        'data-update-checks',
        /.+/,
      );
      await updates.locator('button').nth(1).click();
      await expect(updates).toHaveCount(0);
      await page.keyboard.press('Control+k');
      const dialog = page.locator('dialog[open]');
      await dialog.locator('input').first().fill('Check for Updates');
      await dialog.locator('[data-action="checkUpdates"]').click();
      await expect(updates.getByRole('status')).toContainText(
        text.t('updates:rateLimit'),
      );
      await fits(updates);
      await updates.screenshot({ path: info.outputPath('failed.png') });
      await updates.locator('button').click();
      await page.keyboard.press('Control+k');
      await dialog.locator('input').first().fill('Settings');
      await dialog.locator('[data-action="settings"]').click();
      const content = page.locator('.settings-content');
      const search = page.locator('dialog[open] input[type=search]').first();
      await search.fill(fr ? text.t('updates:keywords') : 'updates');
      const setting = content
        .locator('section:visible')
        .filter({ hasText: text.t('updates:details') })
        .first();
      await expect(setting.getByRole('checkbox').last()).toBeEnabled();
      await setting.locator('label').last().scrollIntoViewIfNeeded();
      await fits(content);
      await expect(setting.getByRole('checkbox').last()).toBeInViewport();
      await page.screenshot({ path: info.outputPath('settings.png') });
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64' }),
      );
      await page.goto(
        '/tests/frontend/start-screen/?preview&captions&answer=newer&language=' +
          query,
      );
      await expect(toolbar.locator('.captions button').last()).toBeEnabled();
      if (fr)
        await expect(
          toolbar.locator('.captions button').last(),
        ).toHaveAccessibleName(text.t('workspace:close'));
      await enlarge(page);
      await fits(toolbar);
      await toolbar.screenshot({ path: info.outputPath('captions.png') });
      await page.keyboard.press('Control+k');
      await dialog.locator('input').first().fill('Check for Updates');
      await dialog.locator('[data-action="checkUpdates"]').click();
      await expect(updates.getByRole('status')).toContainText('0.2.0');
      await fits(updates);
      await updates.screenshot({ path: info.outputPath('release.png') });
      await updates.locator('button').first().click();
      await expect(page.locator('#test')).toHaveAttribute(
        'data-opened-version',
        '0.2.0',
      );
    });

    test(`extraction failure and refresh ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto('/tests/frontend/extraction/?preview=' + query);
      const host = page.locator('#test');
      const dialog = page.locator('dialog[open]');
      const alert = dialog.getByRole('alert');
      const submit = dialog.locator('footer button').last();
      const cancel = dialog.locator('footer button').first();
      const radio = dialog.getByRole('radio').first();
      const open = async () => {
        await expect(
          page.locator('header.toolbar nav button').first(),
        ).toBeEnabled();
        await host.dispatchEvent('fixture-extract');
      };
      for (const large of [false, true]) {
        if (large) await enlarge(page);
        await open();
        await expect(radio).toBeChecked();
        await page.evaluate(() => document.fonts.ready);
        const box = await submit.boundingBox();
        for (const kind of [
          'sourceChanged',
          'extractFailed',
          'documentFailed',
          'unavailable',
          'readFailed',
          'toolsUnavailable',
        ] as const) {
          await host.evaluate((node: HTMLElement, value) => {
            node.dataset.extractionFailure = value;
          }, kind);
          // The last failed refresh invalidated both the listing and the selection.
          if (kind === 'toolsUnavailable') await open();
          else await submit.click();
          await expect(alert).toHaveText(text.t(kind, { ns: 'extraction' }));
          await expect(alert).toHaveAttribute(
            'title',
            'FFmpeg · Été <b>東京</b>',
          );
          await expect(alert.locator('b')).toHaveCount(0);
          await fits(dialog);
          await expect(cancel).toBeEnabled();
          await expect(cancel).toBeInViewport({ ratio: 1 });
          if (kind === 'readFailed' || kind === 'toolsUnavailable') {
            await expect(submit).toBeDisabled();
            await expect(radio).toHaveCount(0);
          } else {
            await expect(submit).toBeEnabled();
            await expect(radio).toBeChecked();
          }
          expect(await submit.boundingBox()).toEqual(box);
          await alert.scrollIntoViewIfNeeded();
          await expect(alert).toBeInViewport({ ratio: 0.99 });
          await page.screenshot({
            path: info.outputPath((large ? 'large-' : '') + kind + '.png'),
          });
          if (kind === 'readFailed' || kind === 'toolsUnavailable') {
            await cancel.click();
            await expect(dialog).toHaveCount(0);
          }
        }
        await host.evaluate((node: HTMLElement) => {
          delete node.dataset.extractionFailure;
        });
      }
      await open();
      await expect(radio).toBeChecked();
      await expect(alert).toHaveCount(0);
      await submit.click();
      await expect(page.locator('main > footer .result')).toContainText('MP4');
    });

    test(`localized workspace extraction ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto('/tests/frontend/extraction/?preview=' + query);
      const toolbar = page.locator('header.toolbar');
      await expect(toolbar.locator('nav button').first()).toBeEnabled();
      const open = async () =>
        page.locator('#test').dispatchEvent('fixture-extract');
      await open();
      const dialog = page.locator('dialog[open]');
      const radio = dialog.getByRole('radio');
      await expect(radio.first()).toBeChecked();
      await expect(radio.last()).toBeDisabled();
      await expect(dialog).toContainText('Épisode 02 · 旅の始まり · العربية');
      if (fr) {
        await expect(dialog).toHaveAccessibleName(text.t('extraction:title'));
        await expect(radio.first()).toHaveAccessibleName(/français.*fra.*SDH/);
      }
      await fits(dialog);
      const submit = dialog.locator('footer button').last();
      await expect(submit).toBeInViewport({ ratio: 1 });
      await page.screenshot({ path: info.outputPath('tracks.png') });
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);
      await expect(toolbar.locator('nav button').first()).toBeEnabled();
      await open();
      const larger = await enlarge(page);
      await expect(radio.first()).toBeChecked();
      await submit.focus();
      await expect(submit).toBeInViewport({ ratio: 1 });
      await fits(dialog);
      await page.screenshot({ path: info.outputPath('large.png') });
      await page.keyboard.press('Enter');
      await expect(dialog).toHaveCount(0);
      const footer = page.locator('main > footer');
      await expect(footer.locator('.result')).toContainText('MP4');
      await expect(toolbar).toContainText('video.fr.srt');
      if (fr) {
        await expect(footer.locator('.result')).toContainText(
          text.t('extraction:result', {
            count: 1,
            index: 2,
            language: 'français',
          }),
        );
        await expect(footer.locator('.result')).toContainText(
          text.t('extraction:fonts', { count: 1 }),
        );
        await expect(toolbar).toContainText(text.t('workspace:needed'));
      }
      if (fr)
        await expect(footer.locator('.message')).toContainText(
          text.t('scenes:changes', { count: 0 }),
        );
      await fits(toolbar);
      await fits(footer);
      await fits(toolbar.locator('.filename'));
      await toolbar.screenshot({ path: info.outputPath('toolbar.png') });
      const checkResult = async (name: string) => {
        await footer.scrollIntoViewIfNeeded();
        await expect(footer.locator('.notice-action').first()).toBeInViewport({
          ratio: 1,
        });
        // Scrolling snaps to CSS pixels even for fractional line heights.
        expect(
          await footer.evaluate((el) => {
            const box = el.getBoundingClientRect();
            return Math.max(
              el.scrollHeight - el.clientHeight,
              -box.top,
              box.bottom - innerHeight,
            );
          }),
        ).toBeLessThanOrEqual(1);
        await footer.screenshot({ path: info.outputPath(name) });
      };
      await checkResult('result.png');
      const scenes = page.locator('.scenes .status');
      await fits(scenes);
      expect(
        await scenes.evaluate((el) => el.scrollHeight - el.clientHeight),
      ).toBeLessThanOrEqual(1);
      await scenes
        .locator('..')
        .screenshot({ path: info.outputPath('scenes.png') });
      await larger.evaluate((style) => (style as HTMLStyleElement).remove());
      await checkResult('standard-result.png');
      await footer.locator('.notice-action').first().click();
      await expect(footer.locator('.result')).toHaveCount(0);
    });
  }
}

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`disabled subtitle tracks ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/extraction/?restrictions&preview=' + query,
      );
      await expect(
        page.locator('header.toolbar nav button').first(),
      ).toBeEnabled();
      await page.locator('#test').dispatchEvent('fixture-extract');
      const dialog = page.locator('dialog[open]');
      const tracks = dialog.locator('.track');
      const submit = dialog.locator('footer button').last();
      await expect(tracks).toHaveCount(5);
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      for (const large of [false, true]) {
        if (large) await enlarge(page);
        await expect(tracks.first().getByRole('radio')).toBeChecked();
        const before = await submit.boundingBox();
        for (const [n, message] of [
          [1, text.t('extraction:picture')],
          [2, text.t('extraction:teletext')],
          [3, text.t('extraction:unsupportedCodec')],
          [4, 'Diagnostic <i>文</i>'],
        ] as const) {
          const track = tracks.nth(n);
          const reason = track.getByText(message, { exact: true });
          await reason.evaluate((el) => el.scrollIntoView({ block: 'center' }));
          await fits(track);
          await expect(track.getByRole('radio')).toBeDisabled();
          await expect(reason).toBeInViewport({ ratio: 1 });
          await expect(submit).toBeInViewport({ ratio: 1 });
          expect(await submit.boundingBox()).toEqual(before);
          await dialog.screenshot({
            path: info.outputPath(
              (large ? 'large-' : '') + 'track' + n + '.png',
            ),
          });
        }
      }
      await expect(dialog.locator('i')).toHaveCount(0);
      await expect(tracks.nth(3)).toContainText('custom_sub');
      await submit.click();
      await expect(page.locator('main > footer .result')).toContainText('MP4');
    });
  }
}

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'scenes');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`scan warnings ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const set = async (data: Record<string, string>) =>
        host.evaluate((el, patch) => {
          Object.assign(el.dataset, patch);
        }, data);
      const signal = async (event: string) =>
        page.evaluate((name) => window.dispatchEvent(new Event(name)), event);
      const wave = page.locator('.wave.panel');
      const bar = wave.locator('.panelbar');
      const message = bar.locator('.scenes .status');
      for (const size of ['', 'large-']) {
        await page.goto(
          '/tests/frontend/extraction/?firstCue=none&preview=' + query,
        );
        await expect(
          page.locator('header.toolbar nav button').first(),
        ).toBeEnabled();
        if (size)
          await page.addStyleTag({
            content:
              '.wave .panelbar :is(.status,button,label,strong){font-size:16px!important}',
          });
        await set({ sceneFailure: 'scenes_start' });
        await signal('open-media');
        await expect(message).toHaveText(t('startFailed'));
        await expect(message).toHaveAttribute(
          'title',
          /Detector · Été <b>東京<\/b>/,
        );
        await page.evaluate(() => document.fonts.ready);
        await bar.scrollIntoViewIfNeeded();
        const capture = async (key: string) => {
          await bar.screenshot({ path: info.outputPath(size + key + '.png') });
          expect
            .soft(
              await message.evaluate((el) => el.scrollHeight - el.clientHeight),
              size + key,
            )
            .toBeLessThanOrEqual(1);
          expect
            .soft(
              await bar.evaluate((el) => el.scrollWidth - el.clientWidth),
              size + key,
            )
            .toBeLessThanOrEqual(1);
        };
        await capture('start');
        await set({ sceneFailure: 'scenes_view' });
        await signal('rescan');
        await expect(message).toHaveText(t('readFailed'));
        await expect(message).toHaveAttribute('title', /Read · Été/);
        await capture('read');
        await set({ sceneFailure: '', sceneNote: 'trackMismatch' });
        await signal('rescan');
        await expect(message).toHaveText(t('trackMismatch'));
        await capture('trackMismatch');
        await expectStableLayout(
          wave,
          '.zoom button,.wavecanvas canvas,.scenes .status',
          async () => {
            for (const note of [
              'trackUnchecked',
              'sourceInvalid',
              'stoppedForResync',
              'rescanStopped',
              'rescanFailed',
              'future',
              'scanFailed',
            ] as const) {
              const failure =
                note === 'scanFailed' ||
                note === 'sourceInvalid' ||
                note === 'rescanFailed';
              await set({
                sceneNote: note === 'scanFailed' ? '' : note,
                sceneError: failure ? 'FFmpeg · Été' : '',
              });
              await expect(message).toHaveText(
                t(note === 'future' ? 'unknownNote' : note),
              );
              if (failure)
                await expect(message).toHaveAttribute('title', /FFmpeg · Été/);
              await capture(note);
            }
            for (const count of [1, 2, 1000000]) {
              await set({
                sceneNote: 'unverified',
                sceneCount: String(count),
                sceneError: '',
              });
              await expect(message).toHaveText(t('unverified', { count }));
              await capture('count' + count);
            }
          },
        );
        await expectStableLayout(
          wave,
          '.zoom button,.wavecanvas canvas',
          async () => {
            await set({
              sceneNote: '',
              sceneRunning: '1',
              sceneFailure: 'scenes_cancel',
            });
            await expect(wave.getByRole('progressbar')).toBeVisible();
            await signal('stop-scan');
            await expect(message).toHaveText(t('cancelFailed'));
            await capture('cancel');
          },
        );
      }
    });
  }
}

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'workspace');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`window control failures ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript(() =>
        Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64' }),
      );
      const host = page.locator('#test');
      const toolbar = page.locator('header.toolbar');
      const controls = toolbar.locator('.captions');
      const move = toolbar.locator('[data-window-drag]');
      const footer = page.locator('main > footer');
      const msg = footer.locator('.message');
      const close = controls.getByRole('button', { name: t('close') });
      for (const size of ['', 'large-']) {
        await page.goto(
          '/tests/frontend/start-screen/?preview&captions&windowFailure&language=' +
            query,
        );
        await expect(close).toBeEnabled();
        await expect(msg).toHaveText(t('captionFailed'));
        await expect(msg).toHaveAttribute('title', 'Decoration · 東京');
        await page.evaluate(() => document.fonts.ready);
        if (size) await enlarge(page);
        await fits(toolbar);
        await toolbar.screenshot({
          path: info.outputPath(size + 'controls.png'),
        });
        const capture = async (key: string) => {
          await footer.screenshot({
            path: info.outputPath(size + key + '.png'),
          });
          expect
            .soft(
              await msg.evaluate((el) =>
                Math.max(
                  el.scrollWidth - el.clientWidth,
                  el.scrollHeight - el.clientHeight,
                ),
              ),
              key,
            )
            .toBeLessThanOrEqual(1);
        };
        await capture('caption');
        for (const [action, key, command] of [
          ['move', 'moveFailed', 'start_dragging'],
          ['minimize', 'minimizeFailed', 'minimize'],
          ['maximize', 'resizeFailed', 'toggle_maximize'],
        ] as const) {
          const button =
            action === 'move'
              ? move
              : controls.getByRole('button', { name: t(action) });
          await button.scrollIntoViewIfNeeded();
          await button.focus();
          await expectStableLayout(
            toolbar,
            '.captions button,[data-window-drag]',
            async () => {
              if (action === 'move')
                await button.dispatchEvent('mousedown', {
                  button: 0,
                  detail: 1,
                });
              else await button.press('Enter');
              await expect(msg).toHaveText(t(key));
              await expect(msg).toHaveAttribute(
                'title',
                'plugin:window|' + command + ' · 東京',
              );
              await expect(close).toBeEnabled();
              await expect(button).toBeFocused();
            },
          );
          await capture(action);
        }
        await host.evaluate((el) => (el.dataset.restoreFailure = '1'));
        const maximize = controls.getByRole('button', { name: t('maximize') });
        await maximize.scrollIntoViewIfNeeded();
        await maximize.press('Enter');
        await expect(msg).toHaveText(t('restoreVideoFailed'));
        await expect(msg).toHaveAttribute('title', 'Video · 東京');
        await expect(close).toBeEnabled();
        await expect(maximize).toBeFocused();
        await capture('restore');
        await expect(host).toHaveAttribute('data-attempts', '1');
      }
    });
  }
}

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'workspace');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`video failures ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const footer = page.locator('main > footer');
      const message = footer.locator('.message');
      const host = page.locator('#test');
      const dialog = page.locator('dialog[open]');
      const reject = async (kind: string) =>
        host.evaluate((el, k) => (el.dataset.rejectVideo = k), kind);
      for (const size of ['', 'large-']) {
        await page.goto(
          '/tests/frontend/fast-editing/?videoFailures&preview=' + query,
        );
        await expect(message).toHaveText(t('playbackStatusFailed'));
        await page.evaluate(() => document.fonts.ready);
        if (size) await enlarge(page);
        const capture = async (
          name: string,
          expected: string,
          action: string,
        ) => {
          await expect(message).toHaveText(expected);
          await expect(message).toHaveAttribute(
            'title',
            action === 'status'
              ? 'Status · 東京'
              : action + ' · Été <b>東京</b>',
          );
          await fits(footer);
          await footer.screenshot({
            path: info.outputPath(size + name + '.png'),
          });
          expect
            .soft(
              await message.evaluate((el) =>
                Math.max(
                  el.scrollWidth - el.clientWidth,
                  el.scrollHeight - el.clientHeight,
                ),
              ),
              name,
            )
            .toBeLessThanOrEqual(1);
        };
        await capture('status', t('playbackStatusFailed'), 'status');
        await expectStableLayout(
          host,
          '.transport .controls button, main > footer',
          async () => {
            await reject('layout');
            await page
              .locator('.video-space')
              .first()
              .evaluate((el) => (el.style.transform = 'translateX(2px)'));
            await expect(message).toHaveText(t('videoLayoutFailed'));
          },
        );
        await capture('layout', t('videoLayoutFailed'), 'layout');
        await reject('occlude');
        await page.keyboard.press('Control+k');
        await capture('hide', t('hideVideoFailed'), 'occlude');
        await expect(dialog).toHaveCount(0);
        await page.keyboard.press('Control+k');
        await expect(dialog).toBeVisible();
        await reject('occlude');
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
        await capture('restore', t('restoreVideoFailed'), 'occlude');
        await reject('previewPoint');
        const canvas = page.locator('.wavecanvas canvas').first();
        await canvas.scrollIntoViewIfNeeded();
        await canvas.click();
        await capture('point', t('pointFailed'), 'previewPoint');
        await expect(host).not.toHaveAttribute('data-reject-video', /.+/);
        await page.keyboard.press('Control+k');
        await expect(dialog).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(dialog).toHaveCount(0);
      }
    });
  }
}
