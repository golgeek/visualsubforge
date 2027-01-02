import { expect, test } from '@playwright/test';
import { waitForWorkspaceResize } from './stable-layout';

test('waveform cursor split targets the clicked cue, selects the new half and undoes in one edit', async ({
  page,
}) => {
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
  await page.goto('/tests/frontend/cue-editor/?groupMenu&echo=2');
  const row = (id: number) => page.locator('[data-cue-id="' + id + '"]');
  const host = page.locator('#test');
  await expect(row(1)).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const canvas = page.getByLabel(/^Audio waveform:/);
  const box = (await canvas.boundingBox())!;
  await canvas.click({
    button: 'right',
    position: { x: Math.round(box.width * 0.32), y: 35 },
  });
  const split = page.getByRole('menuitem', { name: 'Split at Cursor' });
  await expect(split).toBeEnabled();
  await expect(
    page.getByRole('menuitem', { name: /Shift \/ Align Cues/ }),
  ).toHaveCount(0);
  await expect(row(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(row(2)).toHaveAttribute('aria-pressed', 'false');
  const seek = Number(await host.getAttribute('data-last-seek'));
  expect(seek).toBeCloseTo(6.4, 1);
  await split.click();
  await expect(host).toHaveAttribute(
    'data-split-request',
    JSON.stringify({
      action: { kind: 'split', cueId: 2, atMs: Math.round(seek * 1000) },
      revision: 0,
    }),
  );
  await expect(row(4)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-cue-id][aria-pressed=true]')).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(row(4)).toHaveCount(0);
  await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'));
  await row(2).dispatchEvent('click');
  await expect(page.getByLabel('Cue start', { exact: true })).toHaveValue(
    '00:00:05,000',
  );
  await expect(page.getByLabel('Cue end', { exact: true })).toHaveValue(
    '00:00:08,000',
  );
  await expect(page.getByLabel('Subtitle text', { exact: true })).toHaveValue(
    'Three issues',
  );
  // Undo and row focus preserve the edit cursor even with a stale native clock.
  await canvas.focus();
  await canvas.dispatchEvent('contextmenu');
  await page.clock.runFor(32);
  await expect(page.getByRole('menu')).toBeVisible();
  await expect(split).toBeEnabled();
  await expect(
    page.getByRole('menuitem', { name: 'Paste Cues at Cursor' }),
  ).toBeEnabled();
});

test('table context menu keeps a selected run and retargets outside it', async ({
  page,
}) => {
  await page.goto('/tests/frontend/quality-checking/?editor=70');
  const row = (id: number) => page.locator('[data-cue-id="' + id + '"]');
  const menu = page.getByRole('menu', { name: 'Subtitle actions' });
  const selected = page.locator('[data-cue-id][aria-pressed="true"]');
  // Opening Issues & Fixes during startup moves the table under the pointer.
  await expect(page.locator('.review-dock .finding').first()).toBeVisible();
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await waitForWorkspaceResize(page);
  await row(2).click();
  await expect(selected).toHaveCount(1);
  await expect(row(2)).toHaveAttribute('aria-pressed', 'true');
  await row(3).click({ modifiers: ['Shift'] });
  await expect(selected).toHaveCount(2);
  await expect(row(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(row(3)).toHaveAttribute('aria-pressed', 'true');
  await row(2).click({ button: 'right' });
  await expect(
    menu.getByRole('menuitem', { name: 'Merge as dialog', exact: true }),
  ).toBeEnabled();
  await expect(row(2)).toHaveAttribute('aria-pressed', 'true');
  await expect(row(3)).toHaveAttribute('aria-pressed', 'true');
  await expect(
    menu.getByRole('menuitem', { name: 'Shift / Align Cues… (2 cues)' }),
  ).toBeEnabled();
  await page.keyboard.press('Escape');
  await row(1).click({ button: 'right' });
  await expect(row(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(row(2)).toHaveAttribute('aria-pressed', 'false');
  await expect(
    menu.getByRole('menuitem', { name: 'Shift / Align Cues… (1 cue)' }),
  ).toBeEnabled();
  await expect(
    menu.getByRole('menuitem', { name: 'Merge with previous', exact: true }),
  ).toBeDisabled();
  await expect(
    menu.getByRole('menuitem', { name: 'Merge with next', exact: true }),
  ).toBeEnabled();
  await page.keyboard.press('Escape');
  await page.getByLabel('Filter cues by text or number').fill('Cue 1');
  await expect(row(2)).toHaveCount(0);
  await row(10).click({ modifiers: ['Shift'] });
  await row(10).press('Shift+F10');
  await expect(
    menu.getByRole('menuitem', { name: 'Merge as dialog', exact: true }),
  ).toBeDisabled();
  await expect(
    menu.getByText('Cues 1 and 10 are not adjacent', { exact: true }).first(),
  ).toBeVisible();
  await expect(
    menu.getByRole('menuitem', { name: 'Delete 2 cues', exact: true }),
  ).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(row(10)).toBeFocused();
});

test('an invalid cue time prevents an outside context target from replacing the selection', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu');
  const first = page.locator('[data-cue-id="1"]');
  const outside = page.locator('[data-cue-id="2"]');
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  const start = page.getByLabel('Cue start', { exact: true });
  await start.fill('invalid');
  await outside.click({ button: 'right' });
  await expect(page.locator('footer')).toContainText('Use HH:MM:SS,mmm');
  await expect(
    page.getByRole('menu', { name: 'Subtitle actions' }),
  ).toHaveCount(0);
  await expect(first).toHaveAttribute('aria-pressed', 'true');
  await expect(outside).toHaveAttribute('aria-pressed', 'false');
  await expect(start).toHaveValue('invalid');
  await expect(start).toBeFocused();
});

for (const route of ['native', 'context']) {
  test(
    route + ' dialogue sends the same revision and IDs in document order',
    async ({ page }) => {
      await page.goto('/tests/frontend/cue-editor/?groupMenu');
      const host = page.locator('#test');
      await expect(host).toHaveAttribute('data-dialogue-enabled', 'false');
      const first = page.locator('[data-cue-id="1"]');
      await page.locator('[data-cue-id="2"]').click();
      await first.click({ modifiers: ['Shift'] });
      await expect(host).toHaveAttribute('data-dialogue-enabled', 'true');
      if (route === 'native') {
        await host.dispatchEvent('fixture-native-dialogue');
      } else {
        await first.press('ContextMenu');
        await page
          .getByRole('menuitem', { name: 'Merge as dialog', exact: true })
          .click();
      }
      await expect(host).toHaveAttribute(
        'data-group-request',
        JSON.stringify({
          action: { kind: 'mergeRun', ids: [1, 2], dialogue: true },
          revision: 0,
        }),
      );
      await expect(
        page.getByLabel('Subtitle text', { exact: true }),
      ).toHaveValue('- One issue\n- Three issues');
      await expect(host).toHaveAttribute('data-dialogue-enabled', 'false');
    },
  );
}

test('right-clicking a selected run commits the draft before the group command', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu');
  const first = page.locator('[data-cue-id="1"]');
  await first.click();
  await page.locator('[data-cue-id="2"]').click({ modifiers: ['Shift'] });
  await page
    .getByLabel('Subtitle text', { exact: true })
    .fill('Pending second line');
  await first.click({ button: 'right' });
  await expect(page.locator('[data-cue-id="2"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await page
    .getByRole('menuitem', { name: 'Merge as dialog', exact: true })
    .click();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-group-request',
    JSON.stringify({
      action: { kind: 'mergeRun', ids: [1, 2], dialogue: true },
      revision: 1,
    }),
  );
});

test('an empty speaker disables dialogue with its reason and still permits plain merge', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu');
  const first = page.locator('[data-cue-id="1"]');
  await first.click();
  await page.getByLabel('Subtitle text', { exact: true }).fill('');
  await page.locator('[data-cue-id="2"]').click({ modifiers: ['Shift'] });
  await first.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Subtitle actions' });
  await expect(
    menu.getByRole('menuitem', { name: 'Merge as dialog', exact: true }),
  ).toBeDisabled();
  await expect(
    menu.getByText('Merge as dialog needs text in both cues'),
  ).toBeVisible();
  await expect(
    menu.getByRole('menuitem', { name: 'Merge', exact: true }),
  ).toBeEnabled();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-dialogue-enabled',
    'false',
  );
});

test('the menu shows a format refusal returned by Rust', async ({ page }) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&groupReply=webvtt');
  const first = page.locator('[data-cue-id="1"]');
  await first.click();
  await page.locator('[data-cue-id="2"]').click({ modifiers: ['Shift'] });
  await first.click({ button: 'right' });
  const menu = page.getByRole('menu', { name: 'Subtitle actions' });
  await expect(
    menu.getByRole('menuitem', { name: 'Merge', exact: true }),
  ).toBeDisabled();
  await expect(
    menu
      .getByText('Edit manually to preserve WebVTT timestamps and markup.')
      .first(),
  ).toBeVisible();
  await expect(
    menu.getByRole('menuitem', { name: 'Delete 2 cues' }),
  ).toBeEnabled();
});

test('a failed group read leaves the menu closed and shows the error', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&groupReply=failure');
  const first = page.locator('[data-cue-id="1"]');
  await first.click();
  await page.locator('[data-cue-id="2"]').click({ modifiers: ['Shift'] });
  await first.click({ button: 'right' });
  await expect(page.locator('footer')).toContainText(
    'VSF cannot check these cues. Select them again.',
  );
  await expect(
    page.getByRole('menu', { name: 'Subtitle actions' }),
  ).toHaveCount(0);
});

for (const route of ['native', 'context']) {
  test(
    route + ' single cue offers Split in half without a playhead',
    async ({ page }) => {
      await page.goto('/tests/frontend/cue-editor/?groupMenu&midpoint');
      const host = page.locator('#test');
      const row = page.locator('[data-cue-id="1"]');
      await row.click();
      await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
      if (route === 'context') {
        await row.click({ button: 'right' });
        await page
          .getByRole('menuitem', { name: 'Split in half', exact: true })
          .click();
      } else {
        await host.dispatchEvent('fixture-native-midpoint');
      }
      await expect(host).toHaveAttribute(
        'data-split-request',
        JSON.stringify({
          action: { kind: 'split', cueId: 1, atMs: 2501 },
          revision: 0,
        }),
      );
      await expect(page.locator('[data-cue-id="4"]')).toContainText(
        'One issue',
      );
    },
  );
}

test('the single-cue menu explains a midpoint refusal and a group has no midpoint action', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&midpoint');
  const row = page.locator('[data-cue-id="2"]');
  await row.click({ button: 'right' });
  const item = page.getByRole('menuitem', {
    name: 'Split in half',
    exact: true,
  });
  await expect(item).toBeDisabled();
  await expect(item).toHaveAccessibleDescription(
    /each half needs at least 1 ms/,
  );
  await expect(page.locator('#test')).toHaveAttribute(
    'data-midpoint-enabled',
    'false',
  );
  await page.keyboard.press('Escape');
  await expect(page.locator('#test')).toHaveAttribute(
    'data-midpoint-reason',
    /each half needs at least 1 ms/,
  );
  await page.locator('[data-cue-id="1"]').click({ modifiers: ['Shift'] });
  await row.click({ button: 'right' });
  await expect(
    page.getByRole('menuitem', { name: 'Merge as dialog', exact: true }),
  ).toBeVisible();
  await expect(item).toHaveCount(0);
});

test('splitting selects only the created half for Split, Copy and Delete', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&midpoint&clipboard');
  const host = page.locator('#test');
  await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
  await host.dispatchEvent('fixture-native-midpoint');
  const created = page.locator('[data-cue-id="4"]');
  await expect(created).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-cue-id][aria-pressed="true"]')).toHaveCount(
    1,
  );
  await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
  await created.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Copy Cues', exact: true }).click();
  await expect(host).toHaveAttribute('data-transfer', /"ids":\[4\]/);
  await created.click({ button: 'right' });
  await page.getByRole('menuitem', { name: 'Delete cue', exact: true }).click();
  await expect(created).toHaveCount(0);
  await expect(page.locator('[data-cue-id="1"]')).toBeVisible();
});
