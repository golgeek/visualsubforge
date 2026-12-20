import { expect, test } from '@playwright/test';

import { expectStableLayout } from './stable-layout';
import { layoutLocales, localeText } from './locale-cases';
import { nativeMenuLabels } from '../../src/lib/workspace/action-registry';
const fixture = '/tests/frontend/projects/?';

for (const { files, opened } of [
  {
    files: ['/work.vsfproject'],
    opened: ['/work.vsfproject', '/clip.mkv', '/captions.srt'],
  },
  { files: ['/clip.mkv'], opened: ['/clip.mkv'] },
  {
    files: ['/clip.mkv', '/Épisode 1.srt'],
    opened: ['/Épisode 1.srt', '/clip.mkv'],
  },
]) {
  test(`launch waits for media readiness and opens ${files.join(' + ')} once`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      new MutationObserver(() => {
        if (document.querySelector('.start-screen'))
          document.body.dataset.sawStart = 'true';
      }).observe(document, { childList: true, subtree: true });
    });
    const params = new URLSearchParams('holdMedia');
    for (const file of files) params.append('launch', file);
    await page.goto(fixture + params);
    const body = page.locator('body');
    await expect(body).toHaveAttribute('data-waiting-for-media', 'true');
    await expect(
      page.getByText(localeText('en').t('start:opening'), { exact: true }),
    ).toBeVisible();
    await expect(body).not.toHaveAttribute('data-launch-opens', /.+/);
    await page.evaluate(() => window.dispatchEvent(new Event('release-media')));
    await expect(body).toHaveAttribute(
      'data-launch-opens',
      JSON.stringify(opened),
    );
    await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
    await expect(body).not.toHaveAttribute('data-saw-start', 'true');
    if (files.length > 1 || files.includes('/work.vsfproject'))
      await expect(body).not.toHaveAttribute('data-scans', /.+/);
    if (files.includes('/work.vsfproject')) {
      await expect(body).toHaveAttribute('data-seek', '12.5');
      await expect(page.locator('.project-state')).toContainText('Project');
    }
    await expect(body).toHaveAttribute(
      'data-launch-opens',
      JSON.stringify(opened),
    );
  });
}

test('ambiguous launch returns to Start without any partial open', async ({
  page,
}) => {
  await page.goto(fixture + 'launch=/a.srt&launch=/b.srt');
  await expect(page.locator('.start-screen')).toBeVisible();
  await expect(page.locator('footer')).toContainText(
    'Open a project by itself',
  );
  await expect(page.locator('body')).not.toHaveAttribute(
    'data-launch-opens',
    /.+/,
  );
});

test('a rejected launch request leaves Start usable and explains the error', async ({
  page,
}) => {
  await page.goto(fixture + 'launch=/a.srt&launchError');
  await expect(page.locator('.start-screen')).toBeVisible();
  await expect(page.locator('footer')).toContainText('Invalid launch path');
  await expect(page.locator('body')).not.toHaveAttribute(
    'data-launch-opens',
    /.+/,
  );
});

test('single-video launch offers a sibling once and only opens it on request', async ({
  page,
}) => {
  await page.goto(fixture + 'launch=/clip.mkv&match=/clip.fr.srt&holdRecovery');
  const offer = page.getByRole('button', { name: 'Open clip.fr.srt' });
  const body = page.locator('body');
  await expect(body).toHaveAttribute('data-scans', '1');
  await expect(page.locator('.video-panel .filename')).toHaveText('clip.mkv');
  await expect(offer).toHaveCount(0);
  await page.evaluate(() =>
    window.dispatchEvent(new Event('release-recovery')),
  );
  await expect(offer).toBeEnabled();
  await expect(body).toHaveAttribute('data-launch-opens', '["/clip.mkv"]');
  await offer.focus();
  await page.keyboard.press('Enter');
  await expect(body).toHaveAttribute(
    'data-launch-opens',
    '["/clip.mkv","/clip.fr.srt"]',
  );
  await expect(page.locator('.cue-row')).toContainText('Project cue');
  await expect(offer).toHaveCount(0);
});

test('pending recovery keeps its own workflow when opening video', async ({
  page,
}) => {
  await page.goto(fixture + 'launch=/clip.mkv&match=/clip.srt&pendingRecovery');
  await expect(page.locator('.video-panel .filename')).toHaveText('clip.mkv');
  await expect(page.getByRole('button', { name: 'Open clip.srt' })).toHaveCount(
    0,
  );
  await expect(page.locator('body')).toHaveAttribute(
    'data-launch-opens',
    '["/clip.mkv"]',
  );
  await expect(page.getByRole('button', { name: /Recovery/i })).toBeVisible();
});

test('audio-only launch keeps the ordinary controls', async ({ page }) => {
  await page.goto(fixture + 'launch=/clip.wav&match=/clip.srt');
  await expect(page.locator('.video-panel .filename')).toHaveText('clip.wav');
  await expect(
    page.getByRole('button', { name: 'Open subtitles…' }),
  ).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Open clip.srt' })).toHaveCount(
    0,
  );
});

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`file picker failure and retry ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/start-screen/?preview&pickerFailure&language=' + query,
      );
      const start = page.locator('.start-screen');
      const hint = start.locator('#picker-feedback');
      const message = page.locator('main > footer .message');
      const host = page.locator('#test');
      await expect(message).toHaveText(text.t('workspace:ready'));
      await page.evaluate(() => document.fonts.ready);
      for (const large of [false, true]) {
        if (large)
          await page.addStyleTag({
            content:
              '.open-hint,main > footer .message {font-size:16px!important}',
          });
        const open = start.locator(
          large ? '.actions button[data-variant="primary"]' : '.drop',
        );
        if (width === 400)
          await open.evaluate((el) => el.scrollIntoView({ block: 'center' }));
        await open.focus();
        const scroll = await page.evaluate(() => window.scrollY);
        await expectStableLayout(start, '.drop, .actions button', async () => {
          for (const kind of [
            'incomplete',
            'invalidSelection',
            'portal',
            'unavailable',
            '',
          ] as const) {
            await host.evaluate(
              (node, value) =>
                ((node as HTMLElement).dataset.pickerFailure = value),
              kind,
            );
            await open.press('Enter');
            if (kind) {
              await expect(message).toHaveText(
                text.t(kind, { ns: 'fileDialogs' }),
              );
              await expect(hint).toHaveText(
                text.t(kind, { ns: 'fileDialogs' }),
              );
              await expect(hint).toBeInViewport({ ratio: 0.99 });
              await expect(open).toHaveAccessibleDescription(
                text.t(kind, { ns: 'fileDialogs' }),
              );
              await expect(message).toHaveAttribute(
                'title',
                'EIO · Été <b>東京</b>',
              );
              expect(
                await message.evaluate((el) =>
                  Math.max(
                    el.scrollWidth - el.clientWidth,
                    el.scrollHeight - el.clientHeight,
                  ),
                ),
              ).toBeLessThanOrEqual(1);
              await page.screenshot({
                path: info.outputPath((large ? 'large-' : '') + kind + '.png'),
              });
            } else {
              await expect(host).toHaveAttribute('data-picker', 'workspace');
              await expect(message).toHaveText(text.t('workspace:ready'));
              await expect(message).not.toHaveAttribute('title', /EIO/);
              await expect(hint).toHaveCount(0);
            }
            await expect(open).toBeFocused();
            expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
          }
        });
      }
    });
    test(`unreadable preferences use Automatic ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.addInitScript(
        (tag) => {
          Object.defineProperty(navigator, 'languages', { value: [tag] });
        },
        language === 'pseudo' ? 'en-US' : language,
      );
      await page.goto(
        '/tests/frontend/start-screen/?preview&readFailure&language=' + query,
      );
      await expect(page.locator('html')).toHaveAttribute('lang', text.language);
      await expect(page.locator('.start-screen')).toBeVisible();
      const message = page.locator('main > footer .message');
      await expect(message).toHaveText(
        text.t('settings:readFailed', { detail: 'EACCES • 東京' }),
      );
      await page.evaluate(() => document.fonts.ready);
      for (const large of [false, true]) {
        if (large)
          await page.addStyleTag({
            content: 'main > footer .message {font-size:16px!important}',
          });
        await expect(message).toBeInViewport({ ratio: 0.99 });
        expect(
          await message.evaluate((el) =>
            Math.max(
              el.scrollHeight - el.clientHeight,
              el.scrollWidth - el.clientWidth,
            ),
          ),
        ).toBeLessThanOrEqual(1);
        await page.screenshot({
          path: info.outputPath((large ? 'large-' : '') + 'read.png'),
        });
      }
      const start = page.locator('.start-screen');
      const open = start.locator('.drop');
      await open.scrollIntoViewIfNeeded();
      await open.focus();
      const scroll = await page.evaluate(() => window.scrollY);
      await expectStableLayout(start, '.drop, .actions button', async () => {
        await open.press('Enter');
        await expect(page.locator('#test')).toHaveAttribute(
          'data-picker',
          'workspace',
        );
        await expect(message).toHaveText(text.t('workspace:ready'));
      });
      await expect(open).toBeFocused();
      expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
    });
    test(`startup failures wait for the language ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      for (const [failure, detail] of [
        ['status', 'Status'],
        ['listener', 'Listener'],
        ['drop', 'Drop'],
        ['menu', 'Menu'],
      ]) {
        await page.goto(
          fixture +
            'holdLanguage&startupFailure=' +
            failure +
            '&language=' +
            query,
        );
        const body = page.locator('body');
        const open = page.locator('.start-screen .drop');
        const message = page.locator('main > footer .message');
        await expect(body).toHaveAttribute('data-waiting-for-language', 'true');
        await expect(open).toBeVisible();
        await expect(open).toBeDisabled();
        await expect(body).not.toHaveAttribute('data-first-file', /.+/);
        await expect(message).toHaveText('');
        await expect(message).not.toHaveAttribute('title', /東京/);
        await page.evaluate(() =>
          window.dispatchEvent(new Event('release-language')),
        );
        await expect(body).toHaveAttribute(
          'data-first-file',
          nativeMenuLabels(text).File!,
        );
        await expect(open).toBeEnabled();
        await expect(message).toHaveText(
          text.t(
            failure === 'status'
              ? 'workspace:statusFailed'
              : failure === 'drop'
                ? 'workspace:dropFailed'
                : 'workspace:menuFailed',
          ),
        );
        await expect(message).toHaveAttribute('title', detail + ' • 東京');
        const hint = page.locator('.open-hint .menu-feedback');
        if (failure === 'listener' || failure === 'menu') {
          const mac = await page.evaluate(() =>
            navigator.platform.startsWith('Mac'),
          );
          await expect(hint).toHaveText(
            text.t('start:menuShortcut', { shortcut: mac ? '⌘K' : 'Ctrl+K' }),
          );
        }
        await page.evaluate(() => document.fonts.ready);
        for (const large of [false, true]) {
          if (large)
            await page.addStyleTag({
              content:
                '.open-hint,main > footer .message,.drop span {font-size:16px!important}',
            });
          if (failure === 'listener' || failure === 'menu') {
            await hint.scrollIntoViewIfNeeded();
            await expect(hint).toBeInViewport({ ratio: 0.99 });
            expect(
              await hint.evaluate(
                (el) =>
                  el.getBoundingClientRect().height <=
                  el.parentElement!.clientHeight + 1,
              ),
            ).toBe(true);
          }
          if (failure === 'drop') {
            await expect(open.locator('strong')).toHaveText(
              text.t('start:pickFile'),
            );
            await expect(open).toContainText(text.t('workspace:dropFailed'));
            await open.scrollIntoViewIfNeeded();
            expect(
              await open.evaluate((el) =>
                Math.max(
                  el.scrollWidth - el.clientWidth,
                  el.scrollHeight - el.clientHeight,
                ),
              ),
            ).toBeLessThanOrEqual(1);
            await open.screenshot({
              path: info.outputPath((large ? 'large-' : '') + 'choose.png'),
            });
          }
          await message.scrollIntoViewIfNeeded();
          await expect(message).toBeInViewport({ ratio: 0.99 });
          expect(
            await message.evaluate((el) =>
              Math.max(
                el.scrollHeight - el.clientHeight,
                el.scrollWidth - el.clientWidth,
              ),
            ),
          ).toBeLessThanOrEqual(1);
          await page.screenshot({
            path: info.outputPath((large ? 'large-' : '') + failure + '.png'),
          });
        }
        if (failure === 'drop') {
          await open.scrollIntoViewIfNeeded();
          await open.focus();
          await expectStableLayout(
            page.locator('.start-screen'),
            '.drop, .actions button',
            async () => {
              await open.press('Enter');
              await expect(body).toHaveAttribute('data-picker', 'workspace');
              await expect(message).toHaveText(text.t('workspace:ready'));
              await expect(open).toBeFocused();
              await expect(open).toContainText(text.t('workspace:dropFailed'));
            },
          );
        }
      }
    });
    test(`launch rejection waits for the language ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        fixture +
          'launch=/a.srt&holdLanguage&launchError=invalidUnicode&language=' +
          query,
      );
      const body = page.locator('body');
      const message = page.locator('main > footer .message');
      await expect(body).toHaveAttribute('data-waiting-for-language', 'true');
      await expect(message).toHaveText('');
      await page.evaluate(() =>
        window.dispatchEvent(new Event('release-language')),
      );
      await expect(page.locator('.start-screen')).toBeVisible();
      await expect(message).toHaveText(text.t('start:invalidUnicode'));
      await expect(body).not.toHaveAttribute('data-launch-opens', /.+/);
      await page.evaluate(() => document.fonts.ready);
      for (const large of [false, true]) {
        if (large)
          await page.addStyleTag({
            content: 'main > footer .message {font-size:16px!important}',
          });
        await expect(message).toBeInViewport({ ratio: 0.99 });
        expect(await page.evaluate(() => window.scrollY)).toBe(0);
        const overflow = await message.evaluate((el) =>
          Math.max(
            el.scrollWidth - el.clientWidth,
            el.scrollHeight - el.clientHeight,
          ),
        );
        expect(overflow).toBeLessThanOrEqual(1);
        await page.screenshot({
          path: info.outputPath((large ? 'large-' : '') + 'rejected.png'),
        });
      }
      const start = page.locator('.start-screen');
      const open = start.locator('.drop');
      await open.scrollIntoViewIfNeeded();
      await open.focus();
      const scroll = await page.evaluate(() => window.scrollY);
      await expectStableLayout(start, '.drop, .actions button', async () => {
        await open.press('Enter');
        await expect(body).toHaveAttribute('data-picker', 'workspace');
        await expect(message).toHaveText(text.t('workspace:ready'));
      });
      await expect(open).toBeFocused();
      expect(await page.evaluate(() => window.scrollY)).toBe(scroll);
    });
    test(`opening progress ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const file = '/Épisode 東京.srt';
      await page.goto(
        fixture +
          'holdMedia&launch=' +
          encodeURIComponent(file) +
          '&language=' +
          query,
      );
      const body = page.locator('body');
      await expect(body).toHaveAttribute('data-waiting-for-media', 'true');
      const opening = page.locator('.opening[role=status]');
      await expect(opening).toHaveText(text.t('start:opening'));
      await expect(page.locator('main > footer .message')).not.toHaveText(
        text.t('workspace:ready'),
      );
      await expect(page.locator('.start-screen')).toHaveCount(0);
      await page.evaluate(async () => {
        await document.fonts.ready;
      });
      for (const large of [false, true]) {
        if (large)
          await page.addStyleTag({
            content: '.opening {font-size:20px!important}',
          });
        await expect(opening).toBeInViewport({ ratio: 0.99 });
        expect(
          await opening.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
        // The video backdrop can cover a status that still has a visible DOM box.
        // Compare its pixels with the same box without its text in this locale.
        const shown = await opening.screenshot();
        const hidden = await opening.screenshot({
          style: '.opening {color: transparent !important}',
        });
        expect(shown.equals(hidden)).toBe(false);
        await page.screenshot({
          path: info.outputPath((large ? 'large-' : '') + 'opening.png'),
        });
      }
      await expect(body).not.toHaveAttribute('data-launch-opens', /.+/);
      await page.evaluate(() =>
        window.dispatchEvent(new Event('release-media')),
      );
      await expect(body).toHaveAttribute(
        'data-launch-opens',
        JSON.stringify([file]),
      );
      await expect(opening).toHaveCount(0);
      await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
    });
  }
}
