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
  await canvas.evaluate(
    (element, point) =>
      element.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          button: 2,
          clientX: point.x,
          clientY: point.y,
        }),
      ),
    { x: box.x + box.width * 0.75, y: box.y + 35 },
  );
  await page.mouse.up();
  await expect(
    page.getByRole('menuitem', { name: 'Create cue from selection' }),
  ).toBeVisible();
});
