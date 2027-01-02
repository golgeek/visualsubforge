import { expect, test } from '@playwright/test';
for (const width of [400, 1100])
  test(`STL ${width}: profile, cue placement, proof, invalidation`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 640 });
    await page.goto('/tests/frontend/conversion/?language=en&studio');
    await page
      .getByLabel('Conversion format', { exact: true })
      .selectOption('stl25');
    const box = page.locator('dialog');
    await expect(
      box.getByText('Programme & delivery', { exact: true }),
    ).toBeVisible();
    await box.getByText('Programme & delivery', { exact: true }).click();
    await box.getByLabel('Original title').fill('Studio');
    await box.getByLabel('Preset name').fill('Test');
    await box.getByRole('button', { name: 'Save preset', exact: true }).click();
    await box.getByLabel('Original title').fill('Not retained');
    await box.getByLabel('Saved presets').selectOption('Test');
    await expect(box.getByLabel('Original title')).toHaveValue('Studio');
    await box.getByText('Position by cue', { exact: true }).click();
    await box.getByLabel('Alignment').selectOption('0');
    await box.getByLabel('Row (VP)').fill('3');
    await box.getByLabel('Indent 1').fill('7');
    await box.getByText('Review conversion', { exact: true }).click();
    await expect(box.getByText('Passed', { exact: true })).toBeVisible();
    const host = page.locator('#test');
    expect(JSON.parse((await host.getAttribute('data-projection'))!)).toEqual({
      generation: 1,
      revision: 2,
      cueId: 1,
    });
    const data = JSON.parse((await host.getAttribute('data-studio'))!);
    expect(data.settings.placements[0]).toEqual({
      cueId: '1',
      row: 3,
      align: 0,
      offsets: [7],
    });
    await expect(
      box.getByText('Choose new output file…', { exact: true }),
    ).toBeEnabled();
    await box.getByLabel('Show on video').check();
    expect(
      await box.evaluate(
        (el) =>
          el.scrollWidth <= el.clientWidth + 1 &&
          el.querySelector('.content')!.scrollWidth <=
            el.querySelector('.content')!.clientWidth + 1,
      ),
    ).toBe(true);
    await box.getByLabel('Original title').fill('Changed');
    await expect(box.getByText('Choose new output file…')).toHaveCount(0);
    await host.evaluate((el) => el.setAttribute('data-failed', '1'));
    await box.getByText('Review conversion', { exact: true }).click();
    await expect(
      box.getByText('Choose new output file…', { exact: true }),
    ).toBeDisabled();
    await expect(box.getByText('Failed', { exact: true })).toBeVisible();
    await box.getByText('Save report (JSON)', { exact: true }).click();
    await expect(host).toHaveAttribute('data-picker', 'open');
    await host.evaluate((el) => {
      el.setAttribute('data-path', '/fixture/quality.json');
      el.dispatchEvent(new Event('pick'));
    });
    await expect(host).toHaveAttribute('data-saved', '/fixture/quality.json');
  });

test('a report refusal remains visible after STL publication and subsequent polls', async ({
  page,
}) => {
  await page.goto('/tests/frontend/conversion/?language=en&studio');
  const host = page.locator('#test');
  const box = page.locator('dialog');
  await page
    .getByLabel('Conversion format', { exact: true })
    .selectOption('stl25');
  await box.getByText('Review conversion', { exact: true }).click();
  const pick = async (path: string) => {
    await expect(host).toHaveAttribute('data-picker', 'open');
    await host.evaluate((el, p) => {
      el.setAttribute('data-path', p);
      el.dispatchEvent(new Event('pick'));
    }, path);
  };
  await box
    .getByRole('button', { name: 'Choose new output file…', exact: true })
    .click();
  await pick('/fixture/done.stl');
  await expect(host).toHaveAttribute('data-publishing', '/fixture/done.stl');
  await host.evaluate((el) => {
    el.setAttribute('data-reject-report', '1');
    el.dispatchEvent(new Event('finish'));
  });
  const save = box.getByText('Save report (JSON)', { exact: true });
  await save.click();
  await pick('/fixture/taken.json');
  const refusal = box.getByText(/Cannot save report/);
  await expect(refusal).toBeVisible();
  await page.waitForTimeout(900);
  await expect(refusal).toBeVisible();
  await host.evaluate((el) => el.removeAttribute('data-reject-report'));
  await save.click();
  await pick('/fixture/other.json');
  await expect(host).toHaveAttribute('data-saved', '/fixture/other.json');
  await expect(refusal).toHaveCount(0);
});
