import { textView } from './ipc-contract-samples';
import { allLocales, localeText } from './locale-cases';
import { expect, test } from '@playwright/test';

test('French recent files use Canadian French date and time together', async ({
  page,
}, info) => {
  await page.goto(
    '/tests/frontend/start-screen/?preview&recent&region=CA&language=fr',
  );
  const first = page.locator('.recent li').first();
  await expect(first).toContainText('20 avr. 2027, 15 h 22');
  await first.screenshot({ path: info.outputPath('canada.png') });
});

for (const language of allLocales) {
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized start ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const text = localeText(language);
      const options =
        language === 'pseudo' ? 'language=en&pseudo' : 'language=' + language;
      await page.goto(
        '/tests/frontend/start-screen/?preview&recent&region=US&' + options,
      );
      const start = page.locator('.start-screen');
      const buttons = start.locator('.actions button');
      await expect(buttons.first()).toBeEnabled();
      await expect(page.locator('html')).toHaveAttribute('lang', text.language);
      const list = start.locator('.recent');
      const entries = list.locator('li');
      await expect(entries).toHaveCount(3);
      await expect(start).toHaveAccessibleName(text.t('start:title'));
      await expect(list).toHaveAccessibleName(text.t('start:recent'));
      await expect(entries.first().locator('.forget')).toHaveAccessibleName(
        text.t('start:forget', { filename: 'Été.srt' }),
      );
      if (language === 'en' || language === 'fr') {
        await expect(entries.first()).toContainText(
          language === 'fr' ? '20 avr. 2027' : 'Apr 20, 2027',
        );
      }
      for (const count of [0, 1, 2]) {
        await expect(entries.nth(count)).toContainText(
          text.t('start:cues', { count }) +
            ' · ' +
            text.t('start:issues', { count }),
        );
      }
      await expect(entries.nth(1)).toContainText(text.t('scenes:quickEmpty'));
      const profile = entries.first().locator('small[title]');
      await expect(profile).toContainText(text.t('profiles:defaultName'));
      await expect(entries.nth(1)).toContainText(textView.profileName);
      const captureName = async (suffix: string) => {
        await profile.scrollIntoViewIfNeeded();
        await expect(profile).toBeInViewport();
        await entries
          .first()
          .screenshot({ path: info.outputPath('profile' + suffix + '.png') });
      };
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
      await captureName('');
      for (const button of await buttons.all()) {
        await button.focus();
        await expect(button).toBeInViewport();
      }
      await page.addStyleTag({
        content:
          '.start-screen {font-size: 1.25em} .start-screen h1 {font-size:40px} .start-screen .lead {font-size:20px}',
      });
      await overflow();
      await captureName('-large');
      const remove = entries.nth(1).locator('.forget');
      await remove.focus();
      await expect(remove).toBeInViewport();
      await page.screenshot({
        path: info.outputPath('expanded.png'),
        fullPage: true,
      });
      await remove.press('Enter');
      await expect(entries).toHaveCount(0);
      await expect(list).toContainText(text.t('start:empty'));
    });
  }
}

test('a missing French key falls back individually and a rejected load retains retry', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1100, height: 720 });
  await page.goto(
    '/tests/frontend/start-screen/?preview&language=fr&partial&recentError',
  );
  const start = page.locator('.start-screen');
  await expect(
    start.getByRole('button', {
      name: localeText('fr').t('start:open'),
      exact: true,
    }),
  ).toBeEnabled();
  await expect(
    start.getByRole('button', { name: 'New subtitles' }),
  ).toBeEnabled();
  await expect(
    start.getByRole('button', {
      name: localeText('fr').t('start:reload'),
    }),
  ).toBeVisible();
  await expect(start.getByRole('alert')).toContainText('EIO');
  await start
    .locator('.actions')
    .screenshot({ path: info.outputPath('fallback.png') });
});

for (const language of allLocales) {
  test(`recovery dates follow delayed preferences ${language}`, async ({
    page,
  }) => {
    const text = localeText(language);
    const query = language === 'pseudo' ? 'en&pseudo' : language;
    await page.goto(
      '/tests/frontend/start-screen/?preview&recent&recovery&holdPreferences&language=' +
        query,
    );
    const time = page.locator('.recovery-row time');
    await expect(time).toHaveText('20 Apr 2027, 15:22');
    await page.locator('#test').dispatchEvent('fixture-preferences');
    await expect(page.locator('.recovery-row button').first()).toBeEnabled();
    const expected = await page.evaluate((language) => {
      if (language === 'en') return '20 Apr 2027, 15:22';
      return new Intl.DateTimeFormat([language, 'en'], {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(2027, 3, 20, 15, 22));
    }, text.language);
    // A later recovery poll replaces the row data and masks a stale date.
    expect(await time.textContent()).toBe(expected);
    await expect(page.locator('.recent li').first()).toContainText(expected);
  });

  test(`localized recovery ${language}`, async ({ page }, info) => {
    const text = localeText(language);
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
    await expect(card).toHaveAccessibleName(text.t('recovery:label'));
    await expect(recover).toHaveAccessibleName(text.t('recovery:recover'));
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
        name: text.t('recovery:action'),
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
  const hint = page.locator('.start-screen .open-hint');
  const open = page.locator('.start-screen .actions button').first();
  const openTop = async () => {
    await page.evaluate(() => document.fonts.ready);
    return open.evaluate((el) => el.getBoundingClientRect().top);
  };
  await page.goto(url + encodeURIComponent('CmdOrCtrl+Shift+Y'));
  await expect(hint).toContainText(/Ctrl\+Shift\+Y|⇧⌘Y/);
  const top = await openTop();
  await page.goto(url);
  await expect(open).toBeEnabled();
  // Keep the space for picker feedback even without a shortcut.
  await expect(hint).toBeEmpty();
  expect(await openTop()).toBe(top);
});

for (const language of allLocales) {
  const text = localeText(language);
  const t = text.getFixedT(null, 'start');
  const options =
    language === 'pseudo' ? 'language=en&pseudo' : 'language=' + language;
  for (const width of [400, 1100]) {
    test(`recent history failures ${language} at ${width}px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: width === 400 ? 300 : 720 });
      for (const size of ['normal', 'large']) {
        await page.goto(
          '/tests/frontend/start-screen/?preview&recent&brokenHistory&' +
            options,
        );
        if (size === 'large')
          await page.addStyleTag({
            content: '.recent :is(p,button,small){font-size:16px!important}',
          });
        const list = page.locator('.start-screen .recent');
        const alert = list.getByRole('alert');
        await expect(alert).toHaveText(t('recentVersion'));
        await expect(list).not.toContainText(t('empty'));
        const reload = list.getByRole('button', { name: t('reload') });
        await reload.focus();
        await expect(reload).toBeInViewport();
        await list.screenshot({ path: info.outputPath(size + '-version.png') });
        await reload.press('Enter');
        await expect(alert).toHaveCount(0);
        const rows = list.locator('li');
        await expect(rows).toHaveCount(3);
        await rows.first().locator('.forget').click();
        await expect(alert).toHaveText(
          t('recentForget') + ' Été <b>東京</b> • EACCES',
        );
        await expect(alert.locator('b')).toHaveCount(0);
        await expect(rows).toHaveCount(3);
        await alert.scrollIntoViewIfNeeded();
        await expect(reload).toBeEnabled();
        expect(
          await list.evaluate((el) => el.scrollWidth - el.clientWidth),
        ).toBeLessThanOrEqual(1);
        await list.screenshot({ path: info.outputPath(size + '-remove.png') });
      }
    });
  }
}

for (const language of allLocales) {
  const t = localeText(language).getFixedT(null, 'recovery');
  const options =
    language === 'pseudo' ? 'language=en&pseudo' : 'language=' + language;
  for (const width of [400, 1100]) {
    test(`damaged recovery ${language} at ${width}px`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height: width === 400 ? 300 : 720 });
      for (const mixed of [false, true]) {
        const mode = mixed ? 'mixed' : 'single';
        await page.goto(
          '/tests/frontend/start-screen/?preview&recovery&damaged&' +
            mode +
            '&' +
            options,
        );
        const card = page.locator('.start-screen .recovery');
        const rows = card.locator('.recovery-row');
        const bad = rows.last();
        await expect(card.locator('h2')).toHaveText(
          t(mixed ? 'title' : 'label'),
        );
        if (mixed)
          await expect(rows.first().getByRole('button').first()).toBeEnabled();
        await expect(bad.getByRole('button').first()).toBeDisabled();
        await expect(bad).toContainText(
          t('unreadable', { error: 'Été <b>東京</b> • JSON 1' }),
        );
        await expect(bad.locator('b')).toHaveCount(0);
        for (const size of ['normal', 'large']) {
          if (size === 'large')
            await page.addStyleTag({
              content: '.recovery,.recovery button {font-size:16px!important}',
            });
          const discard = bad.getByRole('button', {
            name: t('discard'),
            exact: true,
          });
          await discard.focus();
          await expect(discard).toBeInViewport();
          expect(
            await card.evaluate((el) => el.scrollWidth - el.clientWidth),
          ).toBeLessThanOrEqual(1);
          await card.screenshot({
            path: info.outputPath(mode + '-' + size + '.png'),
          });
        }
        await bad.getByRole('button').last().click();
        await expect(bad.getByRole('button').last()).toBeFocused();
        const confirm = bad.getByRole('button', {
          name: t('confirm'),
          exact: true,
        });
        // The confirmation may already be near the top after scrolling a
        // long recovery list. The error appears above the focused controls.
        if (mixed && width === 400)
          await confirm.evaluate((el) => el.scrollIntoView({ block: 'start' }));
        await confirm.click();
        await expect(page.locator('footer .message')).toContainText(t('inUse'));
        const failure = bad.locator('.confirmation .failure');
        await expect(failure).toHaveText(t('inUse'));
        await expect(failure).toBeInViewport({ ratio: 1 });
        await expect(bad.getByRole('button').last()).toBeFocused();
        await expect(bad.getByRole('button').last()).toBeInViewport({
          ratio: 1,
        });
        await page.screenshot({ path: info.outputPath(mode + '-failure.png') });
        await expect(rows).toHaveCount(mixed ? 2 : 1);
        await bad
          .getByRole('button', { name: t('cancel'), exact: true })
          .click();
        await expect(bad.getByRole('button').first()).toBeDisabled();
        await expect(failure).toHaveCount(0);
      }
    });
  }
}
