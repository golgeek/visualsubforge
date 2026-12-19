import { expect, test, type Page } from '@playwright/test';

const fixture = '/tests/frontend/extraction/?firstCue=none';
const match = '&match=/synthetic/Interview.fr.srt';

async function signal(page: Page, event: string) {
  await page.evaluate((name) => window.dispatchEvent(new Event(name)), event);
}

test('Open media offers a choice, keeps video on failure and accepts a second choice', async ({
  page,
}) => {
  await page.goto(
    fixture +
      '&match=/synthetic/Interview.srt' +
      match +
      '&unreadable=/synthetic/Interview.srt',
  );
  await expect(
    page.getByRole('button', { name: 'Open…', exact: true }),
  ).toBeEnabled();
  await signal(page, 'open-media');
  const choice = page.getByRole('combobox', { name: 'Matching subtitles' });
  await expect(choice).toHaveValue('/synthetic/Interview.srt');
  const open = page.getByRole('button', { name: 'Open', exact: true });
  await open.click();
  await expect(page.locator('footer')).toContainText(
    'Permission denied reading subtitles',
  );
  await expect(page.locator('.video-panel .filename')).toHaveText(
    'Interview.mkv',
  );
  await choice.selectOption({ label: 'Interview.fr.srt' });
  await open.click();
  await expect(page.locator('.document-line')).toContainText(
    'Interview.fr.srt',
  );
  await expect(choice).toHaveCount(0);
  await expect(page.locator('#test')).toHaveAttribute('data-scans', '1');
});

test('Dismiss is unavailable during an accepted subtitle open', async ({
  page,
}) => {
  await page.goto(fixture + match + '&holdOpen');
  await page.getByRole('button', { name: 'Open…', exact: true }).click();
  const dismiss = page.getByRole('button', {
    name: 'Dismiss matching subtitles',
  });
  await expect(dismiss).toBeEnabled();
  await page.getByRole('button', { name: 'Open Interview.fr.srt' }).click();
  await expect(page.locator('#test')).toHaveAttribute('data-opening', 'true');
  await expect(dismiss).toBeDisabled();
  await signal(page, 'release-open');
  await expect(page.locator('.document-line')).toContainText(
    'Interview.fr.srt',
  );
  await expect(dismiss).toHaveCount(0);
});

for (const replacement of ['drop-video', 'open-subtitles', 'create-cue']) {
  test(
    'superseded discovery cannot affect ' + replacement,
    async ({ page }) => {
      await page.goto(fixture + match + '&holdMatch');
      await page.getByRole('button', { name: 'Open…', exact: true }).click();
      const host = page.locator('#test');
      await expect(host).toHaveAttribute('data-scans', '1');
      const create = page.getByRole('button', {
        name: 'Create cue at playhead',
      });
      await expect(create).toBeEnabled();
      if (replacement === 'open-subtitles') {
        await page.getByRole('button', { name: 'Open subtitles…' }).click();
        await expect(page.locator('.document-line')).toContainText(
          'Interview.srt',
        );
      } else if (replacement === 'create-cue') {
        await create.click();
        await page
          .getByLabel('Subtitle text', { exact: true })
          .fill('Keep this draft');
      } else {
        await signal(page, 'drop-video');
        await expect(
          page.getByRole('button', { name: 'Open Next.srt' }),
        ).toBeEnabled();
      }
      await signal(page, 'release-match');
      await expect(host).toHaveAttribute('data-replied', 'true');
      await expect(
        page.getByRole('button', { name: 'Open Interview.fr.srt' }),
      ).toHaveCount(0);
      if (replacement === 'drop-video') {
        await page
          .getByRole('button', { name: 'Dismiss matching subtitles' })
          .click();
        await expect(
          page.getByRole('button', { name: 'Open Next.srt' }),
        ).toHaveCount(0);
        await expect(create).toBeEnabled();
        await expect(page.locator('.video-panel .filename')).toHaveText(
          'Next.mkv',
        );
      } else if (replacement === 'create-cue') {
        await expect(
          page.getByLabel('Subtitle text', { exact: true }),
        ).toHaveValue('Keep this draft');
      }
    },
  );
}
