import { expect, test, type Page } from '@playwright/test';

async function openFitFixture(page: Page, mode: string) {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&fitEnd=' + mode);
  const host = page.locator('#test');
  await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const waveform = page.getByLabel(/^Audio waveform:/);
  const box = (await waveform.boundingBox())!;
  const position = (seconds: number) => ({
    x: Math.round((seconds / 20) * box.width),
    y: 34,
  });
  return { host, waveform, position };
}

test('cue-end double-click shortens or extends, while point and body actions stay available', async ({
  page,
}) => {
  const { host, waveform, position } = await openFitFixture(page, 'complete');
  const first = page.locator('[data-cue-id="1"]');
  const second = page.locator('[data-cue-id="2"]');
  await waveform.click({ position: position(4) });
  await expect(host).toHaveAttribute('data-seek-count', '1');
  await expect(host).not.toHaveAttribute('data-fit-calls', /.+/);
  await waveform.dblclick({ position: position(1) });
  await expect(host).not.toHaveAttribute('data-fit-calls', /.+/);
  await waveform.dblclick({ position: position(2.5) });
  await expect(page.locator('footer')).toContainText('Range 1.000–4.000 s');
  await waveform.dblclick({ position: position(4) });
  await expect(host).toHaveAttribute('data-fit-calls', '1');
  await expect(first).toContainText('00:00:01,950');
  await expect(page.locator('footer')).toContainText('Range 1.000–1.950 s');
  await expect(second).toContainText('00:00:08,000');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(first).toContainText('00:00:04,000');
  await waveform.dblclick({ position: position(8) });
  await expect(host).toHaveAttribute('data-fit-calls', '2');
  await expect(second).toContainText('00:00:08,400');
  await waveform.dblclick({ position: position(7) });
  await expect(page.getByLabel('Subtitle text', { exact: true })).toBeFocused();
  await expect(host).toHaveAttribute('data-fit-calls', '2');
});

test('incomplete scene evidence previews, cancels, rejects stale consent, and applies one valid fit', async ({
  page,
}) => {
  const { host, waveform, position } = await openFitFixture(
    page,
    'provisional',
  );
  const cue = page.locator('[data-cue-id="1"]');
  const apply = page.getByRole('button', { name: 'Apply cue end' });
  const preview = page.locator('[data-preview-cue="1"]');
  const fit = () => waveform.dblclick({ position: position(4) });
  await fit();
  await expect(apply).toBeVisible();
  await expect(preview).toBeVisible();
  await expect(cue).toContainText('00:00:04,000');
  await apply.press('Escape');
  await expect(preview).toHaveCount(0);
  await expect(host).toHaveAttribute('data-fit-calls', '1');

  await fit();
  await host.evaluate((element) => (element.dataset.sceneChanged = 'true'));
  await apply.click();
  await expect(page.locator('footer')).toContainText('Scene evidence changed');
  await expect(cue).toContainText('00:00:04,000');
  await host.evaluate((element) => delete element.dataset.sceneChanged);

  await waveform.click({ button: 'right', position: position(2.3) });
  await page
    .getByRole('menuitem', { name: 'Fit Cue End to Reading Speed' })
    .click();
  await apply.click();
  await expect(cue).toContainText('00:00:01,950');
  await expect(preview).toHaveCount(0);
  await expect(host).toHaveAttribute('data-fit-calls', '5');
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(cue).toContainText('00:00:04,000');
});

test('Commands fits the selected cue end without a double-click', async ({
  page,
}) => {
  const { host, waveform } = await openFitFixture(page, 'complete');
  const cue = page.locator('[data-cue-id="2"]');
  await cue.click();
  await waveform.press('Control+k');
  const command = page.locator('dialog[open] [data-action="fitCueEnd"]');
  await expect(command).toBeEnabled();
  await command.click();
  await expect(host).toHaveAttribute('data-fit-calls', '1');
  await expect(cue).toContainText('00:00:08,400');
});

for (const evidence of ['scene', 'profile'] as const) {
  test(`a provisional fit retires when newer ${evidence} evidence is observed`, async ({
    page,
  }) => {
    const { host, waveform, position } = await openFitFixture(
      page,
      'provisional',
    );
    const apply = page.getByRole('button', { name: 'Apply cue end' });
    const preview = page.locator('[data-preview-cue="1"]');
    const first = page.locator('[data-cue-id="1"]');
    const second = page.locator('[data-cue-id="2"]');

    await host.evaluate((element) => (element.dataset.fitSceneRevision = '6'));
    await second.click();
    await expect(host).toHaveAttribute('data-fit-observed', '0/6');
    await waveform.dblclick({ position: position(4) });
    await expect(apply).toBeVisible();
    await expect(preview).toBeVisible();

    await host.evaluate((element, evidence) => {
      if (evidence === 'scene') element.dataset.fitSceneRevision = '8';
      else element.dataset.fitProfileEpoch = '1';
    }, evidence);
    await first.click();
    await expect(host).toHaveAttribute(
      'data-fit-observed',
      evidence === 'scene' ? '0/8' : '1/6',
    );
    await expect(page.locator('footer')).toContainText('Fit the cue end again');
    await expect(apply).toHaveCount(0);
    await expect(preview).toHaveCount(0);
    await expect(host).toHaveAttribute('data-fit-calls', '1');
    await expect(first).toContainText('00:00:04,000');
  });
}
