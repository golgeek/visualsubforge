import { expect, test } from '@playwright/test';
test('STL import: retain settings and opt in to removal of incompatible attributes', async ({
  page,
}) => {
  await page.goto('/tests/frontend/conversion/?language=fr&studio&master');
  const box = page.locator('dialog');
  await expect(box.getByText(/demo.stl/)).toBeVisible();
  await box.getByText('Programme et livraison', { exact: true }).click();
  await expect(box.getByLabel('Titre original', { exact: true })).toHaveValue(
    'Mire',
  );
  await expect(
    box.getByLabel('Titre de l’épisode', { exact: true }),
  ).toHaveValue('Essai');
  const control = box.getByRole('checkbox', {
    name: /Retirer les 2 commandes/,
  });
  await expect(control).not.toBeChecked();
  await control.check();
  await box.getByText('Vérifier la conversion', { exact: true }).click();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-studio',
    /normalizeOpenAttributes/,
  );
  const request = JSON.parse(
    (await page.locator('#test').getAttribute('data-studio'))!,
  );
  expect(request.normalizeOpenAttributes).toBe(true);
  expect(request.settings.placements[0]).toEqual({
    cueId: '1',
    row: 3,
    align: 0,
    offsets: [5],
  });
});
test('STL SME: identify both missing inputs before review and focus the correct fields', async ({
  page,
}) => {
  await page.goto('/tests/frontend/conversion/?language=fr&studio');
  const box = page.locator('dialog');
  await box.locator('select').first().selectOption('stl25');
  await box.getByText('Profil de contrôle', { exact: true }).first().click();
  await box
    .locator('select')
    .filter({ has: page.locator('option[value="delivery"]') })
    .selectOption('delivery');
  const fix = box.getByRole('button', { name: 'Renseigner le titre original' });
  await fix.click();
  const title = box.getByLabel('Titre original', { exact: true });
  await expect(title).toBeFocused();
  await title.fill('Mire');
  await expect(fix).toHaveCount(0);
  const last = box.getByRole('button', {
    name: 'Indiquer la dernière image utile',
  });
  await last.click();
  const input = box.getByLabel('Dernière image utile', { exact: true });
  await expect(input).toBeFocused();
  await input.fill('00:00:05:24');
  await expect(last).toHaveCount(0);
});
test('STL: require RN and CO independently without inventing metadata', async ({
  page,
}) => {
  await page.goto('/tests/frontend/conversion/?language=fr&studio');
  const box = page.locator('dialog');
  await box.locator('select').first().selectOption('stl25');
  await box.getByText('Profil de contrôle', { exact: true }).first().click();
  const rn = box.getByLabel('Exiger le numéro de révision (RN)');
  const co = box.getByLabel('Exiger le pays (CO)');
  await expect(rn).not.toBeChecked();
  await expect(co).not.toBeChecked();
  await rn.check();
  const revision = box.getByRole('button', { name: 'Renseigner la révision' });
  const country = box.getByRole('button', { name: 'Renseigner le pays' });
  await expect(revision).toBeVisible();
  await expect(country).toHaveCount(0);
  await co.check();
  await country.click();
  const code = box.locator('input[name=country]');
  await expect(code).toBeFocused();
  await code.fill('fra');
  await expect(country).toHaveCount(0);
  await revision.click();
  const number = box.locator('input[name=revisionNumber]');
  await expect(number).toBeFocused();
  await number.fill('00');
  await expect(revision).toHaveCount(0);
  await box.getByText('Vérifier la conversion', { exact: true }).click();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-studio',
    /require_revision_number/,
  );
  const request = JSON.parse(
    (await page.locator('#test').getAttribute('data-studio'))!,
  );
  expect(JSON.parse(request.profile)).toMatchObject({
    require_revision_number: true,
    require_country: true,
  });
  expect(request.settings).toMatchObject({
    revisionNumber: '00',
    country: 'FRA',
  });
});
test('STL: edit a projected SRT placement, then restore it without saving an override', async ({
  page,
}) => {
  await page.goto('/tests/frontend/conversion/?language=en&studio&position');
  const box = page.locator('dialog');
  await box.locator('select').first().selectOption('stl25');
  await box.getByText('Position by cue', { exact: true }).click();
  const row = box.getByLabel('Row (VP)');
  await expect(row).toHaveValue('5');
  await expect(box.getByLabel('Indent 2')).toHaveValue('1');
  await box.getByText('Bottom centre', { exact: true }).click();
  await expect(row).toHaveValue('20');
  await expect(box.getByLabel('Alignment')).toHaveValue('2');
  await box.getByText('Restore SRT placement', { exact: true }).click();
  await expect(row).toHaveValue('5');
  await expect(box.getByLabel('Indent 2')).toHaveValue('1');
  await box.getByText('Review conversion', { exact: true }).click();
  await expect(box.getByText('Passed', { exact: true })).toBeVisible();
  const data = JSON.parse(
    (await page.locator('#test').getAttribute('data-studio'))!,
  );
  expect(data.settings.placements).toEqual([]);
});
test('STL: a new SRT position supersedes the earlier staircase, then allows a manual edit', async ({
  page,
}) => {
  await page.goto('/tests/frontend/conversion/?language=en&studio&reposition');
  const box = page.locator('dialog');
  await box.locator('select').first().selectOption('stl25');
  await box.getByText('Position by cue', { exact: true }).click();
  await expect(box.getByLabel('Row (VP)')).toHaveValue('4', { timeout: 3000 });
  await expect(box.getByLabel('Indent 2')).toHaveValue('2');
  await box.getByLabel('Row (VP)').fill('8');
  await box.getByText('Review conversion', { exact: true }).click();
  await expect(box.getByText('Passed', { exact: true })).toBeVisible();
  const data = JSON.parse(
    (await page.locator('#test').getAttribute('data-studio'))!,
  );
  expect(data.settings.placements).toEqual([
    { cueId: '1', row: 8, align: 0, offsets: [0, 2] },
  ]);
});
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
