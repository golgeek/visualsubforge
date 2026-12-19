import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`authoring notices ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const host = page.locator('#test');
      const dialog = page.getByRole('dialog');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const editor = page.locator('.editor');
      const bar = page.locator('main > footer');
      const status = bar.locator('.message');
      const undo = text.t('actions:undo');
      for (const feature of ['styles', 'fonts', 'plugins'] as const) {
        const t = text.getFixedT(null, feature);
        for (const large of [false, true]) {
          await page.goto(
            '/tests/frontend/cue-editor/?groupMenu&authoring&language=' + query,
          );
          await expect(editor.locator('textarea')).toHaveValue('Red title');
          await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
          const wave = page.locator('.wavecanvas canvas');
          // Reopen the editor from a partially visible waveform on short screens.
          await wave.evaluate((el: HTMLCanvasElement) => {
            el.focus({ preventScroll: true });
            if (innerHeight === 300) {
              const box = el.getBoundingClientRect();
              window.scrollBy(0, box.top + box.height / 2);
            }
          });
          await expect(wave).toBeFocused();
          const scroll = await page.evaluate(() => scrollY);
          await page.keyboard.press('Control+k');
          await dialog.locator('input').first().fill(feature);
          await dialog.locator('[data-action="' + feature + '"]').click();
          if (feature === 'styles') {
            await button(t('edit')).click();
            await dialog
              .getByRole('textbox', {
                name: t('input', { field: t('field_fontsize') }),
                exact: true,
              })
              .fill('42');
            await button(t('preview')).click();
          } else if (feature === 'fonts') {
            await button(t('addFile')).click();
          } else {
            await button(t('choose')).click();
            await button(t('previewFixes')).click();
          }
          const accept = button(t('accept'));
          await expect(accept).toBeEnabled();
          if (large)
            await page.addStyleTag({
              content:
                'main > footer,main > footer span{font-size:16px!important}',
            });
          await accept.scrollIntoViewIfNeeded();
          await page.evaluate(async () => {
            await document.fonts.ready;
          });
          const message = t('appliedNotice', { undo });
          await expectStableLayout(editor, '.editorfooter button', async () => {
            await accept.click();
            await expect(dialog).toHaveCount(0);
            await expect(status).toHaveText(message);
          });
          await expect(wave).toBeFocused();
          expect(await page.evaluate(() => scrollY)).toBe(scroll);
          await expect(status.locator('span')).toHaveAttribute(
            'title',
            message,
          );
          await expect(host).toHaveAttribute(
            'data-accepted',
            feature.slice(0, -1) + '_accept',
          );
          await bar.scrollIntoViewIfNeeded();
          expect(
            await status.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
          await bar.screenshot({
            path: info.outputPath((large ? 'large-' : '') + feature + '.png'),
          });
          if (feature === 'plugins')
            await expect(editor.locator('textarea')).toHaveValue('Red title!');
          const revert = editor.getByRole('button', {
            name: undo,
            exact: true,
          });
          await revert.click();
          await expect(revert).toBeDisabled();
          await expect(editor.locator('textarea')).toHaveValue('Red title');
        }
      }
    });
  }
}
