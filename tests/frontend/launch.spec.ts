import { expect, test } from '@playwright/test';

const fixture = '/tests/frontend/projects/?';

for (const { files, opened } of [
  {
    files: ['/work.vsfproject'],
    opened: ['/work.vsfproject', '/clip.mkv', '/captions.srt'],
  },
  { files: ['/clip.mkv'], opened: ['/clip.mkv'] },
  {
    files: ['/clip.mkv', '/Épisode 1.srt'],
    opened: ['/Épisode 1.srt', '/clip.mkv'],
  },
]) {
  test(`launch waits for media readiness and opens ${files.join(' + ')} once`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      new MutationObserver(() => {
        if (document.querySelector('.start-screen'))
          document.body.dataset.sawStart = 'true';
      }).observe(document, { childList: true, subtree: true });
    });
    const params = new URLSearchParams('holdMedia');
    for (const file of files) params.append('launch', file);
    await page.goto(fixture + params);
    const body = page.locator('body');
    await expect(body).toHaveAttribute('data-waiting-for-media', 'true');
    await expect(page.getByText('Opening…', { exact: true })).toBeVisible();
    await expect(body).not.toHaveAttribute('data-launch-opens', /.+/);
    await page.evaluate(() => window.dispatchEvent(new Event('release-media')));
    await expect(body).toHaveAttribute(
      'data-launch-opens',
      JSON.stringify(opened),
    );
    await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
    await expect(body).not.toHaveAttribute('data-saw-start', 'true');
    if (files.length > 1 || files.includes('/work.vsfproject'))
      await expect(body).not.toHaveAttribute('data-scans', /.+/);
    if (files.includes('/work.vsfproject')) {
      await expect(body).toHaveAttribute('data-seek', '12.5');
      await expect(page.locator('.project-state')).toContainText('Project');
    }
    await expect(body).toHaveAttribute(
      'data-launch-opens',
      JSON.stringify(opened),
    );
  });
}

test('ambiguous launch returns to Start without any partial open', async ({
  page,
}) => {
  await page.goto(fixture + 'launch=/a.srt&launch=/b.srt');
  await expect(page.locator('.start-screen')).toBeVisible();
  await expect(page.locator('footer')).toContainText(
    'Open a project by itself',
  );
  await expect(page.locator('body')).not.toHaveAttribute(
    'data-launch-opens',
    /.+/,
  );
});

test('a rejected launch request leaves Start usable and explains the error', async ({
  page,
}) => {
  await page.goto(fixture + 'launch=/a.srt&launchError');
  await expect(page.locator('.start-screen')).toBeVisible();
  await expect(page.locator('footer')).toContainText('Invalid launch path');
  await expect(page.locator('body')).not.toHaveAttribute(
    'data-launch-opens',
    /.+/,
  );
});

test('single-video launch offers a sibling once and only opens it on request', async ({
  page,
}) => {
  await page.goto(fixture + 'launch=/clip.mkv&match=/clip.fr.srt&holdRecovery');
  const offer = page.getByRole('button', { name: 'Open clip.fr.srt' });
  const body = page.locator('body');
  await expect(body).toHaveAttribute('data-scans', '1');
  await expect(page.locator('.video-panel .filename')).toHaveText('clip.mkv');
  await expect(offer).toHaveCount(0);
  await page.evaluate(() =>
    window.dispatchEvent(new Event('release-recovery')),
  );
  await expect(offer).toBeEnabled();
  await expect(body).toHaveAttribute('data-launch-opens', '["/clip.mkv"]');
  await offer.focus();
  await page.keyboard.press('Enter');
  await expect(body).toHaveAttribute(
    'data-launch-opens',
    '["/clip.mkv","/clip.fr.srt"]',
  );
  await expect(page.locator('.cue-row')).toContainText('Project cue');
  await expect(offer).toHaveCount(0);
});

test('pending recovery keeps its own workflow when opening video', async ({
  page,
}) => {
  await page.goto(fixture + 'launch=/clip.mkv&match=/clip.srt&pendingRecovery');
  await expect(page.locator('.video-panel .filename')).toHaveText('clip.mkv');
  await expect(page.getByRole('button', { name: 'Open clip.srt' })).toHaveCount(
    0,
  );
  await expect(page.locator('body')).toHaveAttribute(
    'data-launch-opens',
    '["/clip.mkv"]',
  );
  await expect(page.getByRole('button', { name: /Recovery/i })).toBeVisible();
});

test('audio-only launch keeps the ordinary controls', async ({ page }) => {
  await page.goto(fixture + 'launch=/clip.wav&match=/clip.srt');
  await expect(page.locator('.video-panel .filename')).toHaveText('clip.wav');
  await expect(
    page.getByRole('button', { name: 'Open subtitles…' }),
  ).toBeEnabled();
  await expect(page.getByRole('button', { name: 'Open clip.srt' })).toHaveCount(
    0,
  );
});
