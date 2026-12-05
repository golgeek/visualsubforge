import { expect, test } from '@playwright/test';

// Browser IPC modeling only. Rust tests cover frame lookup, effective cuts,
// accepted history, the saved files and failed writes.
for (const [location, fraction] of [
  ['cue', 0.115],
  ['gap', 0.725],
] as const)
  test(`waveform marker keeps the captured ${location} invocation during playback`, async ({
    page,
  }) => {
    await page.goto('/tests/frontend/cue-editor/?groupMenu&markers&playing');
    const host = page.locator('#test');
    await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    const wave = page.getByLabel(/^Audio waveform:/);
    const box = (await wave.boundingBox())!;
    const click = {
      button: 'right' as const,
      position: { x: Math.round(box.width * fraction), y: 35 },
    };
    await wave.click(click);
    const add = page.getByRole('menuitem', { name: /^Add scene change at/ });
    await expect(add).toBeEnabled();
    await expect(
      page.getByRole('menuitem', { name: 'Edit cue text' }),
    ).toHaveCount(location === 'cue' ? 1 : 0);
    const anchor = Number(await host.getAttribute('data-marker-anchor'));
    await host.evaluate((element) => {
      element.dataset.settled = '17';
    });
    await expect(host).toHaveAttribute('data-observed', '17');
    await add.click();
    await expect(host).toHaveAttribute('data-manual-at', String(anchor * 1000));
    await expect(page.getByText('Unsaved scene changes')).toBeVisible();
    await expect(page.getByLabel('Scene detection')).toContainText(
      'Manual scene changes · 1 scene change',
    );
    await wave.click(click);
    await page
      .getByRole('menuitem', { name: /^Remove manual scene change at/ })
      .click();
    await expect(host).toHaveAttribute('data-manual-at', 'null');
  });

test('media-only marker history and failed quit save retain changes', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&markers&mediaOnly');
  const host = page.locator('#test');
  const wave = page.getByLabel(/^Audio waveform:/);
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await wave.focus();
  await wave.dispatchEvent('contextmenu', { clientX: 0, clientY: 0 });
  await page
    .getByRole('menuitem', { name: /Add scene change at .*frame unmeasured/ })
    .click();
  const dirty = page.getByText('Unsaved scene changes');
  await expect(dirty).toBeVisible();
  const native = (action: string) =>
    host.evaluate((element, detail) => {
      element.dispatchEvent(
        new CustomEvent('fixture-native-clipboard', { detail }),
      );
    }, action);
  await native('undo');
  await expect(dirty).toHaveCount(0);
  await native('redo');
  await expect(dirty).toBeVisible();
  await native('quit');
  const prompt = page.getByRole('dialog', { name: 'Unsaved project changes' });
  await expect(
    prompt.getByText(/added and removed scene changes/),
  ).toBeVisible();
  await prompt.getByRole('button', { name: 'Save project' }).click();
  await expect(page.getByText(/Modeled project save failure/)).toBeVisible();
  await expect(dirty).toBeVisible();
  await expect(host).not.toHaveAttribute('data-quit-discard', /.+/);
  await native('quit');
  await prompt.getByRole('button', { name: 'Discard changes' }).click();
  await expect(host).toHaveAttribute('data-quit-discard', 'true');
});

test('detaching subtitles keeps manual markers in the media-only project guard', async ({
  page,
}) => {
  await page.goto('/tests/frontend/projects/?referenceTrial=detachMarkers');
  const reference = page.getByRole('dialog', { name: 'Project subtitles' });
  await reference.getByRole('button', { name: 'Open without project' }).click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-working-subtitle',
    '/other.srt',
  );
  await expect(page.getByText('Unsaved scene changes')).toBeVisible();
});

test('close media uses the marker revision explicitly discarded at the prompt', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&markers&mediaOnly');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const wave = page.getByLabel(/^Audio waveform:/);
  await wave.focus();
  await wave.dispatchEvent('contextmenu', { clientX: 0, clientY: 0 });
  await page.getByRole('menuitem', { name: /^Add scene change at/ }).click();
  const host = page.locator('#test');
  const close = () =>
    host.evaluate((element) => {
      element.dispatchEvent(
        new CustomEvent('fixture-native-clipboard', { detail: 'closeMedia' }),
      );
    });
  const dirty = page.getByText('Unsaved scene changes');
  await expect(dirty).toBeVisible();
  await close();
  const dialog = page.getByRole('dialog', { name: 'Unsaved project changes' });
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(host).not.toHaveAttribute('data-close-discard', /.+/);
  await expect(dirty).toBeVisible();
  await close();
  await dialog.getByRole('button', { name: 'Discard changes' }).click();
  await expect(host).toHaveAttribute('data-close-discard', '1');
  await expect(dirty).toHaveCount(0);
});
