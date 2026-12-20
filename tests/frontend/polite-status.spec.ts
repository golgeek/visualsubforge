import { expect, test } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';

// Model the Linux bridge. Reading the message aloud requires a native test.
for (const language of layoutLocales) {
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  const text = localeText(language);
  test(`Linux announces only settled dialog statuses in ${language}`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64' });
      Object.defineProperty(window, 'isTauri', {
        configurable: true,
        value: true,
      });
    });
    await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
    const host = page.locator('#test');
    const dialog = page.getByRole('dialog');
    await page.goto('/tests/frontend/action-discovery/?preview=' + query);
    await expect(
      page.locator('header.toolbar nav button').first(),
    ).toBeEnabled();
    await page.keyboard.press('Control+k');
    const search = dialog.locator('input').first();
    await expect(search).toBeFocused();
    await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'));
    await search.fill('#999999');
    await page.clock.runFor(400);
    await search.fill('#9999999');
    await page.clock.runFor(400);
    expect(await host.getAttribute('data-announcements')).toBeNull();
    await page.clock.runFor(300);
    const empty = JSON.stringify([text.t('shortcuts:empty')]);
    await expect(host).toHaveAttribute('data-announcements', empty);
    await search.fill('#99999999');
    await page.clock.runFor(700);
    await expect(search).toBeFocused();
    await search.clear();
    await search.fill('#999999');
    await search.press('Escape');
    await page.clock.runFor(700);
    await expect(dialog).toHaveCount(0);
    await expect(host).toHaveAttribute('data-announcements', empty);

    await page.clock.resume();
    await page.goto('/tests/frontend/appearance/?preview=' + query);
    const name = dialog.getByLabel(text.t('settings:reviewer'));
    await expect(name).toBeEnabled();
    await name.fill('Élodie');
    const saved = text.t('settings:saved');
    await expect(dialog.locator('.feedback')).toHaveText(saved);
    await expect(host).toHaveAttribute(
      'data-announcements',
      JSON.stringify([saved]),
    );
    await expect(name).toBeFocused();
  });
}
