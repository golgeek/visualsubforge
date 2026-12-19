import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';

for (const language of layoutLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'layout');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`pane dividers ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/cue-editor/?groupMenu&language=' + query,
      );
      await expect(page.locator('.issue-strip .issue').first()).toBeVisible();
      const workspace = page.locator('.workspace');
      const wave = workspace.locator('[data-splitter="waveform"]');
      const preview = workspace.locator('[data-splitter="preview"]');
      const editor = workspace.locator('[data-splitter="editor"]');
      for (const pane of ['waveform', 'preview', 'editor'] as const) {
        const divider = workspace.locator('[data-splitter="' + pane + '"]');
        const label = t(`resize_${pane}`);
        await expect(divider).toHaveAttribute('aria-label', label);
        await expect(divider).toHaveAttribute(
          'title',
          t('resizeHint', { label }),
        );
        if (width === 400) await expect(divider).toBeHidden();
        else await expect(divider).toHaveAccessibleName(label);
      }
      const check = async (large: boolean) => {
        if (width === 1100) {
          await expect(preview).toHaveCSS('grid-row-start', 'previewResize');
          await expect(editor).toHaveCSS('grid-row-start', 'editorResize');
          await expect(wave).toHaveCSS('width', '6px');
          await expect(preview).toHaveCSS('height', '6px');
          await expect(editor).toHaveCSS('height', '6px');
          await editor.focus();
        }
        await page.screenshot({
          path: info.outputPath((large ? 'large-' : '') + 'panes.png'),
        });
      };
      await check(false);
      const style = await page.addStyleTag({
        content:
          '.editor button,.transport button,.splitter{font-size:16px!important}',
      });
      await check(true);
      await style.evaluate((el) => el.parentNode?.removeChild(el));
      if (width === 400) return;
      const x = () => wave.evaluate((el) => el.getBoundingClientRect().x);
      const before = await x();
      await wave.press('ArrowLeft');
      await expect.poll(x).toBeLessThan(before);
      await wave.press('ArrowRight');
      await expect.poll(x).toBeCloseTo(before, 0);
      const button = page.getByRole('button', {
        name: text.t('editor:moveAbove'),
        exact: true,
      });
      await button.click();
      await expect(workspace).toHaveClass(/editor-above/);
      await expect(editor).toHaveCSS('grid-row-start', 'editorResize');
      const y = await editor.evaluate(
        (el) => el.getBoundingClientRect().bottom,
      );
      expect(
        await workspace
          .locator('.subtitle-panel')
          .evaluate((el) => el.getBoundingClientRect().top),
      ).toBeCloseTo(y, 0);
    });
  }
}
