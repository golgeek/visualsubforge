import { expect, test } from '@playwright/test';

for (const playing of [false, true]) {
  test(`secondary press seeks and opens the cued menu while ${playing ? 'playing' : 'paused'}`, async ({
    page,
  }) => {
    await page.goto(
      '/tests/frontend/cue-editor/?groupMenu' + (playing ? '&playing' : ''),
    );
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
    expect(
      Number(await page.locator('#test').getAttribute('data-last-seek')),
    ).toBeCloseTo(2.3, 1);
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
  test(`keyboard waveform menu targets the playhead without seeking (stale press: ${stalePress})`, async ({
    page,
  }) => {
    await page.goto('/tests/frontend/cue-editor/?groupMenu');
    const host = page.locator('#test');
    await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    const canvas = page.getByLabel(/^Audio waveform:/);
    const box = (await canvas.boundingBox())!;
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
      await expect(host).toHaveAttribute('data-seek-count', '1');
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
      stalePress ? '1' : null,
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
