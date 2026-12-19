import { expect, test } from '@playwright/test';

test('untitled work without media starts in Documents', async ({ page }) => {
  await page.goto('/tests/frontend/start-screen/?preview');
  await page.getByRole('button', { name: 'New subtitles' }).click();
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Create Project' });
  await expect(dialog.getByLabel('Destination folder')).toHaveValue(
    '/home/author/Documents',
  );
  await expect(dialog.getByLabel('Subtitle filename')).toHaveValue(
    'Untitled.srt',
  );
});

test('New subtitles opens one Create Project dialog and cancellation writes nothing', async ({
  page,
}) => {
  await page.goto('/tests/frontend/start-screen/?preview&createProject=srt');
  await page.getByRole('button', { name: 'New subtitles' }).click();
  await expect(page.getByLabel('Subtitle text', { exact: true })).toBeVisible();
  await page.locator('#test').dispatchEvent('fixture-save-project');
  const dialog = page.getByRole('dialog', { name: 'Create Project' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Subtitle filename')).toHaveValue(
    'Interview.fr.srt',
  );
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('#test')).not.toHaveAttribute(
    'data-create-writes',
    /./,
  );
  await expect(
    page.getByText('Subtitles · Unsaved changes', { exact: true }),
  ).toBeVisible();
});

test('ASS creation keeps an edited companion name, reports partial publication and retries only the project', async ({
  page,
}) => {
  await page.goto('/tests/frontend/start-screen/?preview&createProject=ass');
  await page.getByRole('button', { name: 'New subtitles' }).click();
  await expect(page.getByLabel('Subtitle text', { exact: true })).toBeVisible();
  await page.locator('#test').dispatchEvent('fixture-save-project');
  const dialog = page.getByRole('dialog', { name: 'Create Project' });
  const name = dialog.getByLabel('Project name');
  const companion = dialog.getByLabel('Subtitle filename');
  await expect(companion).toHaveValue('Interview.fr.ass');
  await name.fill('Taken');
  await expect(companion).toHaveValue('Taken.fr.ass');
  await companion.fill('Speaker.fr.ass');
  await dialog.getByRole('button', { name: 'Choose…', exact: true }).click();
  await expect(
    dialog.getByLabel('Destination folder', { exact: true }),
  ).toHaveValue('/destination');
  await dialog.getByRole('button', { name: 'Create Project' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Taken.vsfproject');
  await name.fill('Blocked');
  await expect(companion).toHaveValue('Speaker.fr.ass');
  await dialog.getByRole('button', { name: 'Create Project' }).click();
  await expect(dialog.getByRole('status')).toHaveText(
    'Subtitle saved to /destination/Speaker.fr.ass',
  );
  await expect(dialog.getByRole('alert')).toContainText(
    'EACCES • Été <b>東京</b>',
  );
  await expect(page.locator('footer')).not.toContainText('Project created');
  await expect(
    page.getByText('Subtitles · Saved', { exact: true }),
  ).toBeVisible();
  await name.fill('Finished');
  await dialog.getByRole('button', { name: 'Retry project' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('footer')).toContainText(
    'Project created · /destination/Finished.vsfproject',
  );
  const payload = JSON.parse(
    (await page.locator('#test').getAttribute('data-create-request'))!,
  );
  expect(payload.companionName).toBeNull();
  expect(payload.workspace.subtitlePath).toBe('/destination/Speaker.fr.ass');
});

test('creating without scene changes requires a second explicit submission', async ({
  page,
}) => {
  await page.goto('/tests/frontend/start-screen/?preview&createProject=srt');
  await page.getByRole('button', { name: 'New subtitles' }).click();
  const host = page.locator('#test');
  await expect(page.getByLabel('Subtitle text', { exact: true })).toBeVisible();
  await host.dispatchEvent('fixture-save-project');
  const dialog = page.getByRole('dialog', { name: 'Create Project' });
  await dialog.getByLabel('Project name').fill('Changed');
  await dialog.getByRole('button', { name: 'Create Project' }).click();
  await expect(dialog.getByRole('alert')).toContainText('unsaved');
  await expect(host).not.toHaveAttribute('data-create-writes', /./);
  await dialog
    .getByRole('button', { name: 'Create without scene changes' })
    .click();
  await expect(dialog).toHaveCount(0);
  expect(
    JSON.parse((await host.getAttribute('data-create-request'))!).workspace
      .omitMarkersFor,
  ).toEqual({ size: 10, modified: 'replacement', sampleHash: 'sample' });
});

test('Save subtitles only applies to this open file and leaves project creation available', async ({
  page,
}) => {
  await page.goto('/tests/frontend/start-screen/?preview&createProject=srt');
  await page.getByRole('button', { name: 'Open…', exact: true }).click();
  const host = page.locator('#test');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await editor.fill('Corrected cue');
  await save.click();
  const dialog = page.getByRole('dialog', { name: 'Create Project' });
  await expect(dialog.getByLabel('Project name')).toHaveValue('captions');
  await expect(dialog.getByLabel('Destination folder')).toHaveValue('/');
  await expect(dialog).toContainText('Updates the subtitles at');
  await expect(dialog).toContainText('/captions.srt');
  await dialog.getByRole('button', { name: 'Save subtitles only' }).click();
  await expect(host).toHaveAttribute('data-subtitle-writes', '1');
  await expect(page.locator('.project-state')).toHaveText('Subtitles only');
  await editor.fill('Another correction');
  await save.click();
  await expect(host).toHaveAttribute('data-subtitle-writes', '2');
  await expect(host).not.toHaveAttribute('data-create-writes', /./);
  await page
    .getByLabel('Save as', { exact: true })
    .selectOption('saveProjectAs');
  await expect(
    dialog.getByRole('button', { name: /subtitles only/ }),
  ).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(save).toBeEnabled();
  await host.evaluate((node) =>
    node.dispatchEvent(
      new CustomEvent('fixture-save-project', { detail: 'openSubtitles' }),
    ),
  );
  await expect(editor).toHaveValue('Accepted text');
  await save.click();
  await expect(
    dialog.getByRole('button', { name: 'Save subtitles only' }),
  ).toBeVisible();
});

test('first Save on quit keeps a recovered source protected and can be cancelled', async ({
  page,
}) => {
  await page.goto('/tests/frontend/start-screen/?preview&createProject=srt');
  await page.getByRole('button', { name: 'Recover', exact: true }).click();
  const host = page.locator('#test');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  for (const action of ['Cancel', 'Create Project']) {
    await expect(save).toBeEnabled();
    await host.evaluate((node) =>
      node.dispatchEvent(
        new CustomEvent('fixture-save-project', { detail: 'quit' }),
      ),
    );
    await page
      .getByRole('dialog')
      .getByRole('button', { name: 'Save changes' })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Create Project' });
    await expect(dialog.getByLabel('Subtitle filename')).toHaveValue(
      'original.copy.fr.srt',
    );
    await dialog.getByRole('button', { name: action, exact: true }).click();
    if (action === 'Cancel') {
      await expect(host).not.toHaveAttribute('data-create-writes', /./);
      await expect(host).not.toHaveAttribute('data-exited', /./);
    }
  }
  await expect(host).toHaveAttribute('data-create-writes', '1');
  await expect(host).toHaveAttribute('data-exited', 'yes');
});

test('video-only Save offers a project while quitting untouched media writes nothing', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&markers&mediaOnly');
  const save = page.getByRole('button', { name: 'Save', exact: true });
  await save.click();
  const dialog = page.getByRole('dialog', { name: 'Create Project' });
  await expect(dialog).toBeVisible();
  await expect(
    dialog.getByRole('button', { name: /subtitles only/ }),
  ).toHaveCount(0);
  await expect(dialog.getByLabel('Subtitle filename')).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(save).toBeEnabled();
  const host = page.locator('#test');
  await host.evaluate((node) =>
    node.dispatchEvent(
      new CustomEvent('fixture-native-clipboard', { detail: 'quit' }),
    ),
  );
  await expect(host).toHaveAttribute('data-quit-discard', 'false');
});
