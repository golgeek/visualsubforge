import { expect, test } from '@playwright/test';

for (const run of ['idle', 'playing', 'pausedRun']) {
  test(`secondary press captures the cue and previews only when idle (${run})`, async ({
    page,
  }) => {
    await page.goto('/tests/frontend/cue-editor/?groupMenu&' + run);
    await expect(page.locator('#test')).toHaveAttribute(
      'data-midpoint-enabled',
      'true',
    );
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    const canvas = page.getByLabel(/^Audio waveform:/);
    const box = (await canvas.boundingBox())!;
    await canvas.click({
      button: 'right',
      position: { x: Math.round(box.width * 0.115), y: 34 },
    });
    await expect(
      page.getByRole('menuitem', { name: 'Edit cue text' }),
    ).toBeVisible();
    const preview = await page.locator('#test').getAttribute('data-last-seek');
    if (run === 'idle') expect(Number(preview)).toBeCloseTo(2.3, 1);
    else expect(preview).toBeNull();
  });
}

test('secondary press preserves a selected range and cancels an unfinished drag', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu');
  await expect(page.locator('#test')).toHaveAttribute(
    'data-midpoint-enabled',
    'true',
  );
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const canvas = page.getByLabel(/^Audio waveform:/);
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.65, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + 12, { steps: 4 });
  await page.mouse.up();
  await canvas.click({
    button: 'right',
    position: { x: Math.round(box.width * 0.75), y: 35 },
  });
  await expect(
    page.getByRole('menuitem', { name: 'Create cue from selection' }),
  ).toBeVisible();
  await page.keyboard.press('Escape');
  await page.mouse.move(box.x + box.width * 0.2, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + 12);
  const point = { clientX: box.x + box.width * 0.75, clientY: box.y + 35 };
  await canvas.dispatchEvent('pointerdown', {
    ...point,
    pointerId: 1,
    isPrimary: true,
    button: 2,
  });
  await canvas.dispatchEvent('contextmenu', { ...point, button: 2 });
  await page.mouse.up();
  await expect(
    page.getByRole('menuitem', { name: 'Create cue from selection' }),
  ).toBeVisible();
});

for (const stalePress of [false, true]) {
  test(`keyboard waveform menu targets the edit cursor without seeking (stale press: ${stalePress})`, async ({
    page,
  }) => {
    await page.goto('/tests/frontend/cue-editor/?groupMenu');
    const host = page.locator('#test');
    await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    const canvas = page.getByLabel(/^Audio waveform:/);
    const box = (await canvas.boundingBox())!;
    await canvas.click({
      position: { x: Math.round(box.width * 0.115), y: 34 },
    });
    await expect(host).toHaveAttribute('data-seek-count', '1');
    await canvas.focus();
    if (stalePress) {
      // A press in the ruler seeks into a cue but has no cue as its pointer target.
      await canvas.dispatchEvent('pointerdown', {
        pointerId: 1,
        isPrimary: true,
        button: 2,
        clientX: box.x + box.width * 0.115,
        clientY: box.y + 5,
      });
      await expect(host).toHaveAttribute('data-seek-count', '2');
    }
    await canvas.dispatchEvent('keydown', { key: 'F10', shiftKey: true });
    await canvas.dispatchEvent('contextmenu', { clientX: 0, clientY: 0 });
    await expect(
      page.getByRole('menuitem', { name: 'Edit cue text' }),
    ).toBeVisible();
    const menu = (await page.getByRole('menu').boundingBox())!;
    expect(menu.x).toBeCloseTo(box.x, 0);
    expect(menu.y).toBeCloseTo(box.y, 0);
    expect(await host.getAttribute('data-seek-count')).toBe(
      stalePress ? '2' : '1',
    );
  });
}

test('macOS Control-click seeks once and preserves the range', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }),
  );
  await page.goto('/tests/frontend/cue-editor/?groupMenu');
  const host = page.locator('#test');
  await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const canvas = page.getByLabel(/^Audio waveform:/);
  const box = (await canvas.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.65, box.y + 12);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.8, box.y + 12, { steps: 4 });
  await page.mouse.up();
  const point = {
    clientX: box.x + box.width * 0.75,
    clientY: box.y + 35,
    ctrlKey: true,
    button: 0,
  };
  const before = Number(await host.getAttribute('data-seek-count'));
  await canvas.dispatchEvent('pointerdown', {
    ...point,
    isPrimary: true,
    pointerId: 1,
  });
  await canvas.dispatchEvent('contextmenu', point);
  await canvas.dispatchEvent('pointerup', {
    ...point,
    isPrimary: true,
    pointerId: 1,
  });
  await expect(
    page.getByRole('menuitem', { name: 'Create cue from selection' }),
  ).toBeVisible();
  await expect(host).toHaveAttribute('data-seek-count', String(before + 1));
  expect(Number(await host.getAttribute('data-last-seek'))).toBeCloseTo(15, 1);
  await page.keyboard.press('Escape');
  await canvas.focus();
  await canvas.dispatchEvent('contextmenu', { clientX: 0, clientY: 0 });
  await expect(
    page.getByRole('menuitem', { name: 'Create cue from selection' }),
  ).toBeVisible();
  await expect(host).toHaveAttribute('data-seek-count', String(before + 1));
});

test('panning keeps the keyboard waveform menu on the paused cue', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu');
  const host = page.locator('#test');
  await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const canvas = page.getByLabel(/^Audio waveform:/);
  const minimap = page.getByRole('slider', { name: 'Timeline minimap' });
  async function editAtPlayhead() {
    await canvas.focus();
    await canvas.dispatchEvent('keydown', { key: 'F10', shiftKey: true });
    await canvas.dispatchEvent('contextmenu', { clientX: 0, clientY: 0 });
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    const actions = await menu.getByRole('menuitem').allTextContents();
    await menu
      .getByRole('menuitem', { name: 'Edit cue text' })
      .click({ timeout: 3000 });
    await expect(page.locator('[data-cue-id="1"]')).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByLabel('Subtitle text', { exact: true })).toHaveValue(
      'One issue',
    );
    return actions;
  }
  const bounds = (await canvas.boundingBox())!;
  await canvas.click({
    position: { x: Math.round(bounds.width * 0.115), y: 34 },
  });
  await expect(host).toHaveAttribute('data-seek-count', '1');
  const before = await editAtPlayhead();
  const zoom = page.getByRole('button', { name: 'Zoom in waveform' });
  await zoom.click();
  await zoom.click();
  await minimap.press('End');
  await expect(minimap).toHaveAttribute('aria-valuenow', '15');
  expect(await editAtPlayhead()).toEqual(before);
  expect(await host.getAttribute('data-seek-count')).toBe('1');
});

test('waveform double-click binds a cue without reframing or replacing a disjoint list selection', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&pausedRun');
  const host = page.locator('#test');
  await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
  const row = (id: number) => page.locator(`[data-cue-id="${id}"]`);
  await row(1).click();
  await row(3).click({ modifiers: ['ControlOrMeta'] });
  const canvas = page.getByLabel(/^Audio waveform:/);
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const minimap = page.getByRole('slider', { name: 'Timeline minimap' });
  const max = await minimap.getAttribute('aria-valuemax');
  const box = (await canvas.boundingBox())!;
  await canvas.dblclick({
    position: { x: Math.round(box.width * 0.32), y: 34 },
  });
  await expect(page.locator('footer')).toContainText(
    'Range 5.000–8.000 s · Cue-bound',
  );
  await expect(row(1)).toHaveAttribute('aria-pressed', 'true');
  await expect(row(3)).toHaveAttribute('aria-pressed', 'true');
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue('Three issues');
  await expect(minimap).toHaveAttribute('aria-valuemax', max!);
  expect(await host.getAttribute('data-seek-count')).toBeNull();
  await editor.fill('Pending text');
  await canvas.click({ position: { x: Math.round(box.width * 0.89), y: 34 } });
  await expect(page.locator('footer')).not.toContainText('Range ');
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue('Pending text');
  expect(await host.getAttribute('data-seek-count')).toBeNull();
});
