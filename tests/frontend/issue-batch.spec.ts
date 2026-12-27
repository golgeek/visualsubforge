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
  await dock.locator('.apply-all').click();
  await expect(dock).toContainText('Check again to refresh suggestions');
  await expect(host).not.toHaveAttribute('data-commits', /.+/);
});
test('the French light dock keeps fields and actions readable at 320, 660 and 680 px', async ({
  page,
}, info) => {
  await page.goto('/tests/frontend/issue-batch/?language=fr&theme=light');
  const dock = page.locator('.review-dock');
  await expect(dock.locator('.apply-all')).toBeEnabled();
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
    await dock.screenshot({ path: info.outputPath('fr-' + width + '.png') });
  }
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
  await rows
    .nth(1)
    .getByRole('button', { name: 'Apply & next' })
    .press('Enter');
  await expect(page.locator('#test')).toHaveAttribute('data-accepted', 'line');
  await expect(rows).toHaveCount(5);
  await expect(rows.nth(1).locator('.primary')).toBeFocused();
  await expect(rows.first()).toContainText('Cue 2');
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
    .selectOption('checker:Quotes');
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
