import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';

for (const language of layoutLocales) {
  const t = localeText(language).getFixedT(null, 'plugins');
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`plugin proposal warnings ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const dialog = page.getByRole('dialog');
      const rows = dialog.getByRole('article');
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      for (const fixture of ['changes', 'hooks&compact']) {
        const compact = fixture !== 'changes';
        await page.goto(
          '/tests/frontend/plugins/?vssFolder&' +
            fixture +
            '&language=' +
            query,
        );
        await button(t(compact ? 'draftPreview' : 'previewFixes')).click();
        await expect(rows.nth(1)).toBeVisible();
        await expect(rows.first().getByRole('note')).toHaveCount(0);
        const expected = [t('markupChanged')];
        if (!compact)
          expected.push(
            t('splitFirst'),
            t('splitSecond') + ' ' + t('markupPlacement'),
            t('markupLarge'),
          );
        await page.evaluate(() => document.fonts.ready);
        for (const scale of ['base', 'large']) {
          if (scale === 'large')
            await page.addStyleTag({
              content:
                'dialog :is(button,h3,h4,p,strong,pre,.pager){font-size:16px!important}',
            });
          for (const [index, text] of expected.entries()) {
            const note = rows.nth(index + 1).getByRole('note');
            await expect(note).toHaveText(text);
            await note.evaluate((el) => el.scrollIntoView({ block: 'center' }));
            await expect(note).toBeInViewport({ ratio: 1 });
            const visible = await note.evaluate((el) => {
              const rect = el.getBoundingClientRect();
              return [rect.top + 2, rect.bottom - 2].every((y) =>
                el.contains(
                  document.elementFromPoint(rect.left + rect.width / 2, y),
                ),
              );
            });
            await dialog.screenshot({
              path: info.outputPath(
                (compact ? 'compact' : 'full') +
                  '-' +
                  scale +
                  '-' +
                  index +
                  '.png',
              ),
            });
            expect
              .soft(visible, 'warning hidden by a sticky control')
              .toBe(true);
            expect(
              await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
            ).toBeLessThanOrEqual(1);
          }
          const accept = button(t(compact ? 'applyAll' : 'accept'));
          await expect(accept).toBeEnabled();
          await accept.scrollIntoViewIfNeeded();
          await expect(accept).toBeInViewport({ ratio: 1 });
          if (compact)
            await dialog.screenshot({
              path: info.outputPath('actions-' + scale + '.png'),
            });
        }
      }
    });
  }
}
