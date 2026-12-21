import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'workspace');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  test(`localized unsaved changes ${language}`, async ({ page }, info) => {
    const host = page.locator('#test');
    const dialog = page.getByRole('dialog');
    const button = (name: string) =>
      dialog.getByRole('button', { name, exact: true });
    const normal = { width: 1100, height: 720 };
    const command = async (event: string, detail: string) => {
      await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
      await host.evaluate(
        (el, { event, detail }) =>
          el.dispatchEvent(new CustomEvent(event, { detail })),
        { event, detail },
      );
    };
    const capture = async (name: string) => {
      await expect(button(t('cancel'))).toBeFocused();
      await page.evaluate(() => document.fonts.ready);
      for (const size of [normal, { width: 400, height: 300 }]) {
        await page.setViewportSize(size);
        for (const large of [false, true]) {
          const style = large
            ? await page.addStyleTag({
                content: 'dialog[open]{font-size:16px!important}',
              })
            : null;
          const warnings = dialog.locator('section');
          await warnings.evaluate((el) => (el.scrollTop = 0));
          const scroll = await warnings.evaluate(
            (el) => el.scrollHeight > el.clientHeight + 1,
          );
          const shot = async (suffix: string) => {
            for (const action of await dialog.getByRole('button').all())
              await expect(action).toBeInViewport({ ratio: 1 });
            expect(
              await dialog.evaluate((el) =>
                [el, ...el.querySelectorAll('button, section, h2')].every(
                  (node) => node.scrollWidth <= node.clientWidth + 1,
                ),
              ),
            ).toBe(true);
            expect(
              await button(t('cancel')).evaluate((el) => {
                const range = document.createRange();
                range.selectNodeContents(el);
                return range.getClientRects().length;
              }),
            ).toBe(1);
            await dialog.screenshot({
              path: info.outputPath(
                name +
                  '-' +
                  size.width +
                  (large ? '-large' : '') +
                  suffix +
                  '.png',
              ),
            });
          };
          await shot('');
          if (scroll) {
            await expectStableLayout(
              dialog,
              'h2,.dialog-actions button',
              async () => {
                await warnings.evaluate(
                  (el) => (el.scrollTop = el.scrollHeight),
                );
                await expect(warnings.locator('p').last()).toBeInViewport();
              },
            );
            await shot('-end');
          }
          if (style)
            await style.evaluate((el) => (el as HTMLStyleElement).remove());
        }
      }
      await page.setViewportSize(normal);
    };
    await page.setViewportSize(normal);
    await page.goto(
      '/tests/frontend/cue-editor/?groupMenu&markers&dirtySubtitle&language=' +
        query,
    );
    await page
      .getByRole('button', { name: text.t('waveform:fit'), exact: true })
      .click();
    await page.locator('.wavecanvas canvas').press('Shift+F10');
    const markerPrefix = text.t('cueMenu:addAt', { time: '%' }).split('%')[0]!;
    await page.getByRole('menuitem', { name: markerPrefix }).click();
    await expect(
      page.getByText(t('unsavedScenes'), { exact: true }),
    ).toBeVisible();
    await host.dispatchEvent('fixture-playback-error');
    await expect(host).toHaveAttribute('data-error-polled', 'true');
    const quit = () => command('fixture-native-clipboard', 'quit');
    await quit();
    await expect(dialog).toHaveAccessibleName(t('projectLabel'));
    await expect(dialog).toContainText(t('keepWorkspace'));
    await capture('both');
    await button(t('saveSubtitleEdits')).click();
    await expect(host).toHaveAttribute(
      'data-saved-subtitle',
      '/temp/captions.srt',
    );
    await expect(host).not.toHaveAttribute('data-quit-discard', /.+/);
    await quit();
    await expect(button(t('saveProjectEdits'))).toBeDisabled();
    await expect(dialog).not.toContainText(t('discardSubtitleWarning'));
    await capture('markers');
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(host).not.toHaveAttribute('data-quit-discard', /.+/);
    await page.goto(
      '/tests/frontend/version-comparison/?draftSafety&reviewDrafts&removalLanguage=' +
        query,
    );
    await page.locator('button.comparison').click();
    const rows = page
      .locator('article')
      .filter({ has: page.locator('button.revert') });
    await expect(rows).toHaveCount(3);
    const open = () => command('fixture-command', 'openSubtitles');
    const comment = async (index: number, value: string) => {
      const row = rows.nth(index);
      await row.locator('button.comment-action').click();
      await row.locator('textarea').fill(value);
    };
    await comment(0, 'First draft');
    await open();
    await expect(dialog).toHaveAccessibleName(t('unsentLabel'));
    await expect(dialog).toContainText(t('unsentWarning', { count: 1 }));
    await expect(dialog.getByRole('button')).toHaveCount(2);
    await capture('unsent');
    await button(t('cancel')).click();
    await expect(rows.first().locator('textarea')).toHaveValue('First draft');
    await comment(1, 'Second draft');
    await open();
    await expect(dialog).toContainText(t('unsentWarning', { count: 2 }));
    await capture('plural');
    await page.keyboard.press('Escape');
    await expect(rows.nth(1).locator('textarea')).toHaveValue('Second draft');
    // The last two rows share a change key. Reverting it detaches the
    // second comment from its row, but the unsent list must retain it.
    await rows.last().locator('button.revert').click();
    await expect(rows).toHaveCount(1);
    await host.evaluate(
      (el) => ((el as HTMLElement).dataset.rejectSave = 'true'),
    );
    await open();
    await expect(dialog).toHaveAccessibleName(t('subtitleLabel'));
    await expect(dialog).toContainText(t('unsentWarning', { count: 2 }));
    await expect(dialog).toContainText(t('discardSubtitleWarning'));
    await capture('combined');
    await button(t('saveChanges')).click();
    await expect(page.getByText(/Save refused/).first()).toBeVisible();
    await page.locator('button.drafts').click();
    const drafts = page.locator('.unsent textarea[readonly]');
    await expect(drafts).toHaveCount(2);
    await expect(drafts.nth(0)).toHaveValue('First draft');
    await expect(drafts.nth(1)).toHaveValue('Second draft');
  });
}
