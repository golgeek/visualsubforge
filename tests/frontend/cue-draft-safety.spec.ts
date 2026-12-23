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
async function draft(page: Page, time?: string) {
  // Update both fields as one typing burst. Keep the subsequent action distinct
  // from an incidental focus-out commit when testing its own settlement.
  await editor(page).fill('Local draft');
  if (time)
    await start(page).evaluate((field: HTMLInputElement, value) => {
      field.value = value;
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }, time);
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
  for (const mode of ['rejected', 'false'] as const) {
    test(`a rejected draft survives ${action} (${mode})`, async ({ page }) => {
      test.skip(
        action === 'Save project layout' && mode !== 'rejected',
        'Layout-only save leaves the draft alone. There is no commit to resolve false or invalidate while awaiting it.',
      );
      await setup(page, mode, action === 'Save project layout');
      await draft(page, '00:00:29.000');
      if (mode === 'false' || action === 'Save project layout') {
        await command(page, 'apply');
        await expect(page.locator('#cue-commit-error')).toBeVisible();
        await idle(page);
      }
      const before = (await calls(page)).length;
      await act(page, action);
      const reason =
        mode === 'false'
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
          ? 'project_save layoutOnly'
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
async function changeMedia(page: Page) {
  await host(page).dispatchEvent('fixture-change-media');
  // Wait for the real MediaSession poll to publish the new session and cursor.
  await expect(
    page.locator('output').filter({ hasText: '00:00:24,000' }),
  ).toBeVisible();
}

for (const action of actions) {
  test(`accepted-stale: ${action} stops after committing the local draft`, async ({
    page,
  }) => {
    test.skip(
      action === 'Save project layout',
      'Layout-only save has no subtitle commit to hold.',
    );
    await setup(page, 'accepted-stale');
    await draft(page, '00:00:04.125');
    const before = (await calls(page)).length;
    await act(page, action);
    await expect(host(page)).toHaveAttribute('data-waiting', 'true');
    await expect(page.locator('main')).toHaveAttribute('aria-busy', 'true');

    switch (action) {
      case 'Edit Next Cue':
        // The next cue stays visible, so the changed filter key alone stops it.
        await page.getByLabel('Filter cues by text or number').fill('r');
        await expect(row(page, 3)).toBeVisible();
        break;
      case 'Select All':
        // This order contains cue 5 now and cues 2 and 5 after acceptance.
        await page.getByLabel('Filter cues by text or number').fill('Local');
        await expect(row(page, 5)).toBeVisible();
        await expect(row(page, 2)).toHaveCount(0);
        break;
      case 'Edit Previous Cue':
      case 'Copy Cues':
      case 'Paste Cues':
      case 'Paste Cues at Cursor':
        await changeMedia(page);
        break;
      case 'Use Their Version':
        await host(page).dispatchEvent('fixture-change-review');
        break;
      // For comparison rows the accepted edit itself supersedes the snapshot.
    }
    await host(page).dispatchEvent('fixture-release-edit');
    await idle(page);
    await host(page).dispatchEvent('fixture-read-version');
    await expect(host(page)).toHaveAttribute('data-revision', '1');
    expect(
      JSON.parse((await host(page).getAttribute('data-accepted-cue'))!),
    ).toMatchObject({
      id: 2,
      text: 'Local draft',
      startMs: 4125,
    });
    await expect(editor(page)).toHaveValue('Local draft');
    await expect(start(page)).toHaveValue('00:00:04,125');
    await expect(page.locator('#cue-commit-error')).toHaveCount(0);
    await expect(row(page, 2)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-cue-id][aria-pressed=true]')).toHaveCount(
      1,
    );
    await expect(page.locator('article.selected')).toHaveCount(0);
    expect((await calls(page)).slice(before)).toEqual(
      action === 'Use Their Version' ? ['inspect 0', 'edit'] : ['edit'],
    );
    if (action === 'Use Their Version')
      await expect(page.locator('footer')).toContainText(
        'The review changed. Open the package again.',
      );
    if (['Copy Cues', 'Paste Cues', 'Paste Cues at Cursor'].includes(action))
      await expect(page.locator('footer')).toContainText(
        'The document or media changed.',
      );
  });
}
test('a still-typing draft survives Save project layout', async ({ page }) => {
  await setup(page, 'typing', true);
  await host(page).dispatchEvent('fixture-read-version');
  const acceptedCue = await host(page).getAttribute('data-accepted-cue');
  await draft(page, '00:00:29.000');
  const before = (await calls(page)).length;
  await act(page, 'Save project layout');
  const issued = (await calls(page)).slice(before);
  // Layout patches rotate the attachment token without refreshing the document.
  expect(issued).toEqual(['project_save layoutOnly']);
  await host(page).dispatchEvent('fixture-read-version');
  expect(await host(page).getAttribute('data-accepted-cue')).toBe(acceptedCue);
  await expect(editor(page)).toHaveValue('Local draft');
  await expect(start(page)).toHaveValue('00:00:29.000');
  await expect(row(page, 2)).toHaveAttribute('aria-pressed', 'true');
});
test('Edit Next and Previous settle the draft and focus text while Play keeps the edit cursor', async ({
  page,
}) => {
  await setup(page, 'valid');
  await page
    .getByLabel(/^Audio waveform: click/)
    .click({ position: { x: 17, y: 8 } });
  await expect
    .poll(async () => (await calls(page)).at(-1))
    .toContain('previewPoint');
  const point = JSON.parse((await calls(page)).at(-1)!) as { seconds: number };
  expect(point.seconds).toBeGreaterThan(0);
  expect(point.seconds).toBeLessThan(4);
  await draft(page);
  for (const [action, id] of [
    ['Edit Next Cue', 3],
    ['Edit Previous Cue', 2],
  ] as const) {
    const before = (await calls(page)).length;
    await act(page, action);
    await expect(row(page, id)).toHaveAttribute('aria-pressed', 'true');
    await expect(editor(page)).toBeFocused();
    const navigation = id === 3 ? ['edit'] : [];
    expect((await calls(page)).slice(before)).toEqual(navigation);
    await command(page, 'restartPlayback');
    await expect
      .poll(async () => (await calls(page)).slice(before))
      .toEqual([
        ...navigation,
        JSON.stringify({
          kind: 'startRun',
          start: point.seconds,
          end: null,
          looping: false,
          audition: 'whole',
        }),
      ]);
    await idle(page);
    await command(page, 'stopPlayback');
    await idle(page);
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
    await draft(page);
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
    await draft(page);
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

test('selecting a visible cue stops when its accepted edit removes it from the current filter', async ({
  page,
}) => {
  await setup(page, 'accepted-stale');
  await page.getByLabel('Filter cues by text or number').fill('Revised');
  await expect(row(page, 2)).toBeVisible();
  await draft(page, '00:00:04.125');
  const before = (await calls(page)).length;
  await row(page, 2).dispatchEvent('click');
  await expect(host(page)).toHaveAttribute('data-waiting', 'true');
  await host(page).dispatchEvent('fixture-release-edit');
  await idle(page);
  await expect(row(page, 2)).toHaveCount(0);
  await expect(editor(page)).toHaveValue('Local draft');
  await host(page).dispatchEvent('fixture-read-version');
  await expect(host(page)).toHaveAttribute('data-revision', '1');
  expect((await calls(page)).slice(before)).toEqual(['edit']);
});

for (const mode of ['superseded', 'wrong-session-reply']) {
  test(`a media change during the first preview stops a split selection from extending (${mode})`, async ({
    page,
  }) => {
    await setup(page, mode);
    await host(page).dispatchEvent('fixture-hold-preview');
    const before = (await calls(page)).length;
    await act(page, 'Select Split change');
    await expect(host(page)).toHaveAttribute('data-waiting-preview', 'true');
    await host(page).dispatchEvent('fixture-change-media');
    await host(page).dispatchEvent('fixture-release-preview');
    await idle(page);
    await expect(
      page.locator('output').filter({ hasText: '00:00:24,000' }),
    ).toBeVisible();
    await expect(row(page, 6)).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-cue-id][aria-pressed=true]')).toHaveCount(
      1,
    );
    expect((await calls(page)).slice(before)).toEqual([
      'range 16,18',
      JSON.stringify({ kind: 'previewPoint', seconds: 16 }),
    ]);
  });
}

test('a successful edit invalidates a comparison row captured at the previous revision', async ({
  page,
}) => {
  await setup(page, 'heldPage');
  await draft(page);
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

for (const input of ['keyboard', 'pointer']) {
  test(`blur accepts both cue versions after newer ${input} input`, async ({
    page,
  }) => {
    await setup(page, 'accepted-stale');
    await editor(page).fill('First version');
    if (input === 'keyboard') {
      await editor(page).press('Tab');
      await expect(host(page)).toHaveAttribute('data-waiting', 'true');
      await page.keyboard.press('Shift+Tab');
      await expect(editor(page)).toBeFocused();
      await editor(page).press('End');
      await page.keyboard.type(' updated');
    } else {
      await page
        .getByRole('button', { name: 'Start here', exact: true })
        .click();
      await expect(host(page)).toHaveAttribute('data-waiting', 'true');
    }
    await host(page).dispatchEvent('fixture-release-edit');
    await expect
      .poll(async () => (await calls(page)).filter((c) => c === 'edit').length)
      .toBe(2);
    await host(page).dispatchEvent('fixture-read-version');
    await expect(host(page)).toHaveAttribute('data-revision', '1');
    expect(
      JSON.parse((await host(page).getAttribute('data-accepted-cue'))!),
    ).toMatchObject({
      id: 2,
      text: 'First version',
      startMs: 4000,
      endMs: 6000,
    });
    await host(page).dispatchEvent('fixture-release-edit');
    await expect
      .poll(async () => {
        await host(page).dispatchEvent('fixture-read-version');
        return host(page).getAttribute('data-revision');
      })
      .toBe('2');
    const text =
      input === 'keyboard' ? 'First version updated' : 'First version';
    const startMs = input === 'keyboard' ? 4000 : 0;
    expect(
      JSON.parse((await host(page).getAttribute('data-accepted-cue'))!),
    ).toMatchObject({
      id: 2,
      text,
      startMs,
      endMs: 6000,
    });
    await expect(editor(page)).toHaveValue(text);
    await expect(start(page)).toHaveValue(
      input === 'keyboard' ? '00:00:04,000' : '00:00:00,000',
    );
    await expect(page.locator('#cue-commit-error')).toHaveCount(0);
    expect((await calls(page)).filter((call) => call === 'edit')).toHaveLength(
      2,
    );
    if (input === 'keyboard') await expect(editor(page)).toBeFocused();
  });
}

test('Close Media waits for the cue before detaching the project and resetting the timeline', async ({
  page,
}) => {
  await setup(page, 'accepted-stale', true);
  await row(page, 2).dblclick();
  const range = page.locator('footer').getByText(/Range .*Cue-bound/);
  await expect(range).toBeVisible();
  await editor(page).fill('Pending edit');
  await editor(page).press('Tab');
  await expect(host(page)).toHaveAttribute('data-waiting', 'true');
  const before = (await calls(page)).length;
  await command(page, 'closeMedia');
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'true');
  expect((await calls(page)).slice(before)).toEqual([]);
  await host(page).dispatchEvent('fixture-release-edit');
  await idle(page);
  expect((await calls(page)).slice(before)).toEqual([
    '{"kind":"close"}',
    'project_detach',
    'status',
  ]);
  await expect(editor(page)).toHaveValue('Pending edit');
  await expect(range).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Start here', exact: true }),
  ).toHaveCount(0);
  await expect(page.locator('footer')).not.toContainText(
    'Wait for the current subtitle operation',
  );
});

test('review options use the accepted revision after a pending cue edit', async ({
  page,
}) => {
  await setup(page, 'accepted-stale');
  await page.getByText('Comparison options', { exact: true }).click();
  await editor(page).fill('Pending edit');
  await page.getByLabel('Ignore tags', { exact: true }).check();
  await expect(host(page)).toHaveAttribute('data-waiting', 'true');
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'true');
  expect(await calls(page)).not.toContain('options 0');
  await host(page).dispatchEvent('fixture-release-edit');
  await idle(page);
  expect((await calls(page)).filter((c) => c.startsWith('options '))).toEqual([
    'options 1',
  ]);
  await expect(page.getByLabel('Ignore tags', { exact: true })).toBeChecked();
});

test('a rejected pending edit keeps media and project attached', async ({
  page,
}) => {
  await setup(page, 'accepted-stale', true);
  await draft(page, '00:00:29.000');
  await editor(page).press('Tab');
  await expect(host(page)).toHaveAttribute('data-waiting', 'true');
  const before = (await calls(page)).length;
  await command(page, 'closeMedia');
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'true');
  await host(page).dispatchEvent('fixture-release-edit');
  await idle(page);
  expect((await calls(page)).slice(before)).toEqual([]);
  await expect(page.locator('#cue-commit-error')).toContainText(
    'Start must precede end',
  );
  await expect(
    page.getByRole('button', { name: 'Start here', exact: true }),
  ).toBeVisible();
  await expect(start(page)).toHaveValue('00:00:29.000');
});

test('a review export captured at the old revision stops before opening its dialog', async ({
  page,
}) => {
  await setup(page, 'accepted-stale');
  await editor(page).fill('Pending edit');
  await editor(page).press('Tab');
  await expect(host(page)).toHaveAttribute('data-waiting', 'true');
  await command(page, 'exportComparisonReport');
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'true');
  await host(page).dispatchEvent('fixture-release-edit');
  await idle(page);
  await expect(page.locator('footer')).toContainText(
    'Try again with the current comparison',
  );
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
