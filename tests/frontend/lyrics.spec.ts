import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';
for (const lang of layoutLocales) {
  const t = localeText(lang).getFixedT(null, 'styles');
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test('Time a lyric ' + lang + ' ' + width, async ({ page }, info) => {
      await page.setViewportSize({ width, height });
      await page.goto(
        '/tests/frontend/lyrics/?language=' +
          (lang === 'pseudo' ? 'en&pseudo' : lang),
      );
      const host = page.locator('#test');
      const dialog = page.getByRole('dialog', { name: t('lyricTitle') });
      const button = (name: string) =>
        dialog.getByRole('button', { name, exact: true });
      const words = dialog.getByRole('textbox');
      await expect(words).toHaveValue('東京');
      await expect(dialog.locator('path.audio')).toBeAttached();
      await words.press('Home');
      await words.press('ArrowRight');
      await button(t('lyricSplit')).click();
      await expect(words).toHaveValue('京');
      await dialog.getByLabel(t('lyricSweep')).check();
      await dialog.locator('.strip button').first().click();
      const loop = button(t('lyricLoop'));
      await loop.focus();
      await expectStableLayout(
        dialog,
        'header button,footer button',
        async () => {
          await loop.press('Enter');
          await expect(host).toHaveAttribute(
            'data-command',
            JSON.stringify({
              kind: 'startRun',
              start: 13,
              end: 15,
              looping: true,
              audition: 'whole',
            }),
          );
          await expect(button(t('lyricStop'))).toBeFocused();
          await page.keyboard.press('t');
          await expect(words).toHaveValue('京');
          await expect(dialog.getByRole('spinbutton')).toHaveValue('110');
        },
      );
      await button(t('lyricRest')).click();
      await expect(words).toHaveValue('');
      await button('+10 ms').click();
      await expect(dialog.getByRole('spinbutton')).toHaveValue('11');
      await button(t('lyricStop')).click();
      await expect(host).toHaveAttribute('data-command', '{"kind":"stopRun"}');
      await dialog.locator('.strip button').last().click();
      await dialog.getByRole('slider').first().fill('150');
      expect(
        await dialog.evaluate((el) =>
          [el, ...el.querySelectorAll('header,footer,.body,fieldset,button')]
            .filter((e) => e.scrollWidth > e.clientWidth + 1)
            .map((e) => e.tagName),
        ),
      ).toEqual([]);
      await dialog.screenshot({ path: info.outputPath('lyrics.png') });
      await expect(host).toHaveAttribute('data-reads', '1');
      await button(t('lyricApply')).click();
      await expect(host).toHaveAttribute('data-edit', 'updated');
      expect(JSON.parse((await host.getAttribute('data-parts'))!)).toEqual([
        { text: '東', cs: 90, sweep: false },
        { text: '', cs: 11, sweep: false },
        { text: '京', cs: 99, sweep: true },
      ]);
    });
  }
}
test('Timing locks and composite effects', async ({ page }) => {
  const t = localeText('en').getFixedT(null, 'styles');
  await page.goto('/tests/frontend/lyrics/?language=en&locked');
  await expect(
    page.getByRole('button', { name: t('lyricSplit') }),
  ).toBeDisabled();
  await expect(page.getByRole('textbox')).toBeEnabled();
  await page.goto('/tests/frontend/lyrics/?language=en&complex');
  await expect(page.getByRole('status')).toHaveText(t('lyricUnsupported'));
  await expect(
    page.getByRole('button', { name: t('lyricApply') }),
  ).toBeDisabled();
});

test('Nudge the endpoint on a fixed ruler and discard a replaced waveform', async ({
  page,
}) => {
  await page.goto('/tests/frontend/lyrics/?language=en&replaced');
  const end = page.getByRole('slider', { name: 'End in phrase' });
  await expect(page.locator('#test')).toHaveAttribute('data-reads', '1');
  await expect(page.locator('path.audio')).toHaveCount(0);
  await end.focus();
  await expectStableLayout(
    page.getByRole('dialog'),
    '.phrase,footer button',
    async () => {
      await end.press('ArrowLeft');
      await expect(end).toHaveValue('199');
      await expect(end).toHaveAttribute('aria-valuetext', '1990 ms');
    },
  );
});
