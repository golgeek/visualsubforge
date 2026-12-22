import { test, expect, type Page } from '@playwright/test';

async function action(page: Page, cmd: string) {
  await page.evaluate(
    (detail) =>
      window.dispatchEvent(new CustomEvent('trial-action', { detail })),
    cmd,
  );
}
async function publish(page: Page, project: boolean, retry = false) {
  await page.goto(
    '/tests/frontend/projects/?releaseTrial&' +
      (retry ? 'retryRelease&' : '') +
      'launch=' +
      (project ? '/work.vsfproject' : '/captions.srt'),
  );
  await expect(page.locator('.tools')).toBeEnabled();
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await page.locator('.tools').click();
  await page.locator('.tool-menu [value=variants]').click();
  const d = page.locator('dialog[open]');
  await expect(d.locator('.remember')).toHaveCount(project ? 1 : 0);
  for (const name of ['Browse…', 'Review files', 'Write files'])
    await d.getByRole('button', { name, exact: true }).click();
  await expect(page.locator('body')).toHaveAttribute('data-published', 'yes');
  await expect(d.getByRole('button', { name: 'Write files' })).toBeDisabled();
  await page.keyboard.press('Escape');
  await expect(d).toHaveCount(0);
}
test('A standalone export preserves Save on this file and the next', async ({
  page,
}) => {
  await publish(page, false);
  for (const next of [false, true]) {
    if (next) {
      await action(page, 'openSubtitles');
      await expect(page.locator('body')).toHaveAttribute(
        'data-launch-opens',
        /second.srt/,
      );
      await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
    }
    await action(page, 'save');
    await expect(
      page.getByRole('button', { name: 'Save subtitles only' }),
    ).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog[open]')).toHaveCount(0);
  }
});
test('Quit autosaves an attached recipe with the view', async ({ page }) => {
  await publish(page, true);
  await action(page, 'quit');
  await expect(page.locator('body')).toHaveAttribute('data-exited', 'yes');
  await expect(page.locator('body')).toHaveAttribute(
    'data-saved-options',
    /"release":\{"scope":"all"/,
  );
});
test('Opening another project protects a pending recipe', async ({ page }) => {
  await publish(page, true);
  await action(page, 'openProject');
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toContainText('export settings');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  await action(page, 'openProject');
  await dialog.getByRole('button', { name: 'Discard changes' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('body')).not.toHaveAttribute(
    'data-saved-options',
    /.+/,
  );
});

for (const cmd of ['save', 'saveAs', 'saveProject'])
  test('Review the guessed encoding before ' + cmd, async ({ page }) => {
    await page.goto(
      '/tests/frontend/projects/?releaseTrial&legacyTrial&language=fr&launch=/captions.srt',
    );
    await expect(page.locator('.tools')).toBeEnabled();
    await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
    await action(page, cmd);
    const d = page.locator('dialog[open]');
    await expect(d).toContainText('confirmez l’encodage');
    await expect(d.getByRole('radio', { name: 'WINDOWS-1252' })).toBeChecked();
    await page.keyboard.press('Escape');
    await expect(d).toHaveCount(0);
    await expect(page.locator('body')).not.toHaveAttribute(
      'data-legacy-written',
      'yes',
    );
    await expect(page.locator('.codec')).toHaveText('WINDOWS-1252 ?');
  });

test('Tools requires confirmation and restores focus on Escape', async ({
  page,
}) => {
  await page.goto(
    '/tests/frontend/projects/?releaseTrial&launch=/captions.srt',
  );
  const tools = page.getByRole('button', { name: 'Subtitle tools' });
  await expect(tools).toBeEnabled();
  await tools.focus();
  const bounds = await tools.boundingBox();
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('e');
  await expect(page.locator('.tool-menu [value=convert]')).toBeFocused();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(tools).toBeFocused();
  expect(await tools.boundingBox()).toEqual(bounds);
  await page.keyboard.press('e');
  await page.keyboard.press('End');
  await expect(page.locator('.tool-menu [value=variants]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(
    page.getByRole('dialog', { name: 'Export variants' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(tools).toBeFocused();
  await action(page, 'exportVariants');
  await expect(
    page.getByRole('dialog', { name: 'Export variants' }),
  ).toBeVisible();
});

test('A failed quit autosave retains the release options until retry succeeds', async ({
  page,
}) => {
  await publish(page, true, true);
  await action(page, 'quit');
  const dialog = page.getByRole('dialog');
  await expect(
    dialog.getByRole('button', { name: 'Cancel Quit' }),
  ).toBeFocused();
  await expect(page.locator('body')).not.toHaveAttribute('data-exited', 'yes');
  await dialog.getByRole('button', { name: 'Retry' }).click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-saved-options',
    /"release":\{"scope":"all"/,
  );
  await expect(page.locator('body')).toHaveAttribute('data-exited', 'yes');
});
