import { expect, test, type Page } from '@playwright/test';

async function open(page: Page, mode = 'basic') {
  await page.goto('/tests/frontend/text-editing/?find=' + mode);
  await page.addStyleTag({ content: '#result, #checks { display:none }' });
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await expect(editor).toHaveValue(/été/);
  await editor.press('ControlOrMeta+f');
  const bar = page.getByRole('search', { name: 'Find in subtitles' });
  const field = bar.getByLabel('Find text');
  await expect(field).toBeFocused();
  await field.fill('été');
  return {
    bar,
    field,
    editor,
    status: bar.getByRole('status'),
    next: bar.getByRole('button', { name: 'Next match' }),
  };
}

test('Find steps through Unicode source ranges, preserves cue typing and hands off to Replace', async ({
  page,
}) => {
  const { field, editor, bar, status } = await open(page);
  await field.press('Enter');
  await expect(status).toHaveText('1 of 3');
  await expect(field).toBeFocused();
  await expect(page.locator('.cue-row mark')).toHaveText('ÉTÉ');
  await field.press('Enter');
  await expect(status).toHaveText('2 of 3');
  expect(
    await editor.evaluate((e: HTMLTextAreaElement) => [
      e.selectionStart,
      e.selectionEnd,
    ]),
  ).toEqual([16, 19]);
  await field.press('Shift+Enter');
  await expect(status).toHaveText('1 of 3');
  await field.press('Escape');
  await expect(editor).toBeFocused();
  await expect(bar).toHaveCount(0);
  await editor.press('Enter');
  await expect(editor).toHaveValue('{\\an8}<i>\n 😀 été</i>');
  await editor.press('ControlOrMeta+f');
  await expect(field).toBeFocused();
  expect(
    await field.evaluate((e: HTMLInputElement) => [
      e.selectionStart,
      e.selectionEnd,
    ]),
  ).toEqual([0, 3]);
  await bar.getByLabel('Match case').check();
  await expect(status).toHaveText('2 matches');
  await bar.getByRole('button', { name: 'Replace…' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByLabel('Find text')).toHaveValue('été');
  await expect(dialog.getByLabel('Match case')).toBeChecked();
  await expect(dialog.getByLabel('Replace with')).toBeVisible();
});

test('Find refreshes source positions after an edit and preserves rejected drafts', async ({
  page,
}) => {
  const { field, editor, next, status } = await open(page);
  await next.click();
  await expect(editor).toBeFocused();
  await page.keyboard.insertText('Longer correction');
  await next.click();
  await expect(status).toHaveText('1 of 2');
  await expect(editor).toBeFocused();
  expect(
    await editor.evaluate((e: HTMLTextAreaElement) =>
      e.value.slice(e.selectionStart, e.selectionEnd),
    ),
  ).toBe('été');
  await editor.fill('Reject this draft');
  await next.click();
  await expect(page.locator('#cue-commit-error')).toContainText(
    'Injected draft failure',
  );
  await expect(editor).toHaveValue('Reject this draft');
  await expect(editor).toBeFocused();
  await expect(field).toBeVisible();
  await expect(page.locator('[data-cue-id="1"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

test('Find resumes from the chosen cue after an edit and keeps the query across Commands', async ({
  page,
}) => {
  const { next, editor, field, status } = await open(page);
  await next.click();
  await expect(editor).toBeFocused();
  await page.keyboard.insertText('New');
  await page.locator('[data-cue-id="2"]').click();
  await expect(editor).toHaveValue('été');
  await editor.press('ControlOrMeta+f');
  await expect(status).toHaveText('2 matches');
  const host = page.locator('#test');
  const cancelled = await host.getAttribute('data-cancelled');
  await field.press('ControlOrMeta+k');
  await page.getByLabel('Search actions or cues').press('Escape');
  await expect(field).toBeFocused();
  await field.press('Enter');
  await expect(status).toHaveText('2 of 2');
  await expect(page.locator('[data-cue-id="2"] mark')).toHaveText('été');
  expect(await host.getAttribute('data-cancelled')).toEqual(cancelled);
});

test('Find wraps and pages both cues and matches inside one cue', async ({
  page,
}) => {
  const { field, status, editor } = await open(page, 'paging');
  await field.press('Shift+Enter');
  await expect(status).toHaveText('202 of 202');
  await expect(page.locator('[data-cue-id="102"] mark')).toHaveText('été');
  await field.press('Enter');
  await expect(status).toHaveText('1 of 202');
  await page.locator('[data-cue-id="2"]').click();
  await field.press('Shift+Enter');
  await expect(status).toHaveText('102 of 202');
  await field.press('Shift+Enter');
  await expect(status).toHaveText('101 of 202');
  expect(
    await editor.evaluate((e: HTMLTextAreaElement) => e.selectionStart),
  ).toBe(400);
  await field.press('Enter');
  await expect(status).toHaveText('102 of 202');
  await expect(page.locator('[data-cue-id="2"] mark')).toHaveText('été');
});

for (const change of ['query', 'case']) {
  test(`Find clears the count only when the ${change} changes during a pending edit`, async ({
    page,
  }) => {
    const { field, editor, bar, status, next } = await open(page, 'pending');
    const host = page.locator('#test');
    await expect(status).toHaveText('3 matches');
    const bounds = await next.boundingBox();
    await editor.fill((await editor.inputValue()) + '!');
    await field.focus();
    await expect(host).toHaveAttribute('data-edit-pending', 'true');
    await expect(status).toHaveText('3 matches');
    if (change === 'query') await field.fill('absent');
    else await bar.getByLabel('Match case').check();
    await expect(status).toBeEmpty();
    expect(await next.boundingBox()).toEqual(bounds);
    await host.dispatchEvent('release-edit');
    await expect(status).toHaveText(
      change === 'query' ? 'No matches' : '2 matches',
    );
    expect(await next.boundingBox()).toEqual(bounds);
  });
}

test('Find retires late reads, keeps controls still and closes on document replacement', async ({
  page,
}) => {
  const { field, editor, bar, status, next } = await open(page);
  const host = page.locator('#test');
  await expect(status).toHaveText('3 matches');
  const bounds = await next.boundingBox();
  await field.fill('slow');
  await field.press('Enter');
  await expect(host).toHaveAttribute('data-admission', '2');
  await expect(status).toHaveText('Searching…');
  expect(await next.boundingBox()).toEqual(bounds);
  await field.fill('absent');
  await field.press('Enter');
  await expect(status).toHaveText('No matches');
  expect(await next.boundingBox()).toEqual(bounds);
  await host.dispatchEvent('release-search');
  await expect(host).toHaveAttribute('data-cancelled', /2/);
  await expect(status).toHaveText('No matches');
  await field.press('ControlOrMeta+k');
  await page.locator('[data-action="openSubtitles"]').click();
  await expect(editor).toHaveValue('Other file');
  await expect(bar).toHaveCount(0);
});

test('Find focuses the Text Tools query when a custom layout hides the cue list', async ({
  page,
}) => {
  await page.goto('/tests/frontend/text-editing/?find=hidden');
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await expect(editor).toHaveValue(/été/);
  await expect(page.locator('.cue-table')).toBeHidden();
  await editor.press('ControlOrMeta+f');
  await expect(page.getByRole('dialog').getByLabel('Find text')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(editor).toBeFocused();
});

test('Find keeps the controls and a complete row visible at the minimum list size', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1026, height: 700 });
  const { bar, field, status } = await open(page, 'small');
  await field.press('Enter');
  await expect(status).toHaveText('1 of 3');
  const box = await page.locator('.cue-table').boundingBox();
  expect(box!.width).toBeLessThan(355);
  expect(box!.height).toBe(160);
  expect(await bar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  const height = await page
    .locator('.cue-list')
    .evaluate((el) => el.clientHeight);
  expect(height).toBeGreaterThanOrEqual(
    (await page.locator('[data-cue-id="1"]').boundingBox())!.height,
  );
});
