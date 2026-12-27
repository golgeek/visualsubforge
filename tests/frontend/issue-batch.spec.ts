import { test, expect } from '@playwright/test';

test('mixed proposals apply immediately in one Undo step, keeping manual spelling', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/tests/frontend/issue-batch/');
  const host = page.locator('#test');
  const dock = page.locator('.review-dock');
  const action = dock.locator('.apply-all');
  await expect(action).toHaveText('Apply All (4)');
  await expect(action).toBeEnabled();
  await expect(dock.locator('.finding')).toHaveCount(6);
  await expect(dock.locator('.finding input:checked')).toHaveCount(5);
  await expect(dock).toContainText('7 affected cues');
  const before = await host.getAttribute('data-cues');
  await dock.screenshot({ path: info.outputPath('mixed.png') });
  await action.click();
  await expect(host).toHaveAttribute('data-commits', '1');
  await expect(host).toHaveAttribute(
    'data-accepted',
    'shot,line,quotes,overlap',
  );
  await expect(dock.locator('.finding')).toHaveCount(1);
  await expect(dock.locator('.finding')).toContainText('Spelling');
  await expect(dock.locator('.finding .primary')).toBeFocused();
  const after = await host.getAttribute('data-cues');
  expect(after).not.toEqual(before);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(host).toHaveAttribute('data-cues', before!);
  await expect(action).toBeEnabled();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(host).toHaveAttribute('data-cues', after!);
});

test('plugin groups stay linked, exclusions survive filters, and preview is read-only', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1200, height: 970 });
  await page.goto('/tests/frontend/issue-batch/?failure');
  const host = page.locator('#test');
  const dock = page.locator('.review-dock');
  await expect(dock).toContainText('Timed out');
  await dock.getByLabel('Source', { exact: true }).selectOption('plugins');
  const action = dock.locator('.apply-all');
  await expect(action).toHaveText('Apply filtered (1)');
  const rows = dock.locator('.finding');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('<literal> curly quotes');
  await rows.first().locator('.primary').click();
  await expect(rows.first().locator('ins')).toHaveCount(2);
  await rows.first().locator('input').uncheck();
  await expect(rows.last().locator('input')).not.toBeChecked();
  await expect(action).toBeDisabled();
  await dock.getByRole('button', { name: 'Reset filters' }).click();
  await expect(action).toHaveText('Apply All (3)');
  await dock.getByLabel('Fixable only').check();
  await expect(rows).toHaveCount(5);
  await dock.getByRole('button', { name: 'Show changes' }).click();
  await expect(dock.locator('.preview')).toContainText('6 → 3');
  await dock.screenshot({ path: info.outputPath('preview.png') });
  await expect(host).not.toHaveAttribute('data-commits', /.+/);
  await action.click();
  await expect(host).toHaveAttribute('data-accepted', 'shot,line,overlap');
});
test('selection excludes linked writes and stale acceptance is not replayed', async ({
  page,
}) => {
  await page.goto('/tests/frontend/issue-batch/?stale');
  const host = page.locator('#test');
  const dock = page.locator('.review-dock');
  await expect(dock.locator('.apply-all')).toBeEnabled();
  await page.locator('[data-cue-id="4"]').click();
  await dock.getByLabel('Issues & Fixes scope').selectOption('selected');
  await expect(dock).toContainText('A linked change falls outside this scope');
  await expect(dock.locator('.apply-all')).toBeDisabled();
  await dock.getByLabel('Issues & Fixes scope').selectOption('all');
  await dock.evaluate((el) =>
    Object.assign(el.style, { width: '320px', height: '160px', flex: 'none' }),
  );
  await dock.locator('.apply-all').click();
  const warning = dock.getByRole('button', {
    name: /The subtitles or draft changed/,
  });
  await expect(warning).toBeInViewport();
  await expect(dock.getByRole('status')).toContainText('findings');
  await warning.click();
  const details = dock
    .getByRole('alert')
    .filter({ hasText: 'Check again to refresh suggestions' });
  await expect(details).toBeFocused();
  await expect(details).toBeInViewport();
  await expect(host).not.toHaveAttribute('data-commits', /.+/);
});
test('the French light dock keeps fields and actions readable at 320, 660 and 680 px', async ({
  page,
}, info) => {
  // Give the containing workspace row enough height for the tall dock.
  // A clipped child still reports a full local bounding box and scroll width.
  await page.setViewportSize({ width: 1800, height: 1180 });
  await page.goto('/tests/frontend/issue-batch/?language=fr&theme=light');
  const dock = page.locator('.review-dock');
  await expect(dock.locator('.apply-all')).toBeEnabled();
  const checkAlignment = async () => {
    const row = dock.locator('.finding').first();
    const checkbox = (await row.locator('input').boundingBox())!;
    const label = (await row.locator('.primary').boundingBox())!;
    expect(checkbox.y + checkbox.height / 2).toBeGreaterThanOrEqual(label.y);
    expect(checkbox.y + checkbox.height / 2).toBeLessThanOrEqual(
      label.y + label.height,
    );
  };
  for (const width of [320, 660, 680]) {
    await dock.evaluate(
      (el, width) =>
        Object.assign(el.style, {
          width: width + 'px',
          height: '160px',
          flex: 'none',
        }),
      width,
    );
    await expect(dock.locator('.apply-all')).toContainText(
      'Tout appliquer (4)',
    );
    await expect(dock.locator('.filters-toggle')).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    await dock.screenshot({
      path: info.outputPath('short-fr-' + width + '.png'),
    });
    const first = dock.locator('.finding .primary').first();
    await expect(first).toBeInViewport();
    await dock.locator('.filters-toggle').click();
    await expect(dock.getByLabel('Source', { exact: true })).toBeVisible();
    await dock.locator('.filters-toggle').click();
    await dock.evaluate((el) => (el.style.height = '350px'));
    await expect(dock.locator('.filters label span')).toHaveCount(3);
    await expect(dock.getByLabel('Source', { exact: true })).toBeVisible();
    expect(
      await dock.evaluate((el) =>
        [
          el,
          ...el.querySelectorAll(
            '.filters label,.primary-actions,.options,.finding,nav,button',
          ),
        ]
          .filter((e) => e.scrollWidth > e.clientWidth + 1)
          .map((e) => e.textContent?.slice(0, 60)),
      ),
    ).toEqual([]);
    await expect(dock).toBeInViewport({ ratio: 1 });
    await expect(dock.getByLabel('Source', { exact: true })).toBeInViewport({
      ratio: 1,
    });
    await expect(first).toBeInViewport();
    await checkAlignment();
    await dock.screenshot({ path: info.outputPath('fr-' + width + '.png') });
  }
  await page.addStyleTag({
    content:
      '.review-dock :is(button,select,label,.status-slot){font-size:16px!important}',
  });
  await dock.evaluate((el) => {
    el.style.width = '320px';
    el.style.height = '445px';
  });
  await expect(dock.locator('.apply-all')).toBeInViewport({ ratio: 1 });
  await expect(dock.getByLabel('Source', { exact: true })).toBeInViewport({
    ratio: 1,
  });
  for (const field of await dock.locator('.filters label').all()) {
    expect(
      await field.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
  }
  await checkAlignment();
  await dock.screenshot({ path: info.outputPath('fr-large-type.png') });
});

test('keyboard inspection, Skip and Apply & next preserve unresolved findings', async ({
  page,
}) => {
  await page.goto('/tests/frontend/issue-batch/');
  const dock = page.locator('.review-dock');
  const rows = dock.locator('.finding');
  await page.setViewportSize({ width: 1440, height: 970 });
  await expect(dock.locator('.apply-all')).toBeEnabled();
  await rows.first().locator('.primary').press('Enter');
  await expect(rows.first()).toContainText('00:00:25.000');
  await rows.first().getByRole('button', { name: 'Skip' }).press('Enter');
  await expect(rows.nth(1).locator('.primary')).toBeFocused();
  await expect(rows.first().locator('input')).not.toBeChecked();
  await expect(dock.getByLabel('All eligible fixes')).toHaveJSProperty(
    'indeterminate',
    true,
  );
  // Skip navigates to another cue. Keyboard press does not wait for the
  // control to become enabled after the accepted cue selection refreshes.
  const applyNext = rows.nth(1).getByRole('button', { name: 'Apply & next' });
  await expect(applyNext).toBeEnabled();
  await applyNext.focus();
  await expect(applyNext).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('#test')).toHaveAttribute('data-accepted', 'line');
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(1).locator('.primary')).toBeFocused();
  await expect(rows.first()).toContainText('Cue 2');
  await expect(rows.first().locator('input')).not.toBeChecked();
  await expect(dock.locator('.apply-all')).toHaveText('Apply All (2)');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(dock.locator('.apply-all')).toHaveText('Apply All (3)');
  await expect(rows.first().locator('input')).not.toBeChecked();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(dock.locator('.apply-all')).toHaveText('Apply All (2)');
  await dock.locator('.apply-all').click();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-accepted',
    'line,quotes,overlap',
  );
});

test('resetting a timing family never reselects a larger trim to a rejected endpoint', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/tests/frontend/issue-batch/?replan');
  const dock = page.locator('.review-dock');
  const action = dock.locator('.apply-all');
  await expect(action).toBeEnabled();
  await page.keyboard.press('Control+k');
  const search = page.getByLabel('Search actions or cues');
  await search.fill('Fix Gaps and Overlaps');
  await search.press('Enter');
  await expect(action).toHaveText('Apply filtered (1)');
  const row = dock.locator('.finding[data-index="6"]');
  await row.locator('.primary').click();
  await expect(row).toContainText('00:00:36.920');
  await row.locator('input').uncheck();
  await dock.getByRole('button', { name: 'Reset filters' }).click();
  await expect(row).toContainText('00:00:35.100');
  await expect(row.locator('input')).not.toBeChecked();
  await expect(action).toHaveText('Apply All (3)');
  await action.click();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-accepted',
    'shot,line,quotes',
  );
});
test('an older preview cannot replace a newer selection and drafts prevent writing', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/tests/frontend/issue-batch/?slow');
  const dock = page.locator('.review-dock');
  const host = page.locator('#test');
  const action = dock.locator('.apply-all');
  await expect(action).toBeEnabled();
  await dock.getByRole('button', { name: 'Show changes' }).click();
  await dock.locator('.finding input').first().uncheck();
  await expect(host).toHaveAttribute('data-preview', 'pending');
  await dock.locator('.finding input').nth(1).uncheck();
  await expect(dock.locator('.preview')).toContainText('6 → 3');
  await expect(host).toHaveAttribute('data-preview', 'returned');
  await expect(dock.locator('.preview')).toContainText('6 → 3');
  await expect(action).toHaveText('Apply All (2)');
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await editor.fill('Unfinished draft');
  await expect(action).toBeDisabled();
  await expect(editor).toHaveValue('Unfinished draft');
  await expect(host).not.toHaveAttribute('data-commits', /.+/);
});
test('a checker filter follows its installation when another checker takes its name and position', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/tests/frontend/issue-batch/?duplicate');
  const host = page.locator('#test');
  const dock = page.locator('.review-dock');
  const action = dock.locator('.apply-all');
  const source = dock.getByLabel('Source', { exact: true });
  const rows = dock.locator('.finding');
  const again = dock.getByRole('button', { name: 'Check again' });
  await source.selectOption({ label: '1. Quotes' });
  await expect(rows).toHaveCount(2);
  await host.evaluate((el) => el.setAttribute('data-order', 'reordered'));
  await again.click();
  await expect(source.locator('option:checked')).toHaveText('2. Quotes');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('curly quotes');
  await expect(action).toHaveText('Apply filtered (1)');
  await host.evaluate((el) => el.setAttribute('data-order', 'removed'));
  await again.click();
  await expect(source.locator('option[value="checker:pack-b"]')).toHaveText(
    '1. Quotes',
  );
  await expect(source.locator('option:checked')).toHaveText(
    'Selected checker · no results',
  );
  await expect(rows).toHaveCount(0);
  await expect(action).toBeDisabled();
  await source.selectOption({ label: '1. Quotes' });
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Other checker');
  await action.click();
  await expect(host).toHaveAttribute('data-accepted', 'other');
});

test('the complete filtered index includes distant pages without restoring exclusions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/tests/frontend/issue-batch/?pages');
  const dock = page.locator('.review-dock');
  const action = dock.locator('.apply-all');
  await expect(action).toHaveText('Apply All (109)');
  await dock
    .getByLabel('Source', { exact: true })
    .selectOption('checker:pack-a');
  await dock.getByLabel('Issue severity').selectOption('advisory');
  await expect(action).toHaveText('Apply filtered (106)');
  await dock.getByRole('button', { name: 'Next page' }).click();
  await expect(dock.locator('.finding')).toHaveCount(7);
  await dock.locator('.finding input').last().uncheck();
  await dock.getByRole('button', { name: 'Previous page' }).click();
  await expect(action).toHaveText('Apply filtered (105)');
  await action.click();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-accepted',
    ['quotes', ...Array.from({ length: 104 }, (_, i) => 'p' + (i + 9))].join(
      ',',
    ),
  );
  await expect(dock.locator('.finding')).toHaveCount(1);
  await expect(dock.locator('.finding')).toContainText('Cue 113');
});
test('unsafe and conflicting changes stay out of both Fixable only and the batch', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/tests/frontend/issue-batch/?blocked');
  const dock = page.locator('.review-dock');
  await expect(dock.locator('.apply-all')).toHaveText('Apply All (2)');
  await expect(dock).toContainText('Incompatible changes');
  await expect(dock).toContainText('cannot be applied safely');
  await dock.getByLabel('Fixable only').check();
  await expect(dock.locator('.finding')).toHaveCount(3);
  await dock.locator('.apply-all').click();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-accepted',
    'quotes,overlap',
  );
});

test('inspecting a related cue preserves even a single selected list row', async ({
  page,
}) => {
  await page.goto('/tests/frontend/issue-batch/');
  const dock = page.locator('.review-dock');
  await expect(dock.locator('.apply-all')).toBeEnabled();
  await page.locator('[data-cue-id="7"]').click();
  await dock.getByLabel('Issues & Fixes scope').selectOption('selected');
  await expect(dock.locator('.apply-all')).toHaveText('Apply selected (1)');
  await dock.getByRole('button', { name: 'Related cue' }).click();
  await expect(page.getByLabel('Subtitle text', { exact: true })).toHaveValue(
    'Second',
  );
  await expect(dock.locator('.apply-all')).toHaveText('Apply selected (1)');
  await expect(dock.locator('.finding')).toContainText('Cue 7');
  const retained = async () => {
    await expect(page.locator('[data-cue-id="7"]')).toHaveClass(/\bselected\b/);
    await expect(page.locator('[data-cue-id="8"]')).not.toHaveClass(
      /\bselected\b/,
    );
  };
  await retained();
  await dock.locator('.apply-all').click();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-accepted',
    'overlap',
  );
  await expect(dock.locator('.finding')).toHaveCount(0);
  await retained();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(dock.locator('.apply-all')).toHaveText('Apply selected (1)');
  await retained();
});

test('dragging Cues and Review preserves a draft, the active plan and the saved split', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/tests/frontend/issue-batch/');
  const host = page.locator('#test');
  const dock = page.locator('.review-dock');
  const divider = page.getByRole('separator', {
    name: 'Resize Cues and Review',
  });
  await expect(dock.locator('.apply-all')).toBeEnabled();
  await expect(divider).toHaveAttribute('aria-valuenow', '58');
  const plan = await host.getAttribute('data-plan');
  const original = await host.getAttribute('data-cues');
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await editor.fill('Work in progress');
  await expect(editor).toHaveAttribute('aria-invalid', 'true');
  await expect(host).toHaveAttribute('data-edits', '1');
  const box = (await divider.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x - 110, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(divider).not.toHaveAttribute('aria-valuenow', '58');
  const split = (await divider.getAttribute('aria-valuenow'))!;
  expect(Number(split)).toBeLessThan(58);
  await expect(host).toHaveAttribute('data-saved', split);
  await expect(host).toHaveAttribute('data-plan', plan!);
  await expect(host).toHaveAttribute('data-cues', original!);
  await expect(editor).toHaveValue('Work in progress');
  await expect(host).toHaveAttribute('data-edits', '1');
  await expect(editor).toBeFocused();
  await page.reload();
  await expect(divider).toHaveAttribute('aria-valuenow', split);
  await page.setViewportSize({ width: 650, height: 850 });
  await expect(divider).toBeHidden();
  await page.setViewportSize({ width: 1440, height: 970 });
  await expect(divider).toHaveAttribute('aria-valuenow', split);
  await divider.dblclick();
  await expect(divider).toHaveAttribute('aria-valuenow', '58');
  await expect(host).toHaveAttribute('data-saved', '58');
});

test('a single checker row discloses linked cues before expansion and never shows unrelated native results during a pause', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/tests/frontend/issue-batch/?joint');
  const dock = page.locator('.review-dock');
  const rows = dock.locator('.finding');
  await expect(dock.locator('.apply-all')).toBeEnabled();
  await dock.getByLabel('Source', { exact: true }).selectOption('plugins');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Cues 4–5 · 2 linked changes');
  await expect(dock).toContainText('2 affected cues');
  await dock.getByRole('button', { name: 'Pause checking' }).click();
  await expect(rows).toHaveCount(0);
  await expect(dock.getByRole('button', { name: /Next cue/ })).toBeDisabled();
  await expect(
    dock.getByRole('button', { name: /Previous cue/ }),
  ).toBeDisabled();
  await page.keyboard.press('F4');
  await expect(page.getByLabel('Subtitle text', { exact: true })).toHaveValue(
    'Intro',
  );
  const host = page.locator('#test');
  await host.evaluate((el) => el.setAttribute('data-delay-checker', 'yes'));
  await dock.getByRole('button', { name: 'Check again' }).click();
  await expect(host).toHaveAttribute('data-checker', 'waiting');
  await expect(rows).toHaveCount(0);
  await expect(dock.locator('.apply-all')).toBeDisabled();
  await expect(dock.getByRole('button', { name: /Next cue/ })).toBeDisabled();
  await page.keyboard.press('Shift+F4');
  await expect(page.getByLabel('Subtitle text', { exact: true })).toHaveValue(
    'Intro',
  );
  await host.dispatchEvent('checker-ready');
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Cues 4–5');
  await expect(dock.getByLabel('Source', { exact: true })).toHaveValue(
    'plugins',
  );
});
test('French proposal and manual details use actual edits without timing-only estimates', async ({
  page,
}) => {
  await page.goto('/tests/frontend/issue-batch/?manual&language=fr');
  const dock = page.locator('.review-dock');
  const rows = dock.locator('.finding');
  await expect(dock.locator('.apply-all')).toBeEnabled();
  await rows.first().locator('.primary').click();
  await expect(rows.first().locator('.proposal')).toContainText(
    '00:00:25,000 → 00:00:24,870',
  );
  await expect(rows.first()).not.toContainText('Outdated timing estimate');
  await rows.last().locator('.primary').click();
  await expect(rows.last()).toContainText('Vérifiez aussi le sous-titre 8.');
  await expect(rows.last()).not.toContainText('Outdated timing estimate');
});

test('Timing groups targets an overlap or the explicit context selection and works with Review closed', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  // Exercise the app-rendered Timing menu in both browser engines.
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'platform', { value: 'Linux x86_64' }),
  );
  await page.goto('/tests/frontend/issue-batch/');
  const host = page.locator('#test');
  const dock = page.locator('.review-dock');
  const dialog = page.getByRole('dialog', { name: 'Timing groups' });
  const mode = dialog.getByLabel('Apply to');
  const cue = dialog.getByRole('spinbutton', { name: 'Cue', exact: true });
  const cancel = dialog.getByRole('button', { name: 'Cancel' });
  const row = (id: number) => page.locator('[data-cue-id="' + id + '"]');
  await expect(dock.locator('.apply-all')).toBeEnabled();
  const before = await host.getAttribute('data-cues');
  await dock.locator('.finding .primary').last().click();
  await dock.getByRole('button', { name: /Intentional overlap/ }).click();
  await expect(cue).toHaveValue('7');
  await expect(mode).toHaveValue('cue');
  await cancel.click();
  await dock.getByRole('button', { name: 'Close review panel' }).click();
  await expect(dock).not.toBeVisible();

  await row(7).click();
  await row(8).click({ modifiers: ['Shift'] });
  await row(7).press('Shift+F10');
  await page.getByRole('menuitem', { name: /Timing groups/ }).click();
  await expect(host).toHaveAttribute('data-group-ids', '7,8');
  await expect(mode).toHaveValue('selection');
  await expect(mode.locator('option:checked')).toContainText('2');
  await dialog.getByLabel('Lock timing').check();
  await dialog.getByRole('button', { name: 'Assign', exact: true }).click();
  await expect(
    dialog.getByRole('button', { name: 'Apply groups' }),
  ).toBeEnabled();
  await cancel.click();
  await expect(host).toHaveAttribute('data-cues', before!);

  const menus = page.getByRole('navigation', { name: 'Application menus' });
  await menus.getByRole('button', { name: 'Timing', exact: true }).click();
  await page.locator('[data-action="timingGroups"]').click();
  await expect(dialog.getByLabel('Lock timing')).not.toBeChecked();
  await cancel.click();

  await page.keyboard.press('Control+k');
  const palette = page.getByRole('dialog', { name: 'Command palette' });
  const search = palette.getByLabel('Search actions or cues');
  await search.fill('intentional overlap');
  await expect(palette.locator('[aria-current=true]')).toHaveAttribute(
    'data-action',
    'timingGroups',
  );
  await search.press('Enter');
  await expect(dialog.getByLabel('Lock timing')).not.toBeChecked();
  await cancel.click();
  await expect(dock).not.toBeVisible();
  await expect(host).not.toHaveAttribute('data-assigned', 'true');
});

test('Skip excludes an inseparable checker fix after widening the cue scope', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/tests/frontend/issue-batch/');
  const dock = page.locator('.review-dock');
  const scope = dock.getByLabel('Issues & Fixes scope');
  const action = dock.locator('.apply-all');
  await expect(action).toBeEnabled();
  await page.locator('[data-cue-id="4"]').click();
  await scope.selectOption('selected');
  await expect(dock).toContainText('A linked change falls outside this scope');
  await expect(action).toBeDisabled();
  await dock.locator('.finding .primary').click();
  await dock.getByRole('button', { name: 'Skip' }).click();
  await scope.selectOption('all');
  await expect(action).toHaveText('Apply All (3)');
  const linked = dock
    .locator('.finding')
    .filter({ hasText: '2 linked changes' });
  await expect(linked).toHaveCount(2);
  await expect(linked.locator('input:checked')).toHaveCount(0);
  await action.click();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-accepted',
    'shot,line,overlap',
  );
});

test('French checker failures show recovery advice and disclose runtime text on request', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/tests/frontend/issue-batch/?failure&language=fr');
  const dock = page.locator('.review-dock');
  const alert = dock
    .getByRole('alert')
    .filter({ hasText: 'Résultats incomplets' });
  await expect(alert).toBeInViewport();
  await expect(alert).toContainText('Délai dépassé', { useInnerText: true });
  const message = alert.getByText('Plugin execution exceeded its deadline', {
    exact: true,
  });
  await expect(message).not.toBeVisible();
  await alert.getByText('Détails techniques', { exact: true }).click();
  await expect(message).toBeVisible();
  await expect(alert.getByRole('button')).toBeEnabled();
  await expect(dock.locator('.apply-all')).toBeEnabled();
});

test('choose the complete checker group or reflow, never both', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/tests/frontend/issue-batch/?competing');
  const dock = page.locator('.review-dock');
  const action = dock.locator('.apply-all');
  await expect(action).toHaveText('Apply All (2)');
  const reflow = dock.locator('.finding[data-index="2"]');
  const group = dock.locator('.finding[data-index="3"]');
  const linked = dock.locator('.finding[data-index="4"] input');
  await expect(group).toContainText(
    'Selecting this fix unchecks competing fixes',
  );
  await group.locator('input').check();
  await expect(linked).toBeChecked();
  await expect(action).toHaveText('Apply All (3)');
  await reflow.locator('input').check();
  await expect(linked).not.toBeChecked();
  await expect(group.locator('input')).not.toBeChecked();
  await reflow.locator('.primary').click();
  await expect(reflow).toContainText('Cues affected by the alternatives: 3–5');
  await dock.screenshot({ path: info.outputPath('choose-fix.png') });
  await linked.check();
  await expect(reflow.locator('input')).not.toBeChecked();
  await expect(dock.locator('.breakdown')).toContainText('2 manual');
  await action.click();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-accepted',
    'shot,quotes,overlap',
  );
});

test('a displaced reflow becomes eligible after the checker runs, while explicit rejections persist', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/tests/frontend/issue-batch/?competing');
  const dock = page.locator('.review-dock');
  const action = dock.locator('.apply-all');
  const shot = dock.locator('.finding[data-index="1"] input');
  const line = dock.locator('.finding[data-index="2"] input');
  const quotes = dock.locator('.finding[data-index="3"] input');
  await expect(action).toHaveText('Apply All (2)');
  await shot.uncheck();
  await quotes.check();
  await action.click();
  await expect(quotes).toHaveCount(0);
  await expect(line).toBeChecked();
  await expect(shot).not.toBeChecked();
  await expect(action).toHaveText('Apply All (1)');

  // An explicit rejection of the reflow itself must survive Undo and Redo.
  await line.uncheck();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(quotes).toBeVisible();
  await expect(quotes).not.toBeChecked();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await expect(quotes).toHaveCount(0);
  await expect(line).not.toBeChecked();
  await expect(shot).not.toBeChecked();
  await expect(action).toBeDisabled();
});

test('a checker outside Apply All stays optional and yields to explicit select all', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/tests/frontend/issue-batch/?competing&optional');
  const dock = page.locator('.review-dock');
  const action = dock.locator('.apply-all');
  await expect(action).toHaveText('Apply All (3)');
  const native = dock.locator('.finding[data-index="2"] input');
  const group = dock.locator('.finding[data-index="3"] input');
  await expect(native).toBeChecked();
  await group.check();
  await expect(native).not.toBeChecked();
  await dock.getByLabel('Source', { exact: true }).selectOption('builtIn');
  await expect(native).not.toBeChecked();
  await dock.getByLabel('All eligible fixes').check();
  await dock.getByRole('button', { name: 'Reset filters' }).click();
  await expect(native).toBeChecked();
  await expect(group).not.toBeChecked();
  await action.click();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-accepted',
    'shot,line,overlap',
  );
});

test('narrowing scope does not restore the fix displaced by a checker choice', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/tests/frontend/issue-batch/?competing');
  const dock = page.locator('.review-dock');
  const native = dock.locator('.finding[data-index="2"] input');
  await native.check();
  await dock.locator('.finding[data-index="3"] input').check();
  await expect(native).not.toBeChecked();
  await page.locator('[data-cue-id="3"]').click();
  await dock.getByLabel('Issues & Fixes scope').selectOption('selected');
  await expect(dock.locator('.finding')).toHaveCount(1);
  await expect(native).toBeVisible();
  await expect(native).not.toBeChecked();
  await expect(dock.locator('.apply-all')).toBeDisabled();
  await native.check();
  await dock.locator('.apply-all').click();
  await expect(page.locator('#test')).toHaveAttribute('data-accepted', 'line');
});

test('correcting a typo preserves declined fields and linked checker exclusions', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 970 });
  await page.goto('/tests/frontend/issue-batch/?typo');
  const dock = page.locator('.review-dock');
  const host = page.locator('#test');
  const action = dock.locator('.apply-all');
  await expect(action).toBeEnabled();
  await dock.locator('.finding[data-index="1"] input').uncheck();
  await dock.locator('.finding[data-index="3"] input').uncheck();
  await page.getByLabel('Subtitle text', { exact: true }).fill('Introduction');
  await expect(host).toHaveAttribute('data-cues', /Introduction/);
  await expect(action).toHaveText('Apply All (2)');
  await action.click();
  await expect(host).toHaveAttribute('data-accepted', 'line,overlap');
  await expect(host).toHaveAttribute('data-cues', /Introduction/);
});
