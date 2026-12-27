import { expect, test, type Page } from '@playwright/test';
import { layoutLocales, localeText } from './locale-cases';
import { expectStableLayout } from './stable-layout';

async function openVideo(page: Page, scenario: string) {
  await page.goto('/tests/frontend/extraction/?firstCue=' + scenario);
  await page.getByRole('button', { name: 'Open…', exact: true }).click();
  await expect(page.locator('.video-panel .filename')).toHaveText(
    'Interview.mkv',
  );
  await expect(page.locator('.wave-message')).toHaveCount(0);
  await page.evaluate(() => document.fonts.ready);
}

test('current video extraction is repeatable from File and the palette and follows media switches', async ({
  page,
}, info) => {
  await openVideo(page, 'switch');
  const stage = page.locator('#test');
  await expect(stage).toHaveAttribute('data-can-extract', 'true');
  await page
    .getByRole('button', {
      name: localeText('en').t('extraction:dismissNotice'),
    })
    .click();
  const chooser = page.getByRole('dialog', {
    name: 'Open Subtitles from Video',
  });
  const file = page.getByRole('button', { name: 'File', exact: true });
  const current = page.locator('[data-action="extractCurrentVideo"]');
  await file.click();
  await expect(current).toBeEnabled();
  await page
    .getByRole('dialog')
    .screenshot({ path: info.outputPath('file.png') });
  await current.click();
  await expect(chooser).toContainText('Interview.mkv');
  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);
  await page.keyboard.press('Control+k');
  const search = page.getByLabel('Search actions or cues');
  await search.fill('current video');
  await expect(current).toBeEnabled();
  await search.press('Enter');
  await expect(chooser).toContainText('Interview.mkv');
  await expect(stage).not.toHaveAttribute('data-video-picker', 'opened');
  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('drop-video')));
  await expect(stage).toHaveAttribute('data-listed', '/synthetic/Next.mkv');
  await expect(stage).toHaveAttribute('data-can-extract', 'false');
  await file.click();
  await expect(current).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('extract-current')));
  await expect(chooser).toHaveCount(0);
});

test('a failed background probe can be retried from File and the command palette without reopening the video', async ({
  page,
}) => {
  await page.goto('/tests/frontend/extraction/?firstCue=switch');
  const stage = page.locator('#test');
  await stage.evaluate((host) =>
    host.setAttribute('data-extraction-failure', 'readFailed'),
  );
  await page.getByRole('button', { name: 'Open…', exact: true }).click();
  await expect(stage).toHaveAttribute(
    'data-listed',
    '/synthetic/Interview.mkv',
  );
  await expect(stage).toHaveAttribute('data-can-extract', 'true');
  await expect(page.getByRole('alert')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: /Choose track|View tracks/ }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'File', exact: true }).click();
  await expect(stage).toHaveAttribute('data-probes', '1');
  const current = page.locator('[data-action="extractCurrentVideo"]');
  await current.click();
  const chooser = page.getByRole('dialog', {
    name: 'Open Subtitles from Video',
  });
  await expect(chooser.getByRole('alert')).toHaveText(
    localeText('en').t('extraction:readFailed'),
  );
  await expect(chooser.getByRole('radio')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);
  await stage.evaluate((host) =>
    host.removeAttribute('data-extraction-failure'),
  );
  await page.keyboard.press('Control+k');
  const search = page.getByLabel('Search actions or cues');
  await search.fill('current video');
  await expect(current).toBeEnabled();
  await expect(stage).toHaveAttribute('data-probes', '2');
  await search.press('Enter');
  await expect(chooser).toContainText('Interview.mkv');
  await expect(chooser.getByRole('radio').first()).toBeChecked();
  await expect(chooser.getByRole('alert')).toHaveCount(0);
  await expect(stage).toHaveAttribute('data-probes', '3');
  await expect(stage).not.toHaveAttribute('data-video-picker', 'opened');
  await page.keyboard.press('Escape');
  await expect(chooser).toHaveCount(0);
  await page.evaluate(() => window.dispatchEvent(new Event('drop-video')));
  await expect(stage).toHaveAttribute('data-listed', '/synthetic/Next.mkv');
  await expect(stage).toHaveAttribute('data-can-extract', 'false');
});

async function markRange(page: Page) {
  const wave = page.locator('.wavecanvas canvas');
  await wave.scrollIntoViewIfNeeded();
  const box = (await wave.boundingBox())!;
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
  await expect(dialog).toContainText(localeText('en').t('extraction:picture'));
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
      await expect(page.locator('#test')).toHaveAttribute(
        'data-can-extract',
        String(tracks === 'picture'),
      );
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
      await expect(page.locator('#test')).toHaveAttribute(
        'data-can-extract',
        'false',
      );
      await page
        .getByRole('region', { name: region, exact: true })
        .getByRole('button', { name: 'Open media…' })
        .click();
      await expect(page.locator('.video-panel .filename')).toHaveText(
        'Interview.mkv',
      );
      await expect(page.locator('.cue-row')).toContainText('Keep me');
      await expect(page.locator('#test')).toHaveAttribute(
        'data-can-extract',
        'true',
      );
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

for (const language of layoutLocales) {
  const text = localeText(language);
  const query = language === 'pseudo' ? 'en&pseudo' : language;
  for (const [width, height] of [
    [1100, 720],
    [400, 300],
  ] as const) {
    test(`localized first cue ${language} at ${width}x${height}`, async ({
      page,
    }, info) => {
      await page.setViewportSize({ width, height });
      const fixture = '/tests/frontend/extraction/?preview=' + query;
      const open = async (scenario: string) => {
        await page.goto(fixture + '&firstCue=' + scenario);
        await page
          .getByRole('button', { name: text.t('start:open'), exact: true })
          .click();
        await expect(page.locator('.video-panel .filename')).toHaveText(
          'Interview.mkv',
        );
        await page.evaluate(() => document.fonts.ready);
      };
      const list = page.locator('.cue-list');
      const pane = list.locator('.first-cue');
      const create = pane.locator('button[data-variant=primary]');
      const capture = async (id: string, area = list) => {
        await area.screenshot({ path: info.outputPath(id + '.png') });
        expect
          .soft(
            await area.evaluate((el) => el.scrollWidth - el.clientWidth),
            id,
          )
          .toBeLessThanOrEqual(1);
      };
      const enlarge = () =>
        page.addStyleTag({
          content:
            '.first-cue :is(button,span,select),.matches :is(button,span,select){font-size:16px!important}',
        });
      await open('delayed');
      await expect(create).toHaveAccessibleName(
        text.t('operations:atPlayhead'),
      );
      await expect(create).toHaveAccessibleDescription(
        '00:00:05,000 – 00:00:07,000',
      );
      await expect(pane).toContainText(text.t('operations:markRange'));
      await capture('initial');
      const tracks = pane.getByRole('button', {
        name: text.t('extraction:chooseTrack'),
      });
      await expectStableLayout(
        pane,
        'button[data-variant=primary],#first-cue-times,.source > button,.hint',
        async () => {
          await page.evaluate(() =>
            window.dispatchEvent(new Event('show-tracks')),
          );
          await expect(tracks).toBeEnabled();
        },
      );
      await expect(pane.getByRole('status')).toHaveText(
        text.t('extraction:textTracks', { count: 1 }),
      );
      await tracks.scrollIntoViewIfNeeded();
      await capture('tracks');
      await enlarge();
      await page.locator('.wavecanvas canvas').scrollIntoViewIfNeeded();
      await expectStableLayout(
        pane,
        'button[data-variant=primary],#first-cue-times',
        async () => {
          await markRange(page);
          await expect(create).toHaveAccessibleName(
            text.t('operations:fromRange'),
          );
        },
      );
      await create.scrollIntoViewIfNeeded();
      await capture('range');
      const help = pane.locator('.hint');
      await help.scrollIntoViewIfNeeded();
      await expect(help).toBeInViewport();
      await capture('help', help);
      await create.click();
      await expect(
        page.getByRole('textbox', { name: text.t('editor:text'), exact: true }),
      ).toBeFocused();

      const filename = 'Interview.fr.srt';
      await open(
        'none&match=/synthetic/Interview.srt&match=/synthetic/' + filename,
      );
      const offer = pane.locator('.matches');
      const choice = offer.getByRole('combobox', {
        name: text.t('start:matchList'),
      });
      await expect(choice).toBeEnabled();
      await expect(offer.getByRole('status')).toHaveText(
        text.t('start:matches', { count: 2 }),
      );
      await choice.selectOption({ label: filename });
      await choice.scrollIntoViewIfNeeded();
      await capture('choices');
      await enlarge();
      await capture('large', offer);
      await offer
        .getByRole('button', {
          name: text.t('start:openSelected'),
          exact: true,
        })
        .click();
      await expect(page.locator('.document-line')).toContainText(filename);
      await expect(offer).toHaveCount(0);

      await open('none&hideCues&match=/synthetic/' + filename);
      const footer = page.locator('main > footer');
      await expect(
        footer.getByRole('button', {
          name: text.t('start:openMatch', { filename }),
        }),
      ).toBeEnabled();
      await capture('footer', footer);
      await enlarge();
      await capture('footer-large', footer);
      await footer
        .getByRole('button', { name: text.t('start:dismissMatches') })
        .click();
      await expect(footer.locator('.matches')).toHaveCount(0);
    });
  }
}
