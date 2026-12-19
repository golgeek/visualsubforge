import { expect, test } from '@playwright/test';

for (const language of ['en', 'fr', 'pseudo']) {
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized start ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const french = language === 'fr';
      const options =
        language === 'pseudo' ? 'language=en&pseudo' : 'language=' + language;
      await page.goto(
        '/tests/frontend/start-screen/?preview&recent&region=US&' + options,
      );
      const start = page.locator('.start-screen');
      const buttons = start.locator('.actions button');
      await expect(buttons.first()).toBeEnabled();
      await expect(page.locator('html')).toHaveAttribute(
        'lang',
        french ? 'fr' : 'en',
      );
      const list = start.locator('.recent');
      const entries = list.locator('li');
      await expect(entries).toHaveCount(3);
      if (language !== 'pseudo') {
        await expect(start).toHaveAccessibleName(
          french ? 'Commencer le sous-titrage' : 'Start subtitling',
        );
        await expect(list).toHaveAccessibleName(
          french ? 'Fichiers récents' : 'Recent work',
        );
        await expect(entries.first().locator('.forget')).toHaveAccessibleName(
          french
            ? 'Retirer Été.srt des fichiers récents'
            : 'Remove Été.srt from recent work',
        );
        await expect(entries.first()).toContainText(
          french ? 'avr. 20, 2027' : 'Apr 20, 2027',
        );
        for (const [index, text] of (french
          ? [
              '0 sous-titre · 0 problème',
              '1 sous-titre · 1 problème',
              '2 sous-titres · 2 problèmes',
            ]
          : ['0 cues · 0 issues', '1 cue · 1 issue', '2 cues · 2 issues']
        ).entries()) {
          await expect(entries.nth(index)).toContainText(text);
        }
        await expect(entries.nth(1)).toContainText(
          french ? 'Aucun changement de plan' : 'Quick found no cuts',
        );
      }
      const overflow = async () => {
        for (const area of [start, list, start.locator('.welcome')]) {
          expect(
            await area.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
        }
      };
      await overflow();
      await page.screenshot({
        path: info.outputPath('start.png'),
        fullPage: true,
      });
      for (const button of await buttons.all()) {
        await button.focus();
        await expect(button).toBeInViewport();
      }
      await page.addStyleTag({
        content:
          '.start-screen {font-size: 1.25em} .start-screen h1 {font-size:40px} .start-screen .lead {font-size:20px}',
      });
      await overflow();
      const remove = entries.nth(1).locator('.forget');
      await remove.focus();
      await expect(remove).toBeInViewport();
      await page.screenshot({
        path: info.outputPath('expanded.png'),
        fullPage: true,
      });
      await remove.press('Enter');
      await expect(entries).toHaveCount(0);
      if (language !== 'pseudo')
        await expect(list).toContainText(
          french
            ? 'Les fichiers ouverts apparaîtront ici.'
            : 'Opened work will appear here.',
        );
    });
  }
}

test('a missing French key falls back individually and a rejected load retains retry', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.goto(
    '/tests/frontend/start-screen/?preview&language=fr-CA&partial&recentError',
  );
  const start = page.locator('.start-screen');
  await expect(
    start.getByRole('button', { name: 'Ouvrir…', exact: true }),
  ).toBeEnabled();
  await expect(
    start.getByRole('button', { name: 'New subtitles' }),
  ).toBeEnabled();
  await expect(
    start.getByRole('button', {
      name: 'Recharger la liste des fichiers récents',
    }),
  ).toBeVisible();
  await expect(start.getByRole('alert')).toContainText('EIO');
  await start
    .locator('.actions')
    .screenshot({ path: info.outputPath('fallback.png') });
});

for (const language of ['en', 'fr', 'pseudo']) {
  test(`localized recovery ${language}`, async ({ page }, info) => {
    const french = language === 'fr';
    const options =
      language === 'pseudo' ? 'language=en&pseudo' : 'language=' + language;
    await page.goto(
      '/tests/frontend/start-screen/?preview&recovery&' + options,
    );
    const card = page.locator('.start-screen .recovery');
    const recover = card.getByRole('button').first();
    await expect(recover).toBeEnabled();
    await card.getByRole('button').last().click();
    await expect(card.locator('.confirmation')).toBeVisible();
    if (language !== 'pseudo') {
      await expect(card).toHaveAccessibleName(
        french ? 'Récupération des sous-titres' : 'Subtitle recovery',
      );
      await expect(recover).toHaveAccessibleName(
        french ? 'Récupérer' : 'Recover',
      );
    }
    const sizes = [
      { width: 1100, height: 720 },
      { width: 400, height: 300 },
    ];
    for (const size of sizes) {
      await page.setViewportSize(size);
      await expect(card.getByRole('button').last()).toBeFocused();
      await expect(card.getByRole('button').last()).toBeInViewport({
        ratio: 1,
      });
      expect(
        await card.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await page.screenshot({
        path: info.outputPath('card-' + size.width + '.png'),
        fullPage: true,
      });
    }
    await card.getByRole('button').last().click();
    await recover.click();
    await page
      .getByRole('button', {
        name: french
          ? 'Récupération'
          : language === 'en'
            ? 'Recovery'
            : /Reecooveery/,
      })
      .click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toBeVisible();
    for (const size of sizes) {
      await page.setViewportSize(size);
      await dialog.getByRole('button').last().focus();
      await expect(dialog.getByRole('button').last()).toBeInViewport({
        ratio: 1,
      });
      expect(
        await dialog.evaluate((el) => el.scrollWidth - el.clientWidth),
      ).toBeLessThanOrEqual(1);
      await page.screenshot({
        path: info.outputPath('dialog-' + size.width + '.png'),
      });
    }
    await page.addStyleTag({
      content: 'dialog .recovery, dialog button {font-size: 17px !important}',
    });
    const close = dialog.getByRole('button').last();
    await expect(close).toBeInViewport({ ratio: 1 });
    const discard = dialog.locator('.recovery button').last();
    await discard.focus();
    await expect(discard).toBeInViewport({ ratio: 1 });
    expect(
      await dialog
        .locator('.recovery')
        .evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    await page.screenshot({ path: info.outputPath('dialog-larger.png') });
    await page.keyboard.press('Escape');
    await expect(dialog).not.toBeVisible();
  });
}

test('localized start uses the saved command shortcut and omits an unbound hint', async ({
  page,
}) => {
  const url = '/tests/frontend/start-screen/?preview&language=fr&paletteKey=';
  const hint = page.locator('.start-screen .welcome p:not(.lead)');
  await page.goto(url + encodeURIComponent('CmdOrCtrl+Shift+Y'));
  await expect(hint).toContainText(/Ctrl\+Shift\+Y|⇧⌘Y/);
  await page.goto(url);
  await expect(
    page.locator('.start-screen .actions button').first(),
  ).toBeEnabled();
  await expect(hint).toHaveCount(0);
});
