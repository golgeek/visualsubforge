import { expect, test, type Locator, type Page } from '@playwright/test';

async function attach(page: Page, query = '') {
  await page.goto(
    '/tests/frontend/projects/?referenceTrial=translation' + query,
  );
  const panel = page.getByRole('region', { name: 'Translation reference' });
  await panel.getByRole('button', { name: 'Attach reference…' }).click();
  await expect(panel.getByText('2 matching cues')).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  return panel;
}

async function positions(panel: Locator) {
  return panel
    .locator(
      'header, select, .reference-rows, .reference-rows button:first-child',
    )
    .evaluateAll((items) =>
      items.map((item) => {
        const { x, y } = item.getBoundingClientRect();
        return { x, y };
      }),
    );
}

for (const [width, height] of [
  [1024, 768],
  [1280, 720],
  [1440, 900],
] as const) {
  test(`translation shows the first source line without scrolling at ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    const panel = await attach(page);
    await expect(
      page.getByRole('region', { name: 'Waveform' }),
    ).toBeInViewport();
    await expect(
      page.getByRole('region', { name: 'Video preview' }),
    ).toBeInViewport();
    await expect(panel.getByText('Offset -1500 ms')).toBeInViewport({
      ratio: 1,
    });
    await expect(panel.getByText('Été 世界', { exact: true })).toBeInViewport({
      ratio: 1,
    });
    await expect(
      panel.getByRole('button', { name: 'Replace reference…' }),
    ).toBeHidden();
    const before = await positions(panel);
    await page.getByRole('textbox', { name: 'Cue start' }).fill('00:00:01,111');
    await expect(panel.getByText(/Uses accepted timing/)).toBeInViewport({
      ratio: 1,
    });
    await expect(panel.getByText('Été 世界', { exact: true })).toBeInViewport({
      ratio: 1,
    });
    expect(await positions(panel)).toEqual(before);
  });
}

test('translation keeps results in place through slow reads and workspace commands', async ({
  page,
}) => {
  const panel = await attach(page, '&delaySelection');
  const before = await positions(panel);
  expect(before).toHaveLength(4);
  const second = panel.getByRole('button', { name: /#2 ·/ });
  await second.press('Enter');
  await expect(panel.getByText('Reading reference…')).toBeInViewport();
  await expect(
    panel.getByRole('button', { name: 'Cancel reference operation' }),
  ).toBeInViewport();
  expect(await positions(panel)).toEqual(before);
  await page.evaluate(() =>
    window.dispatchEvent(new Event('vsf-test-release-selection')),
  );
  await expect(panel.getByText('Reference cue #2')).toBeVisible();
  await expect(panel.getByText('2 matching cues')).toBeVisible();
  expect(await positions(panel)).toEqual(before);

  await page.getByRole('button', { name: 'View', exact: true }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(
    page.locator('[aria-label="Selected reference cue"]'),
  ).toBeAttached();
  await page.keyboard.press('Escape');
  await expect(panel).toBeVisible();
  expect(await positions(panel)).toEqual(before);
});

test('translation toggles literal markup, handles gaps and validates offsets', async ({
  page,
}) => {
  const panel = await attach(page);
  const raw = panel.getByRole('checkbox', { name: 'Raw text' });
  await raw.press('Space');
  await expect(panel.getByText(/<i>Été 世界<\/i><img/)).toBeInViewport();
  await expect(panel.locator('img')).toHaveCount(0);
  await raw.press('Space');
  await page.getByRole('button', { name: /No overlap/ }).click();
  await expect(panel.getByText('No matching reference cues.')).toBeInViewport();
  const options = panel.getByRole('button', { name: 'Options' });
  await options.press('Enter');
  const offset = panel.getByRole('textbox', {
    name: 'Reference offset in milliseconds',
  });
  await offset.press('Enter');
  await expect(options).toHaveAttribute('aria-expanded', 'false');
  await options.press('Enter');
  await offset.fill('1.5');
  await offset.press('Enter');
  await expect(panel.getByRole('alert')).toContainText('whole number');
  await offset.fill('+25');
  await offset.press('Enter');
  await expect(panel.getByText('Offset +25 ms')).toBeVisible();
  await expect(options).toHaveAttribute('aria-expanded', 'false');
});

test('translation restores browsing across Issues and resets on replacement', async ({
  page,
}) => {
  const panel = await attach(page);
  const view = panel.getByRole('combobox', { name: 'Reference view' });
  const raw = panel.getByRole('checkbox', { name: 'Raw text' });
  await raw.check();
  await view.selectOption({ label: 'Browse all' });
  await panel.getByRole('button', { name: 'Next reference page' }).click();
  const row = panel.getByRole('button', { name: /#110 ·/ });
  await row.scrollIntoViewIfNeeded();
  await row.press('Enter');
  await expect(row).toBeFocused();
  await expect(panel.getByText('Reference cue #110')).toBeVisible();
  const rows = panel.locator('[aria-label="Reference cues"]');
  const scroll = await rows.evaluate((element) => element.scrollTop);
  expect(scroll).toBeGreaterThan(0);
  await page
    .locator('header.toolbar')
    .getByRole('button', { name: /issues$/ })
    .click();
  await expect(panel).toBeHidden();
  await page.getByRole('button', { name: 'View', exact: true }).click();
  await page.getByRole('button', { name: /Translation Reference/ }).click();
  await expect(row).toHaveAttribute('aria-pressed', 'true');
  await expect(raw).toBeChecked();
  await expect
    .poll(() => rows.evaluate((element) => element.scrollTop))
    .toBe(scroll);
  await expect(panel.getByText('Reference cue #110')).toBeVisible();
  await panel.getByRole('button', { name: 'Options' }).click();
  await panel.getByRole('button', { name: 'Replace reference…' }).click();
  await expect(panel.getByText('replacement.srt')).toBeVisible();
  await expect(raw).not.toBeChecked();
  await expect(panel.getByText('2 matching cues')).toBeInViewport();
  await expect(panel.getByText('Reference cue #110')).toHaveCount(0);
});

test('translation hides old details during selection, failure, cancellation and retry', async ({
  page,
}) => {
  const panel = await attach(page, '&delaySelection');
  const detail = panel.getByRole('region', { name: 'Selected reference cue' });
  await panel.getByRole('button', { name: /#1 ·/ }).press('Enter');
  await expect(detail).toContainText('Reference cue #1');
  const second = panel.getByRole('button', { name: /#2 ·/ });
  await second.press('Enter');
  await expect(panel.getByText('Reading reference…')).toBeVisible();
  await expect(second).toBeFocused();
  await expect(detail).toHaveCount(0);
  await panel
    .getByRole('button', { name: 'Cancel reference operation' })
    .click();
  await panel.getByRole('button', { name: 'Refresh reference view' }).click();
  await expect(panel.getByText('Reading reference…')).toBeVisible();
  await page.evaluate(() =>
    window.dispatchEvent(new Event('vsf-test-fail-selection')),
  );
  await expect(panel.getByRole('alert').locator('span')).toHaveAttribute(
    'title',
    'Cannot read reference cue',
  );
  await expect(detail).toHaveCount(0);
  await panel.getByRole('button', { name: 'Retry reading' }).click();
  await expect(detail).toContainText('Reference cue #2');
});

for (const browse of [false, true]) {
  test(`translation keeps ${browse ? 'Browse all' : 'Matching cues'} mounted during a text commit`, async ({
    page,
  }) => {
    const panel = await attach(page, '&delayRevision');
    if (browse) {
      await panel
        .getByRole('combobox', { name: 'Reference view' })
        .selectOption({ label: 'Browse all' });
      await panel.getByRole('button', { name: 'Next reference page' }).click();
    }
    const row = panel.getByRole('button', { name: browse ? /#101 ·/ : /#1 ·/ });
    await expect(row).toBeInViewport();
    const before = await positions(panel);
    const text = page.getByRole('textbox', { name: 'Subtitle text' });
    await text.fill('Fresh target text');
    await text.press('Tab');
    await expect(panel.getByText('Reading reference…')).toBeInViewport();
    await expect(row).toBeInViewport();
    expect(await positions(panel)).toEqual(before);
    if (!browse) {
      // New accepted timing invalidates the overlap immediately.
      const start = page.getByRole('textbox', { name: 'Cue start' });
      await start.fill('00:00:01,200');
      await start.press('Tab');
      await expect(row).toHaveCount(0);
    }
    await page.evaluate(() =>
      window.dispatchEvent(new Event('vsf-test-release-selection')),
    );
    await expect(panel.getByText('Reading reference…')).toHaveCount(0);
    await expect(row).toBeInViewport();
    expect(await positions(panel)).toEqual(before);
  });
}

test('translation keeps the offset field still as a slow read resolves', async ({
  page,
}) => {
  const panel = await attach(page, '&delaySelection');
  await panel.getByRole('button', { name: /#2 ·/ }).press('Enter');
  await expect(panel.getByText('Reading reference…')).toBeVisible();
  await panel.getByRole('button', { name: 'Options' }).click();
  const input = panel.getByRole('textbox', {
    name: 'Reference offset in milliseconds',
  });
  await expect(input).toBeInViewport();
  const before = await input.boundingBox();
  await page.evaluate(() =>
    window.dispatchEvent(new Event('vsf-test-release-selection')),
  );
  await expect(panel.getByText('Reading reference…')).toHaveCount(0);
  expect(await input.boundingBox()).toEqual(before);
});

test('Check Hungarian accents before attaching, then change or cancel without touching the draft', async ({
  page,
}) => {
  await page.goto(
    '/tests/frontend/projects/?referenceTrial=translation&legacyReference',
  );
  const panel = page.getByRole('region', { name: 'Translation reference' });
  const button = (name: string) =>
    panel.getByRole('button', { name, exact: true });
  const picker = panel.getByRole('combobox', {
    name: 'Check reference encoding',
  });
  await button('Attach reference…').click();
  await expect(picker).toBeFocused();
  await expect(panel.getByText('Õrült')).toBeVisible();
  await expect(panel.getByText('Loading reference…')).toHaveCount(0);
  await expect(button('Cancel reference operation')).toHaveCount(0);
  await picker.selectOption('windows-1250');
  await expect(panel.getByText('Őrült')).toBeVisible();
  await button('Use this encoding').click();
  await expect(panel.getByText('2 matching cues')).toBeVisible();
  const draft = page.getByRole('textbox', { name: 'Cue start' });
  await draft.fill('00:00:01,111');
  await button('Options').click();
  await expect(
    panel.getByText('Reference encoding · WINDOWS-1250'),
  ).toBeVisible();
  await button('Check reference encoding…').click();
  await expect(picker).toHaveValue('windows-1250');
  await picker.selectOption('windows-1252');
  await button('Cancel').click();
  await expect(
    panel.getByText('Reference encoding · WINDOWS-1250'),
  ).toBeVisible();
  await button('Check reference encoding…').click();
  await picker.selectOption('windows-1252');
  await button('Use this encoding').click();
  await expect(panel.getByText('2 matching cues')).toBeVisible();
  await expect(draft).toHaveValue('00:00:01,111');
  await button('Options').click();
  await expect(
    panel.getByText('Reference encoding · WINDOWS-1252'),
  ).toBeVisible();
});
