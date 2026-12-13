import { expect, test } from '@playwright/test';

test('quit with replaced marker media can leave the saved project untouched', async ({
  page,
}) => {
  await page.goto(
    '/tests/frontend/projects/?referenceTrial=quitChangedMarkerMedia',
  );
  const body = page.locator('body');
  const dialog = page.getByRole('dialog', { name: 'Video content changed' });
  await expect(dialog).toContainText('leave the project file');
  await dialog
    .getByRole('button', { name: 'Quit without updating the project' })
    .click();
  await expect(body).toHaveAttribute('data-exited', 'yes');
  await expect(body).not.toHaveAttribute('data-omitted-markers', 'true');
});

const destinations = '/tests/frontend/projects/?referenceTrial=destinations';

for (const choice of ['Cancel', 'Save both']) {
  test(`quit with subtitle and review edits offers no project-only discard and honors ${choice}`, async ({
    page,
  }) => {
    await page.goto(destinations + '&review&quit&protected');
    const body = page.locator('body');
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Save project', exact: true })
      .click();
    const prompt = page.getByRole('dialog', { name: 'Project subtitles' });
    await expect(prompt).toContainText('Save subtitles and project?');
    await expect(prompt.getByRole('button')).toHaveText([
      'Cancel',
      'Save both',
    ]);
    await prompt.getByRole('button', { name: choice }).click();
    if (choice === 'Cancel') {
      await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
      await expect(body).not.toHaveAttribute('data-exited', 'yes');
      await expect(body).not.toHaveAttribute('data-subtitle-writes', /.+/);
      await expect(body).not.toHaveAttribute('data-project-writes', /.+/);
      await expect(page.locator('.document-line')).toContainText(
        'New file needed',
      );
      await expect(page.locator('.project-state')).toContainText(
        'Unsaved review',
      );
    } else {
      await expect(body).toHaveAttribute('data-quit-discard', 'false');
      await expect(body).toHaveAttribute('data-subtitle-writes', '1');
      await expect(body).toHaveAttribute('data-project-writes', '1');
    }
  });
}

for (const trial of [
  'cancel-saveProject',
  'protected&cancel-saveSubtitles',
  'protected&collision',
  'cancelConfirm',
  'stale',
]) {
  test(`project copy writes nothing on ${trial}`, async ({ page }) => {
    await page.goto(destinations + '&' + trial);
    const body = page.locator('body');
    await page
      .getByLabel('Save as', { exact: true })
      .selectOption('saveProjectAs');
    if (trial === 'cancelConfirm' || trial === 'stale') {
      const prompt = page.getByRole('dialog', { name: 'Project subtitles' });
      await expect(prompt).toContainText(
        'Both projects will use the same subtitle file',
      );
      if (trial === 'stale') {
        await prompt.getByRole('button', { name: 'Save both' }).click();
        await expect(page.locator('footer')).toContainText(
          'Attachment changed',
        );
      } else await page.keyboard.press('Escape');
    } else {
      await expect(body).toHaveAttribute(
        'data-picker',
        trial.includes('protected') ? 'saveSubtitles' : 'saveProject',
      );
      if (trial.includes('collision'))
        await expect(page.locator('footer')).toContainText(
          'Choose different files',
        );
    }
    await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
    await expect(body).not.toHaveAttribute('data-subtitle-writes', /.+/);
    await expect(body).not.toHaveAttribute('data-project-writes', /.+/);
    await expect(page.locator('.document-line')).toContainText('captions.srt');
  });
}

test('a protected Save As reports the exact partial result and retries only the project', async ({
  page,
}) => {
  await page.goto(destinations + '&protected&partial&rules');
  const body = page.locator('body');
  await page
    .getByLabel('Save as', { exact: true })
    .selectOption('saveProjectAs');
  const prompt = page.getByRole('dialog', { name: 'Project subtitles' });
  await expect(prompt).toContainText('/copy.srt');
  await expect(prompt).toContainText('/copy.vsfproject');
  await expect(prompt).toContainText('/captions.srt');
  await prompt.getByRole('button', { name: 'Save both' }).click();
  const failure = page.getByRole('dialog', {
    name: 'Project could not be saved',
  });
  await expect(failure).toContainText('Subtitles saved to /copy.srt');
  await expect(failure).toContainText('/copy.vsfproject was not saved');
  await expect(page.locator('.project-state')).toContainText(
    'Unsaved rules, reference',
  );
  await failure.getByRole('button', { name: 'Retry project' }).click();
  await expect(page.locator('footer')).toContainText(
    'Subtitles and project saved',
  );
  await expect(body).toHaveAttribute('data-subtitle-writes', '1');
  await expect(body).toHaveAttribute('data-project-writes', '2');
  await expect(body).toHaveAttribute('data-saved-subtitle', '/copy.srt');
  await expect(page.locator('.project-state')).toContainText('Project · Saved');
});

for (const context of ['', '&review']) {
  test(
    'quit Save uses established paths once without a second confirmation ' +
      context,
    async ({ page }) => {
      await page.goto(destinations + '&quit' + context);
      const body = page.locator('body');
      await page
        .getByRole('dialog')
        .getByRole('button', {
          name: context ? 'Save project' : 'Save changes',
          exact: true,
        })
        .click();
      await expect(body).toHaveAttribute('data-quit-discard', 'false');
      await expect(body).toHaveAttribute('data-subtitle-writes', '1');
      await expect(body).toHaveAttribute('data-project-writes', '1');
      await expect(body).not.toHaveAttribute('data-picker', /.+/);
    },
  );
}

test('Save stops on an external subtitle change', async ({ page }) => {
  await page.goto(destinations + '&conflict');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('footer')).toContainText(
    'Subtitle file changed on disk',
  );
  await expect(page.locator('body')).not.toHaveAttribute(
    'data-project-writes',
    /.+/,
  );
  await expect(page.locator('.document-line')).toContainText('Unsaved');
});

test('Save writes the project with edited subtitles, keeps controls steady and skips clean subtitles', async ({
  page,
}) => {
  await page.goto(destinations + '&review');
  const bar = page.locator('.save-actions');
  const save = bar.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeEnabled();
  await page.evaluate(() => document.fonts.ready);
  const bounds = await bar.boundingBox();
  await save.click();
  await expect(page.locator('.document-line')).toContainText('Saved');
  await expect(page.locator('.project-state')).toContainText('Project · Saved');
  await expect(page.locator('body')).toHaveAttribute(
    'data-project-writes',
    '1',
  );
  expect(await bar.boundingBox()).toEqual(bounds);
  await save.click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-project-writes',
    '2',
  );
  await expect(page.locator('body')).toHaveAttribute(
    'data-subtitle-writes',
    '1',
  );
});

test('a long Windows filename truncates before the save state at narrow width', async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 680 });
  await page.goto(destinations + '&windows&rules');
  const name = page.locator('.document-line .name');
  await expect(name).toHaveText('Interview'.repeat(15) + '.srt');
  await expect(page.locator('.project-state')).toContainText('Unsaved rules');
  await expect(
    page.getByRole('button', { name: 'Save', exact: true }),
  ).toBeInViewport({
    ratio: 1,
  });
  expect(
    await name.evaluate(
      (node) => node.clientWidth > 0 && node.clientWidth < node.scrollWidth,
    ),
  ).toBe(true);
});

test('at 1024px the toolbar keeps regular and Save As actions together', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 720 });
  await page.goto(destinations + '&rules');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await expect(save).toBeEnabled();
  await expect(save).toBeInViewport({ ratio: 1 });
  await expect(
    page
      .getByRole('combobox', { name: 'Save as', exact: true })
      .locator('option'),
  ).toHaveText([
    '',
    'Save Project As…',
    'Save Subtitles As…',
    'Export Subtitles…',
  ]);
  await save.click();
  await expect(page.locator('.project-state')).toContainText('Project · Saved');
  await expect(page.locator('body')).toHaveAttribute(
    'data-subtitle-writes',
    '1',
  );
});

test('a confirmed media relink remains an unsaved reference until project publication', async ({
  page,
}) => {
  await page.goto('/tests/frontend/projects/?referenceTrial=skipRelink');
  await page.getByRole('button', { name: 'Choose Media…' }).click();
  await page.getByRole('button', { name: 'Use This Media' }).click();
  await expect(page.locator('.project-state')).toContainText(
    'Unsaved reference',
  );
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.locator('.project-state')).toContainText('Project · Saved');
});
