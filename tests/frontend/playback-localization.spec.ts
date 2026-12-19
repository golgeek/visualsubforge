import { expect, test, type Locator } from '@playwright/test';

async function fits(area: Locator) {
  await expect(area).toBeVisible();
  expect(
    await area.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
}
for (const language of ['en', 'fr', 'pseudo']) {
  const fr = language === 'fr';
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized playback ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const url = '/tests/frontend/fast-editing/?preview=' + query;
      const transport = page.locator('.transport');
      const video = page.locator('.video-panel');
      const diagnostics = page.locator('.diagnostics');
      const capture = async (area: Locator, key: string) => {
        await fits(area);
        if (area === transport) {
          await expect
            .poll(() =>
              area.evaluate((el) => el.scrollHeight - el.clientHeight),
            )
            .toBeLessThanOrEqual(1);
          await expect
            .poll(() =>
              area.evaluate((el) => {
                const table = document.querySelector('.list-controls');
                if (!table) return Infinity;
                return (
                  el.getBoundingClientRect().bottom -
                  table.getBoundingClientRect().top
                );
              }),
            )
            .toBeLessThanOrEqual(1);
        }
        await area.screenshot({ path: info.outputPath(key + '.png') });
      };
      const large = () =>
        page.addStyleTag({
          content: `
        .transport :is(label,span:not(.sr-only),b,select),.diagnostics,.diagnostics :is(strong,button,select),.video-panel :is(strong,p) {
          font-size:16px !important;
        }`,
        });
      await page.goto(url);
      const pause = transport.locator('.transport-icon').nth(1);
      await expect(pause).toBeEnabled();
      await expect(transport.locator('output')).toHaveText('00:00:05,000');
      const tracks = transport.getByRole('combobox');
      if (fr) {
        await expect(tracks).toHaveAccessibleName('Piste audio');
        await expect(transport.getByRole('group')).toHaveAccessibleName(
          'Opérations sur les sous-titres',
        );
        await expect(
          transport.getByRole('group').locator('button').first(),
        ).toHaveAccessibleName('Créer un sous-titre');
        await expect(video.getByRole('slider')).toHaveAccessibleName(
          'Barre de recherche vidéo',
        );
        await expect(video.getByRole('slider')).toHaveAttribute(
          'aria-valuetext',
          /^5\.00 s$/,
        );
        await expect(transport).toContainText('Changements de plan');
      }
      await capture(transport, 'transport');
      await tracks.selectOption('2');
      await expect(tracks).toHaveValue('2');
      await expect(tracks.locator('option:checked')).toHaveText('日本語');
      await pause.click();
      await expect(pause).toHaveAccessibleName(
        fr ? 'Reprendre' : language === 'en' ? 'Resume' : /Reesuumee/,
      );
      await large();
      await capture(transport, 'large');
      await page.keyboard.press('Control+k');
      const dialog = page.locator('dialog[open]');
      await dialog.locator('input').first().fill('Playback Diagnostics');
      await dialog.locator('[data-action="diagnostics"]').click();
      const close = diagnostics.getByRole('button');
      await expect(close).toBeInViewport({ ratio: 1 });
      if (fr) {
        await expect(diagnostics).toHaveAccessibleName('Diagnostic de lecture');
        await expect(diagnostics).toContainText('Lecture en pause');
        await expect(close).toHaveAccessibleName('Fermer le diagnostic');
      }
      const decoder = diagnostics.getByRole('combobox');
      await decoder.selectOption({ index: 0 });
      await expect(diagnostics.locator('#decoder-fallback')).toBeVisible();
      await capture(diagnostics, 'diagnostics');
      const end = diagnostics.locator('p').last();
      await end.scrollIntoViewIfNeeded();
      await expect(end).toBeInViewport({ ratio: 1 });
      await capture(diagnostics, 'end');
      await decoder.selectOption({ index: 1 });
      await expect(diagnostics.locator('#decoder-fallback')).toHaveCount(0);
      await close.focus();
      await page.keyboard.press('Enter');
      await expect(diagnostics).toHaveCount(0);
      await pause.click();
      const loop = transport.locator('.transport-icon').nth(3);
      await loop.click();
      await expect(loop).toHaveAttribute('aria-pressed', 'true');
      if (fr) await expect(loop).toHaveAccessibleName('Désactiver la boucle');
      await loop.click();
      await expect(loop).toHaveAttribute('aria-pressed', 'false');
      const stop = transport.locator('.transport-icon').nth(2);
      await stop.click();
      await expect(stop).toBeDisabled();
      await transport.locator('.cue-operationbar button').first().click();
      const footer = page.locator('main > footer');
      if (fr) await expect(footer).toContainText('Sous-titre créé');
      await expect(page.locator('[data-cue-id="1"]').first()).toBeVisible();
      await capture(footer, 'created');
      await page.locator('[data-cue-id="1"]').first().dblclick();
      await expect(transport.locator('.range b').last()).toHaveText(
        '00:00:02,000',
      );
      await capture(transport, 'range');
      for (const empty of ['empty', 'unavailable']) {
        await page.goto(
          url + '&empty' + (empty === 'unavailable' ? '&unavailable' : ''),
        );
        await expect(page.locator('.toolbar nav button').first()).toBeEnabled();
        await large();
        if (fr)
          await expect(video).toContainText(
            empty === 'empty'
              ? 'Ouvrez un média'
              : 'Lecture vidéo indisponible',
          );
        await capture(video, empty);
      }
      await page.goto(
        '/tests/frontend/timeline-overview/?preview&partial&language=' + query,
      );
      const overview = page.getByRole('slider').first();
      if (fr)
        await expect(overview).toHaveAttribute(
          'aria-valuetext',
          /détection des changements de plan incomplète/,
        );
      await capture(overview, 'partial');
    });
  }
}
