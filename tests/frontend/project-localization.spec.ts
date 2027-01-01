import {
  expect,
  test,
  type TestInfo,
  type Locator,
  type Page,
} from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

async function checkPrompt(
  page: Page,
  info: TestInfo,
  dialog: Locator,
  cancel: Locator,
  error: Locator,
  mode: string,
) {
  await page.evaluate(() => document.fonts.ready);
  for (const size of ['normal', 'large']) {
    if (size === 'large')
      await page.addStyleTag({
        content:
          'dialog[open],dialog[open] :is(p,button,strong){font-size:16px!important}dialog[open] h2{font-size:1.35em!important}',
      });
    await expect(cancel).toBeFocused();
    for (const button of await dialog.getByRole('button').all())
      await expect(button).toBeInViewport({ ratio: 1 });
    expect(
      await dialog.evaluate((el) =>
        [el, ...el.querySelectorAll('section,.actions,button,h2,p')]
          .filter((n) => n.scrollWidth > n.clientWidth + 1)
          .map((n) => n.textContent),
      ),
    ).toEqual([]);
    await expectStableLayout(dialog, '.actions,button', async () => {
      if (
        (await dialog.getAttribute('aria-describedby')) ===
        'project-reference-error'
      ) {
        await expect(error).toBeInViewport({ ratio: 0.99 });
        await expect(dialog).toHaveAccessibleDescription(
          (await error.innerText()).trim(),
        );
      } else await error.scrollIntoViewIfNeeded();
      await expect(error).toBeInViewport();
      await dialog.screenshot({
        path: info.outputPath(mode + '-' + size + '.png'),
      });
    });
  }
}

for (const language of layoutLocales) {
  const ui = localeText(language);
  const t = ui.getFixedT(null, 'project');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized project decisions ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const state = page.locator('body');
      const show = async (
        route: string,
        name: string,
        cancel = ui.t('workspace:cancel'),
      ) => {
        await page.goto(
          '/tests/frontend/projects/?language=' +
            query +
            '&referenceTrial=' +
            route,
        );
        if (route === 'destinations') {
          await page
            .getByLabel(ui.t('workspace:saveMenu'), { exact: true })
            .selectOption('saveProjectAs');
        }
        const dialog = page.getByRole('dialog', { name, exact: true });
        const first = dialog.getByRole('button', { name: cancel, exact: true });
        await expect(first).toBeFocused();
        await page.evaluate(() => document.fonts.ready);
        for (const enlarged of [false, true]) {
          const key = route + (enlarged ? '-large' : '');
          if (enlarged)
            await page.addStyleTag({
              content:
                'dialog[open], dialog[open] :is(p,button,strong){font-size:16px!important}dialog[open] h2{font-size:1.35em!important}',
            });
          await expect(first).toBeFocused();
          for (const action of await dialog.getByRole('button').all())
            await expect(action).toBeInViewport({ ratio: 1 });
          expect(
            await dialog.evaluate((el) =>
              [el, ...el.querySelectorAll('section,.actions,button,h2,p')]
                .filter((n) => n.scrollWidth > n.clientWidth + 1)
                .map((n) => n.textContent),
            ),
          ).toEqual([]);
          if (route.startsWith('changedReference') || route === 'skipQuit')
            await expect(dialog.locator('.error')).toBeInViewport({
              ratio: 0.99,
            });
          await dialog.screenshot({ path: info.outputPath(key + '.png') });
          const content = dialog.locator('section');
          await expectStableLayout(dialog, '.actions,button', async () => {
            const scroll = await content.evaluate((el) => {
              el.scrollTop = el.scrollHeight;
              return el.scrollTop;
            });
            if (scroll)
              await dialog.screenshot({
                path: info.outputPath(key + '-end.png'),
              });
            await content.evaluate((el) => (el.scrollTop = 0));
          });
        }
        return dialog;
      };
      const open = await show('open', t('subtitles'));
      await expect(open).toContainText(t('open', { path: '/other.srt' }));
      await page.keyboard.press('Escape');
      await expect(open).toBeHidden();
      await expect(state).toHaveAttribute(
        'data-working-subtitle',
        '/captions.srt',
      );
      await expect(state).not.toHaveAttribute('data-detached', 'yes');
      const copy = await show('destinations', t('subtitles'));
      await expect(copy).toContainText(t('shared'));
      await page.keyboard.press('Escape');
      await expect(copy).toBeHidden();
      await expect(state).not.toHaveAttribute('data-subtitle-writes', /.+/);
      await expect(state).not.toHaveAttribute('data-project-writes', /.+/);
      const tagged = await show(
        'changedReference&tagged',
        t('changed'),
        t('cancelOpen'),
      );
      await expect(tagged.locator('.error')).toHaveText(
        t('issue_referenceChangedWithLanguage'),
      );
      await page.keyboard.press('Escape');
      await expect(tagged).toBeHidden();
      const changed = await show(
        'changedReference',
        t('changed'),
        t('cancelOpen'),
      );
      await expect(changed.locator('.error')).toHaveText(
        t('issue_referenceChanged'),
      );
      await expect(changed).toContainText(
        '/Révisions/東京/' + 'tournage-'.repeat(12) + 'final.srt',
      );
      await changed
        .getByRole('button', { name: t('reload'), exact: true })
        .click();
      await expect(changed).toBeHidden();
      await expect(state).toHaveAttribute(
        'data-working-subtitle',
        '/captions.srt',
      );
      const media = await show('skipQuit', t('resolveMedia'), t('cancelOpen'));
      await expect(media.locator('.error')).toHaveText(
        t('issue_mediaUnavailable'),
      );
      await media
        .getByRole('button', { name: t('withoutMedia'), exact: true })
        .click();
      await expect(state).toHaveAttribute('data-exited', 'yes');
      await expect(state).not.toHaveAttribute('data-saved-subtitle', /.*/);
      const markers = await show('quitChangedMarkerMedia', t('videoChanged'));
      await markers
        .getByRole('button', { name: t('quitWithoutUpdate'), exact: true })
        .click();
      await expect(state).toHaveAttribute('data-exited', 'yes');
      await expect(state).not.toHaveAttribute('data-omitted-markers', 'true');
      const quit = await show('quit', t('subtitles'));
      await expect(quit).toContainText(t('update', { path: '/other.srt' }));
      await quit
        .getByRole('button', { name: t('updateProject'), exact: true })
        .click();
      await expect(state).toHaveAttribute('data-saved-subtitle', '/other.srt');
      await expect(state).toHaveAttribute('data-exited', 'yes');
    });
  }
}

for (const language of layoutLocales) {
  const ui = localeText(language);
  const t = ui.getFixedT(null, 'project');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [400, 300],
    [1100, 720],
  ] as const) {
    test(`project file issues ${language} at ${width}px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      for (const [cause, title] of [
        ['referenceUnavailable', 'missing'],
        ['originalChanged', 'reviewIssue'],
        ['originalUnavailable', 'reviewIssue'],
        ['packageUnavailable', 'reviewIssue'],
        ['markerMismatch', 'resolveMedia'],
        ['differentMedia', 'resolveMedia'],
        ['sampleMatch', 'resolveMedia'],
        ['verificationFailed', 'resolveMedia'],
      ] as const) {
        await page.goto(
          '/tests/frontend/projects/?language=' +
            query +
            '&referenceTrial=fileIssue&cause=' +
            cause,
        );
        const dialog = page.getByRole('dialog', {
          name: t(title),
          exact: true,
        });
        const action = (name: string) =>
          dialog.getByRole('button', { name, exact: true });
        const cancel = action(t('cancelOpen'));
        await expect(cancel).toBeFocused();
        await expect(dialog).toContainText('/Révisions/東京/');
        const error = dialog.locator('.error');
        await expect(error).toHaveText(t(`issue_${cause}`));
        if (cause.endsWith('Unavailable') || cause === 'verificationFailed')
          await expect(error).toHaveAttribute(
            'title',
            'EIO • original 東京.srt',
          );
        else await expect(error).not.toHaveAttribute('title');
        await expect(action(t('reload'))).toHaveCount(0);
        await expect(action(t('endReview'))).toHaveCount(
          title === 'reviewIssue' ? 1 : 0,
        );
        await expect(action(t('useMedia'))).toHaveCount(
          title === 'resolveMedia' && cause !== 'verificationFailed' ? 1 : 0,
        );
        await expect(action(t('withoutMedia'))).toHaveCount(
          title === 'resolveMedia' ? 1 : 0,
        );
        await checkPrompt(page, info, dialog, cancel, error, cause);
        await page.keyboard.press('Escape');
        await expect(dialog).toBeHidden();
        await expect(page.locator('body')).not.toHaveAttribute(
          'data-detached',
          'yes',
        );
      }
    });
    test(`project open errors ${language} at ${width}px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/projects/?language=' +
          query +
          '&referenceTrial=failedOpen',
      );
      const body = page.locator('body');
      await expect(body).toHaveAttribute('data-ready-for-open', 'yes');
      await page.evaluate(() => document.fonts.ready);
      const footer = page.locator('footer');
      const message = footer.locator('.message');
      for (const size of ['normal', 'large']) {
        if (size === 'large')
          await page.addStyleTag({
            content: 'footer,footer .message{font-size:16px!important}',
          });
        await footer.scrollIntoViewIfNeeded();
        await expectStableLayout(body, 'footer,footer .message', async () => {
          for (const [cause, key] of [
            ['read', 'openRead'],
            ['tooLarge', 'tooLarge'],
            ['invalid', 'openInvalid'],
            ['readSubtitles', 'openReadSubtitles'],
            ['invalidSubtitles', 'openInvalidSubtitles'],
            ['protectedSource', 'openProtected'],
            ['replaced', 'openReplaced'],
            ['future', 'openFailed'],
          ] as const) {
            await body.evaluate((el, cause) => {
              el.setAttribute('data-open-failure', cause);
              window.dispatchEvent(new Event('vsf-test-failed-open'));
            }, cause);
            await expect(message).toHaveText(t(key));
            await expect(message).toHaveAttribute(
              'title',
              'EACCES • Été <b>東京</b>.srt',
            );
            await expect(message.locator('b')).toHaveCount(0);
            expect(
              await message.evaluate(
                (el) =>
                  el.scrollWidth <= el.clientWidth + 1 &&
                  el.scrollHeight <= el.clientHeight + 1,
              ),
            ).toBe(true);
            await footer.screenshot({
              path: info.outputPath(cause + '-' + size + '.png'),
            });
          }
        });
      }
      await expect(body).toHaveAttribute(
        'data-working-subtitle',
        '/captions.srt',
      );
      await expect(body).not.toHaveAttribute('data-detached', 'yes');
    });
    test(`project save refusal ${language} at ${width}px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const state = page.locator('body');
      const base =
        '/tests/frontend/projects/?language=' + query + '&referenceTrial=';
      for (const mode of [
        'busy',
        'writeFailure',
        'partialConflict',
        'diskConflict',
      ]) {
        const quitting = mode === 'diskConflict';
        await page.goto(
          base +
            (quitting
              ? 'failedQuit&diskConflict'
              : 'destinations&protected&partial&rules&' + mode),
        );
        if (!quitting) {
          await page
            .getByLabel(ui.t('workspace:saveMenu'), { exact: true })
            .selectOption('saveProjectAs');
          await page
            .getByRole('button', { name: t('saveBoth'), exact: true })
            .click();
        }
        const dialog = page.getByRole('dialog', {
          name: t('failure'),
          exact: true,
        });
        const cancel = dialog.getByRole('button', {
          name: t(quitting ? 'cancelQuit' : 'dismiss'),
          exact: true,
        });
        await expect(cancel).toBeFocused();
        const error = dialog.locator('.error');
        await expect(error).toHaveText(
          quitting
            ? t('changedOnDisk', { action: ui.t('actions:saveProjectAs') })
            : mode === 'partialConflict'
              ? t('afterSubtitleSave', {
                  dismiss: t('dismiss'),
                  action: ui.t('actions:saveProjectAs'),
                })
              : mode === 'busy'
                ? ui.t('workspace:saveBusy')
                : t('saveWrite', { detail: 'Été <b>東京</b> • EACCES' }),
        );
        await expect(error.locator('b')).toHaveCount(0);
        if (!quitting)
          await expect(dialog).toContainText(
            t('partial', { path: '/copy.srt', project: '/copy.vsfproject' }),
          );
        await checkPrompt(page, info, dialog, cancel, error, mode);
        if (quitting) {
          await cancel.click();
          await expect(dialog).toBeHidden();
          await expect(state).not.toHaveAttribute('data-exited', 'yes');
        } else {
          await dialog
            .getByRole('button', { name: t('retryProject'), exact: true })
            .click();
          await expect(page.locator('footer')).toContainText(t('bothSaved'));
          await expect(state).toHaveAttribute('data-subtitle-writes', '1');
          await expect(state).toHaveAttribute('data-project-writes', '2');
          await expect(state).toHaveAttribute(
            'data-saved-subtitle',
            '/copy.srt',
          );
        }
      }
    });
  }
}
