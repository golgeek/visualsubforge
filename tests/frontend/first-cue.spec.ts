import { expect, test, type Page } from '@playwright/test';

async function openVideo(page: Page, scenario: string) {
  await page.goto('/tests/frontend/extraction/?firstCue=' + scenario);
  await page.getByRole('button', { name: 'Open…', exact: true }).click();
  await expect(page.locator('.video-panel .filename')).toHaveText(
    'Interview.mkv',
  );
  await expect(page.locator('.wave-message')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

async function markRange(page: Page) {
  const box = (await page.getByLabel(/^Audio waveform:/).boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.1, box.y + 16);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.3, box.y + 16, { steps: 6 });
  await page.mouse.up();
}

test('first cue uses the marked range after cancelled extraction and focuses editable text', async ({
  page,
}) => {
  await openVideo(page, 'delayed');
  const create = page.getByRole('button', { name: 'Create cue at playhead' });
  await expect(create).toHaveAccessibleDescription(
    '00:00:05,000 – 00:00:07,000',
  );
  const before = await create.boundingBox();
  const waveform = page.getByLabel(/^Audio waveform:/);
  const preview = page.locator('.video-space');
  const bounds = await Promise.all([
    waveform.boundingBox(),
    preview.boundingBox(),
  ]);
  await page.evaluate(() => window.dispatchEvent(new Event('show-tracks')));
  const chooser = page.getByRole('button', { name: 'Choose track…' });
  await expect(chooser).toBeVisible();
  expect(
    await Promise.all([waveform.boundingBox(), preview.boundingBox()]),
  ).toEqual(bounds);
  expect(await create.boundingBox()).toEqual(before);
  await expect(page.locator('.cue-list')).toContainText(
    'hold Space for at least 400 ms',
  );
  await page.getByRole('checkbox', { name: /Tap-to-time/ }).check();
  await markRange(page);
  const range = page.getByRole('button', { name: 'Create cue from range' });
  await expect(range).toBeEnabled();
  expect(await range.boundingBox()).toEqual(before);
  const times = await page.locator('#first-cue-times').innerText();
  await chooser.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('Picture-based: needs OCR');
  await dialog.getByRole('button', { name: 'Extract' }).click();
  await expect(dialog).toContainText('Extracting track');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(chooser).toBeEnabled();
  await expect(range).toHaveAccessibleDescription(times);
  await range.click();
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await expect(editor).toBeFocused();
  await page.keyboard.type('First cue');
  await expect(editor).toHaveValue('First cue');
  const row = page.locator('.cue-row');
  for (const time of times.split(' – ')) await expect(row).toContainText(time);
  await expect(chooser).toHaveCount(0);
});

test('first cue stays available with a range while the playhead is pending', async ({
  page,
}) => {
  await openVideo(page, 'pending');
  const create = page.getByRole('button', { name: 'Create cue at playhead' });
  await expect(create).toBeDisabled();
  await expect(create).toHaveAccessibleDescription(
    'Wait for the playhead to settle',
  );
  await markRange(page);
  await page.getByRole('button', { name: 'Create cue from range' }).click();
  await expect(page.getByLabel('Subtitle text', { exact: true })).toBeFocused();
});

for (const tracks of ['none', 'picture']) {
  test(
    'first cue offers external subtitles with tracks: ' + tracks,
    async ({ page }) => {
      await openVideo(page, tracks);
      await expect(
        page.getByRole('button', { name: 'Choose track…' }),
      ).toHaveCount(0);
      if (tracks === 'picture') {
        await page.getByRole('button', { name: 'View tracks…' }).click();
        await expect(
          page.getByRole('button', { name: 'Extract', exact: true }),
        ).toBeDisabled();
        await page.keyboard.press('Escape');
      }
      await page.getByRole('button', { name: 'Open subtitles…' }).click();
      await expect(page.locator('.document-line')).toContainText(
        'Interview.srt',
      );
      await expect(
        page.getByRole('button', { name: 'Create cue at playhead' }),
      ).toBeEnabled();
    },
  );
}

for (const region of ['Waveform', 'Video preview']) {
  test(
    'first cue opens media from ' +
      region +
      ' and preserves existing subtitles',
    async ({ page }) => {
      await page.goto('/tests/frontend/extraction/?firstCue=subtitles');
      await page
        .getByRole('region', { name: region, exact: true })
        .getByRole('button', { name: 'Open media…' })
        .click();
      await expect(page.locator('.video-panel .filename')).toHaveText(
        'Interview.mkv',
      );
      await expect(page.locator('.cue-row')).toContainText('Keep me');
      await expect(
        page.getByRole('button', { name: 'Choose track…' }),
      ).toHaveCount(0);
    },
  );
}

test('first cue leaves offline projects on the protected relink path', async ({
  page,
}) => {
  await page.goto('/tests/frontend/projects/?referenceTrial=skipRelink');
  await page.getByRole('button', { name: 'Open Without Media' }).click();
  await expect(page.locator('.video-space')).toContainText(
    'If the project video moved, reopen the project to relink it.',
  );
  await expect(page.getByRole('button', { name: 'Open media…' })).toHaveCount(
    0,
  );
});
