import { expect, test } from '@playwright/test';

test('Line color: imported STL is directly editable, without a SRT prompt', async ({
  page,
}) => {
  await page.goto('/tests/frontend/text-editing/?lineColor=stl');
  await page.getByRole('button', { name: 'Line color' }).click();
  await expect(
    page.getByRole('checkbox', { name: /Use extended SRT/ }),
  ).toHaveCount(0, { timeout: 3500 });
  await page.getByRole('button', { name: 'Yellow' }).click();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-format',
    /"extended":true/,
  );
});
test('Line color: detect positioning, color and formatting, not comments or plain text', async ({
  page,
}) => {
  for (const [text, checked] of [
    ['{\\pos(79,93)}Paris', true],
    ['{\\1c&H00FFFF&}Paris{\\1c}', true],
    ['<i>Paris</i>', true],
    ['{comment} Paris', false],
    ['Paris', false],
  ] as const) {
    await page.goto(
      '/tests/frontend/text-editing/?lineColor=srt&cue=' +
        encodeURIComponent(text),
    );
    await expect(page.getByLabel('Subtitle text', { exact: true })).toHaveValue(
      text,
    );
    await page.getByRole('button', { name: 'Line color' }).click();
    const box = page.getByRole('checkbox', { name: /Use extended SRT/ });
    await expect(box).toBeChecked({ checked, timeout: 3500 });
    await expect(page.getByRole('button', { name: 'Yellow' })).toBeEnabled({
      enabled: checked,
    });
  }
});
for (const format of ['srt', 'ass']) {
  test(`${format}: color one line at the caret and undo the explicit edit`, async ({
    page,
  }) => {
    await page.goto(`/tests/frontend/text-editing/?lineColor=${format}`);
    const editor = page.getByLabel('Subtitle text', { exact: true });
    const prefix = format === 'srt' ? '😀\n' : '😀\\N';
    await expect(editor).toHaveValue(`${prefix}World`);
    const caret = prefix.length + 1;
    await editor.focus();
    await editor.evaluate(
      (e: HTMLTextAreaElement, offset) => e.setSelectionRange(offset, offset),
      caret,
    );
    await page.getByRole('button', { name: 'Line color' }).click();
    const yellow = page.getByRole('button', { name: 'Yellow' });
    const optIn = page.getByRole('checkbox', { name: /Use extended SRT/ });
    if (format === 'srt') {
      await expect(yellow).toBeDisabled();
      await optIn.check();
    } else await expect(optIn).toHaveCount(0);
    await yellow.click();
    await expect(editor).toHaveValue(`${prefix}{\\1c&H00FFFF&}World{\\1c}`);
    expect(
      JSON.parse((await page.locator('#test').getAttribute('data-format'))!),
    ).toEqual({
      style: { lineColor: { rgb: [255, 255, 0], extended: format === 'srt' } },
      start: caret,
      end: caret,
    });
    await expect(editor).toBeFocused();
    if (format === 'srt') {
      await page.getByRole('button', { name: 'Line color' }).click();
      await expect(optIn).toBeChecked({ timeout: 3500 });
      await page.keyboard.press('Escape');
    }
    await page
      .getByRole('region', { name: 'Selected subtitle editor' })
      .getByRole('button', { name: 'Undo', exact: true })
      .click();
    await expect(editor).toHaveValue(`${prefix}World`);
  });
}

test('ASS maps UTF-16 offsets after accepting a physical line break', async ({
  page,
}) => {
  await page.goto('/tests/frontend/text-editing/?lineColor=ass');
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await expect(editor).toHaveValue('😀\\NWorld');
  await editor.fill('😀\nWorld');
  await editor.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(4, 6));
  await page.getByRole('button', { name: 'Line color' }).click();
  await page.getByRole('button', { name: 'Yellow' }).click();
  await expect(editor).toHaveValue('😀\\N{\\1c&H00FFFF&}World{\\1c}');
  const args = JSON.parse(
    (await page.locator('#test').getAttribute('data-format'))!,
  );
  expect([args.start, args.end]).toEqual([5, 7]);
  await expect(editor).toBeFocused();
  expect(
    await editor.evaluate((e: HTMLTextAreaElement) =>
      e.value.slice(e.selectionStart, e.selectionEnd),
    ),
  ).toBe('or');
});

test('ASS keeps the first line selected when auto-commit completes with the palette open', async ({
  page,
}) => {
  await page.goto('/tests/frontend/text-editing/?lineColor=ass');
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await expect(editor).toHaveValue('😀\\NWorld');
  await editor.fill('😀\nWorld');
  await editor.evaluate((e: HTMLTextAreaElement) =>
    e.setSelectionRange(0, 2, 'backward'),
  );
  await page.getByRole('button', { name: 'Line color' }).click();
  await expect(editor).toHaveValue('😀\\NWorld');
  await page.getByRole('button', { name: 'Yellow' }).click();
  await expect(editor).toHaveValue('{\\1c&H00FFFF&}😀{\\1c}\\NWorld');
  const args = JSON.parse(
    (await page.locator('#test').getAttribute('data-format'))!,
  );
  expect([args.start, args.end]).toEqual([0, 2]);
  await expect(editor).toBeFocused();
  expect(
    await editor.evaluate((e: HTMLTextAreaElement) => [
      e.value.slice(e.selectionStart, e.selectionEnd),
      e.selectionDirection,
    ]),
  ).toEqual(['😀', 'backward']);
});

test('ASS retains the caret through automatic normalization before opening the palette', async ({
  page,
}) => {
  await page.goto('/tests/frontend/text-editing/?lineColor=ass');
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await expect(editor).toHaveValue('😀\\NWorld');
  await editor.fill('😀\nWorld');
  await editor.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(2, 2));
  await expect(editor).toHaveValue('😀\\NWorld');
  expect(
    await editor.evaluate((e: HTMLTextAreaElement) => [
      e.selectionStart,
      e.selectionEnd,
    ]),
  ).toEqual([2, 2]);
  await page.getByRole('button', { name: 'Line color' }).click();
  await page.getByRole('button', { name: 'Yellow' }).click();
  await expect(editor).toHaveValue('{\\1c&H00FFFF&}😀{\\1c}\\NWorld');
});

test('ASS waits for an in-flight draft before formatting the original selection', async ({
  page,
}) => {
  await page.goto('/tests/frontend/text-editing/?lineColor=ass&find=pending');
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await expect(editor).toHaveValue('😀\\NWorld');
  await editor.fill('😀\nWorld');
  await editor.evaluate((e: HTMLTextAreaElement) => e.setSelectionRange(4, 6));
  const host = page.locator('#test');
  await expect(host).toHaveAttribute('data-edit-pending', 'true');
  await page.getByRole('button', { name: 'Line color' }).click();
  await page.getByRole('button', { name: 'Yellow' }).click();
  await expect(host).not.toHaveAttribute('data-format', /.+/);
  await host.dispatchEvent('release-edit');
  await expect(editor).toHaveValue('😀\\N{\\1c&H00FFFF&}World{\\1c}');
  const args = JSON.parse((await host.getAttribute('data-format'))!);
  expect([args.start, args.end]).toEqual([5, 7]);
  await expect(editor).toBeFocused();
});

test('WebVTT never offers ASS line colors', async ({ page }) => {
  await page.goto('/tests/frontend/text-editing/?lineColor=vtt');
  await expect(page.getByLabel('Subtitle text', { exact: true })).toHaveValue(
    '😀\nWorld',
  );
  await expect(page.getByRole('button', { name: 'Line color' })).toHaveCount(0);
});
