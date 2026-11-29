import { expect, test, type Page } from '@playwright/test';

const actions = [
  'Save project layout',
  'Select Split change',
  'Select Merged change',
  'Shifted block',
  'Use Their Version',
  'Edit Next Cue',
  'Edit Previous Cue',
  'Select All',
  'Copy Cues',
  'Paste Cues',
  'Paste Cues at Cursor',
] as const;
type Action = (typeof actions)[number];
const row = (page: Page, id: number) => page.locator(`[data-cue-id="${id}"]`);
const host = (page: Page) => page.locator('#test');
const editor = (page: Page) =>
  page.getByLabel('Subtitle text', { exact: true });
const start = (page: Page) => page.getByLabel('Cue start', { exact: true });
const idle = (page: Page) =>
  expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
const command = (page: Page, action: string) =>
  host(page).evaluate(
    (el, detail) =>
      el.dispatchEvent(new CustomEvent('fixture-command', { detail })),
    action,
  );
async function calls(page: Page): Promise<string[]> {
  return JSON.parse((await host(page).getAttribute('data-calls')) ?? '[]');
}
async function setup(page: Page, mode: string, layout = false) {
  await page.goto(
    '/tests/frontend/version-comparison/?draftSafety&mode=' + mode,
  );
  await row(page, 2).click();
  await expect(row(page, 2)).toHaveAttribute('aria-pressed', 'true');
  await idle(page);
  if (layout) {
    await command(page, 'saveProject');
    await page
      .getByRole('button', { name: 'Create Project', exact: true })
      .click();
    await expect(page.locator('dialog[open]')).toHaveCount(0);
    await idle(page);
  }
  await page.getByRole('button', { name: /compared with/ }).click();
  await expect(
    page.getByRole('button', { name: 'Select Split change' }),
  ).toBeVisible();
}
async function draft(page: Page, invalid: boolean) {
  // Update both fields as one typing burst. Keep the subsequent action distinct
  // from an incidental focus-out commit when testing its own settlement.
  await editor(page).fill('Local draft');
  if (invalid)
    await start(page).evaluate((field: HTMLInputElement) => {
      field.value = '00:00:29.000';
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
}
async function act(page: Page, action: Action) {
  switch (action) {
    case 'Save project layout':
      await command(page, 'arrangePanels');
      await page.getByRole('button', { name: action }).click();
      await expect(page.getByRole('dialog')).toContainText(
        'Project layout saved',
      );
      await page.getByRole('button', { name: 'Done', exact: true }).click();
      return;
    case 'Use Their Version':
      await command(page, 'openReviewPackage');
      await page.getByRole('button', { name: action }).click();
      return;
    case 'Shifted block':
      await page
        .getByRole('button', { name: /^Shifted 3 cues/ })
        .dispatchEvent('click');
      return;
    case 'Select Split change':
    case 'Select Merged change':
      await page.getByRole('button', { name: action }).dispatchEvent('click');
      return;
    case 'Select All':
      await row(page, 2).dispatchEvent('keydown', { key: 'a', ctrlKey: true });
      return;
    case 'Copy Cues':
    case 'Paste Cues':
      await row(page, 2).dispatchEvent(
        action === 'Copy Cues' ? 'copy' : 'paste',
      );
      return;
    case 'Paste Cues at Cursor':
      await command(page, 'pasteCuesAtCursor');
      return;
    case 'Edit Next Cue':
      await command(page, 'nextCue');
      return;
    case 'Edit Previous Cue':
      await command(page, 'previousCue');
      return;
  }
}

for (const action of actions) {
  for (const mode of ['rejected', 'false', 'stale'] as const) {
    test(`a rejected draft survives ${action} (${mode})`, async ({ page }) => {
      test.skip(
        action === 'Save project layout' && mode !== 'rejected',
        'Layout-only save reads status. There is no commit to resolve false or invalidate while awaiting it.',
      );
      await setup(page, mode, action === 'Save project layout');
      await draft(page, true);
      if (mode === 'false' || action === 'Save project layout') {
        await command(page, 'apply');
        await expect(page.locator('#cue-commit-error')).toBeVisible();
        await idle(page);
      }
      const before = (await calls(page)).length;
      await act(page, action);
      if (mode === 'stale') {
        await expect(host(page)).toHaveAttribute('data-waiting', 'true');
        await host(page).dispatchEvent('fixture-invalidate');
      }
      const reason =
        mode === 'stale'
          ? 'Review target changed'
          : mode === 'false'
            ? 'Could not refresh subtitles; edit retained'
            : 'Start must precede end';
      await expect(page.locator('#cue-commit-error')).toContainText(reason);
      await idle(page);
      await expect(editor(page)).toHaveValue('Local draft');
      await expect(start(page)).toHaveValue('00:00:29.000');
      await expect(
        page.locator('[data-cue-id][aria-pressed=true]'),
      ).toHaveCount(1);
      await expect(row(page, 2)).toHaveAttribute('aria-pressed', 'true');
      await expect(page.locator('article.selected')).toHaveCount(0);
      const issued = (await calls(page)).slice(before);
      expect(issued).toContain(
        action === 'Save project layout'
          ? 'project_save'
          : mode === 'false'
            ? 'status'
            : 'edit',
      );
      expect(
        issued.filter((c) =>
          /^(range |\{|import |copy_cues|paste_cues|open$|save$)/.test(c),
        ),
      ).toEqual([]);
      await host(page).dispatchEvent('fixture-read-version');
      await expect(host(page)).toHaveAttribute('data-revision', '0');
    });
  }
}
test('a still-typing draft survives Save project layout', async ({ page }) => {
  await setup(page, 'typing', true);
  await draft(page, true);
  const before = (await calls(page)).length;
  await act(page, 'Save project layout');
  const issued = (await calls(page)).slice(before);
  expect(issued.slice(0, issued.indexOf('status') + 1)).toEqual([
    'project_save',
    'status',
  ]);
  await expect(editor(page)).toHaveValue('Local draft');
  await expect(start(page)).toHaveValue('00:00:29.000');
  await expect(row(page, 2)).toHaveAttribute('aria-pressed', 'true');
});
test('Edit Next and Previous focus text and Play the newly edited range', async ({
  page,
}) => {
  await setup(page, 'valid');
  await draft(page, false);
  for (const [action, id, from, to] of [
    ['Edit Next Cue', 3, 7, 9],
    ['Edit Previous Cue', 2, 4, 6],
  ] as const) {
    const before = (await calls(page)).length;
    await act(page, action);
    await expect(row(page, id)).toHaveAttribute('aria-pressed', 'true');
    await expect(editor(page)).toBeFocused();
    await command(page, 'play');
    await idle(page);
    const issued = (await calls(page)).slice(before);
    expect(issued).toContain(
      JSON.stringify({ kind: 'playSelection', start: from, end: to }),
    );
    if (id === 3) {
      expect(issued).toContain('edit');
      expect(issued.indexOf('edit')).toBeLessThan(issued.indexOf('range 7,9'));
    }
  }
  await expect(editor(page)).toHaveValue('Local draft');
});
for (const [action, ipc] of [
  ['Copy Cues', 'copy_cues'],
  ['Paste Cues', 'paste_cues'],
  ['Paste Cues at Cursor', 'paste_cues'],
] as const) {
  test(`valid draft commits before ${action}`, async ({ page }) => {
    await setup(page, 'valid');
    await draft(page, false);
    await act(page, action);
    await expect.poll(() => calls(page)).toContain(ipc + ' 1');
    if (ipc === 'paste_cues') await expect(editor(page)).toHaveValue('Pasted');
  });
}
for (const mode of ['valid', 'renew', 'same']) {
  test(`Use Their Version reinspects the committed draft (${mode})`, async ({
    page,
  }) => {
    await setup(page, mode);
    await draft(page, false);
    await act(page, 'Use Their Version');
    await expect.poll(() => calls(page)).toContain('inspect 1');
    if (mode === 'same') {
      await expect(page.locator('footer')).toContainText(
        'The review changed. Open the package again.',
      );
      expect(await calls(page)).not.toContain('import useTheirs');
      return;
    }
    if (mode === 'renew') {
      await expect(page.getByRole('dialog')).toContainText('Morgan');
      expect(await calls(page)).not.toContain('import useTheirs');
      await page.getByRole('button', { name: 'Use Their Version' }).click();
    }
    await expect.poll(() => calls(page)).toContain('import useTheirs');
    await idle(page);
    await command(page, 'undo');
    await idle(page);
    // This model replaces the cue list on import, just as the existing
    // comparison fixture does. Select the original local cue after Undo.
    await row(page, 2).click();
    await expect(editor(page)).toHaveValue('Local draft');
  });
}

test('a successful edit invalidates a comparison row captured at the previous revision', async ({
  page,
}) => {
  await setup(page, 'heldPage');
  await draft(page, false);
  const before = (await calls(page)).length;
  await act(page, 'Select Split change');
  await idle(page);
  expect((await calls(page)).slice(before)).toEqual(['edit']);
  await expect(row(page, 2)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('article.selected')).toHaveCount(0);
  await host(page).dispatchEvent('fixture-read-version');
  await expect(host(page)).toHaveAttribute('data-revision', '1');
  await expect(host(page)).toHaveAttribute('data-waiting-page', 'true');
  await act(page, 'Select Split change');
  await idle(page);
  expect((await calls(page)).slice(before)).toEqual(['edit']);
  await expect(row(page, 2)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('article.selected')).toHaveCount(0);
  await host(page).dispatchEvent('fixture-release-page');
  await expect(
    page.getByRole('button', { name: 'Select Added change' }),
  ).toBeVisible();
  // A fresh click uses the newly computed comparison.
  await act(page, 'Select Split change');
  await expect(row(page, 6)).toHaveAttribute('aria-pressed', 'true');
  await expect(row(page, 7)).toHaveAttribute('aria-pressed', 'true');
});
