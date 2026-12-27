import { expect, test, type Page } from '@playwright/test';

async function openPalette(page: Page, flags = '') {
  await page.goto('/tests/frontend/cue-editor/?groupMenu' + flags);
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await expect(editor).toHaveValue('One issue');
  await editor.press('ControlOrMeta+k');
  const dialog = page.getByRole('dialog', { name: 'Command palette' });
  const search = dialog.getByLabel('Search actions or cues');
  await expect(search).toBeFocused();
  return {
    editor,
    dialog,
    search,
    rows: dialog.locator('[data-result]'),
    current: dialog.locator('[aria-current=true]'),
  };
}

test('Issues stays ahead of dialogue and Enter opens the highlighted command', async ({
  page,
}) => {
  const { editor, search, rows, current } = await openPalette(page);
  await page.evaluate(() => document.fonts.ready);
  const initial = await search.boundingBox();
  await expect(current).toHaveAttribute('data-action', 'openSubtitles');
  await expect(rows.filter({ hasText: /#\d+ ·/ })).toHaveCount(0);
  await search.press('ArrowUp');
  await expect(current).toBeInViewport();
  await search.fill('  IssUE');
  await rows.nth(1).hover();
  await expect(current).toHaveAttribute('data-action', 'nextProblem');
  await search.pressSequentially('S');
  await expect(rows).toHaveCount(3);
  await expect(rows.first()).toHaveAttribute('data-action', 'problems');
  await expect(current).toHaveAttribute('data-action', 'problems');
  // Editing resets the highlight even with the pointer still over a matching cue.
  await rows.last().hover();
  await expect(current).toContainText('#3 · Five issues');
  await search.press('Space');
  await expect(current).toHaveAttribute('data-action', 'problems');
  await expect(rows.last()).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
  await expect(search).toHaveAttribute(
    'aria-activedescendant',
    (await current.getAttribute('id'))!,
  );
  await expect(current).toBeInViewport();
  await expect(current.locator('kbd')).toHaveText(/Ctrl\+1|⌘1/);
  expect(await search.boundingBox()).toEqual(initial);
  await search.press('Enter');
  await expect(
    page.getByLabel('Subtitle issues and fixes', { exact: true }),
  ).toBeVisible();
  await expect(editor).toHaveValue('One issue');
});

test('Arrow keys and the pointer select the same dialogue rows for Enter and click', async ({
  page,
}) => {
  const { editor, search, rows, current } = await openPalette(page);
  await search.fill('issues');
  await search.press('ArrowDown');
  await expect(current).toContainText('#2 · Three issues');
  await expect(search).toBeFocused();
  await rows.last().hover();
  await expect(current).toContainText('#3 · Five issues');
  await search.press('Enter');
  await expect(editor).toHaveValue('Five issues');
  await editor.press('ControlOrMeta+k');
  await search.fill('text: issues');
  await expect(rows).toHaveCount(2);
  await expect(current).toContainText('#2 · Three issues');
  await current.click();
  await expect(editor).toHaveValue('Three issues');
});

test('No result, a direct cue jump, and clearing the search keep the input in place', async ({
  page,
}) => {
  const { editor, search, rows, current } = await openPalette(page);
  const initial = await search.boundingBox();
  for (const query of ['#4', 'text:', 'nowhere']) {
    await search.fill(query);
    await expect(rows).toHaveCount(0);
    await search.press('Enter');
    expect(await search.boundingBox()).toEqual(initial);
  }
  await search.fill('  ');
  await expect(current).toHaveAttribute('data-action', 'openSubtitles');
  await search.fill('#3');
  await expect(rows).toHaveCount(1);
  await expect(current).toContainText('#3 · Five issues');
  expect(await search.boundingBox()).toEqual(initial);
  await search.press('Enter');
  await expect(editor).toHaveValue('Five issues');
});

test('Editing aliases identify the two different timing workflows and translation reference', async ({
  page,
}) => {
  const { search, rows, current } = await openPalette(page);
  await search.fill('delay');
  await expect(current).toHaveAttribute('data-action', 'shiftCues');
  await expect(current).toContainText('fixed offset');
  await search.fill('sync');
  await expect(current).toHaveAttribute('data-action', 'resync');
  await expect(current).toContainText('two videos');
  await expect(rows.last()).toContainText('VisualSubSync');
  await search.fill('translate');
  await expect(current).toHaveAttribute('data-action', 'translationReference');
  await current.click();
  await expect(
    page.getByRole('region', { name: 'Translation reference' }),
  ).toBeVisible();
});

test('A disabled exact alias explains why and cannot dispatch a different command', async ({
  page,
}) => {
  const { dialog, search, rows, current } = await openPalette(page, '&noMedia');
  await search.fill('sync');
  await expect(rows.first()).toHaveAttribute('data-action', 'resync');
  await expect(rows.first()).toBeDisabled();
  await expect(rows.first()).toContainText('Open media first');
  await expect(current).toHaveCount(0);
  await search.press('Enter');
  await expect(dialog).toBeVisible();
  await search.press('ArrowDown');
  await expect(current).toHaveAttribute('data-action', 'shiftCues');
  await search.press('Enter');
  await expect(
    page.getByRole('dialog', { name: 'Shift / Align Cues' }),
  ).toBeVisible();
});

test('one Save command and explicit working file and export actions', async ({
  page,
}) => {
  const { search, current, dialog } = await openPalette(page);
  await search.fill('save');
  await expect(current).toHaveAttribute('data-action', 'save');
  await expect(dialog.locator('[data-action="saveProject"]')).toHaveCount(0);
  await expect(dialog.locator('[data-action="saveAs"]')).toContainText(
    'working file',
  );
  await search.fill('export converted copy');
  await expect(current).toHaveAttribute('data-action', 'convertSubtitles');
  await expect(current).toContainText('Export Subtitles');
  await search.fill('save');
  await search.press('Enter');
  await expect(
    page.getByRole('dialog', { name: 'Create Project' }),
  ).toBeVisible();
});
