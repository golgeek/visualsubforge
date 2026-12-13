import { expect, test, type Locator } from '@playwright/test';

function invokeWorkspaceAction(host: Locator, action: string) {
  return host.evaluate((element, detail) => {
    element.dispatchEvent(
      new CustomEvent('fixture-native-clipboard', { detail }),
    );
  }, action);
}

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

test('adding and undoing a scene change inside a free range keeps a disjoint cue selection', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&markers');
  const selected = page.locator('[data-cue-id][aria-pressed=true]');
  await page.locator('[data-cue-id="1"]').click();
  await page
    .locator('[data-cue-id="3"]')
    .click({ modifiers: ['ControlOrMeta'] });
  await expect(selected).toHaveCount(2);
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const wave = page.getByLabel(/^Audio waveform:/);
  const box = (await wave.boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.23, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.43, box.y + 10, { steps: 4 });
  await page.mouse.up();
  const interval = page.locator('footer').getByText(/^Range .*Free$/);
  await expect(interval).toBeVisible();
  const before = await interval.textContent();
  await wave.click({
    button: 'right',
    position: { x: Math.round(box.width * 0.32), y: 35 },
  });
  await expect(
    page.getByRole('menuitem', { name: 'Edit cue text' }),
  ).toBeVisible();
  await expect(
    page.getByRole('menuitem', { name: 'Create cue from selection' }),
  ).toBeVisible();
  await page.getByRole('menuitem', { name: /^Add scene change at/ }).click();
  await expect(page.getByText('Unsaved scene changes')).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(page.getByText('Unsaved scene changes')).toHaveCount(0);
  await expect(interval).toHaveText(before!);
  await expect(page.locator('[data-cue-id="1"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  await expect(page.locator('[data-cue-id="3"]')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
});

for (const [run, source, label, key] of [
  ['pausedRun', 'displayedFrame', '00:00:02.017', 'Shift+F10'],
  ['playing', 'cursor', '00:00:02.000 (frame unmeasured)', 'ContextMenu'],
] as const)
  test(`keyboard marker uses the invocation-time ${source} while ${run}`, async ({
    page,
  }) => {
    await page.goto(
      '/tests/frontend/cue-editor/?groupMenu&markers&markerFrame&' + run,
    );
    const host = page.locator('#test');
    await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
    const wave = page.getByLabel(/^Audio waveform:/);
    await wave.press(key);
    const add = page.getByRole('menuitem', {
      name: 'Add scene change at ' + label,
      exact: true,
    });
    await expect(add).toBeEnabled();
    await expect(host).toHaveAttribute('data-marker-source', source);
    await host.evaluate((element) => {
      element.dataset.settled = '17';
    });
    await expect(host).toHaveAttribute('data-observed', '17');
    await expect(host).toHaveAttribute('data-marker-lookups', '1');
    await add.click();
    await expect(host).toHaveAttribute(
      'data-manual-at',
      run === 'pausedRun' ? '2017235' : '2000000',
    );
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
  const creation = page.getByRole('dialog', { name: 'Create Project' });
  await expect(
    creation.getByRole('button', { name: /subtitles only/ }),
  ).toHaveCount(0);
  await creation.getByLabel('Destination folder').fill('/work');
  await creation.getByRole('button', { name: 'Create Project' }).click();
  await expect(creation.getByRole('alert')).toContainText(
    'Modeled project save failure',
  );
  await creation.getByRole('button', { name: 'Cancel' }).click();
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

for (const action of ['quit', 'closeMedia', 'openMedia'] as const)
  test(`dirty markers survive a playback error before ${action}`, async ({
    page,
  }) => {
    await page.goto('/tests/frontend/cue-editor/?groupMenu&markers&mediaOnly');
    const host = page.locator('#test');
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    await page.getByLabel(/^Audio waveform:/).press('Shift+F10');
    await page.getByRole('menuitem', { name: /^Add scene change at/ }).click();
    await expect(page.getByText('Unsaved scene changes')).toBeVisible();
    await host.dispatchEvent('fixture-playback-error');
    await expect(page.getByLabel(/^Audio waveform:/)).toHaveCount(1);
    await expect
      .poll(() => host.getAttribute('data-error-polled'))
      .toBe('true');
    await expect(page.getByText('Unsaved scene changes')).toBeVisible();
    await invokeWorkspaceAction(host, action);
    const prompt = page.getByRole('dialog', {
      name: 'Unsaved project changes',
    });
    await expect(
      prompt.getByRole('button', { name: 'Save project' }),
    ).toBeDisabled();
    await prompt.getByRole('button', { name: 'Discard changes' }).click();
    await expect(host).toHaveAttribute(
      action === 'quit' ? 'data-quit-discard' : 'data-close-discard',
      action === 'quit' ? 'true' : '1',
    );
  });

test('Quit after playback failure can save subtitles and keep dirty scene changes open', async ({
  page,
}) => {
  await page.goto(
    '/tests/frontend/cue-editor/?groupMenu&markers&dirtySubtitle',
  );
  const host = page.locator('#test');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  await page.getByLabel(/^Audio waveform:/).press('Shift+F10');
  await page.getByRole('menuitem', { name: /^Add scene change at/ }).click();
  await expect(page.getByText('Unsaved scene changes')).toBeVisible();
  await host.dispatchEvent('fixture-playback-error');
  await expect(host).toHaveAttribute('data-error-polled', 'true');
  await invokeWorkspaceAction(host, 'quit');
  const dialog = page.getByRole('dialog', { name: 'Unsaved project changes' });
  await expect(dialog).toContainText(
    'Discard will lose your added and removed scene changes',
  );
  await dialog.getByRole('button', { name: 'Save subtitles' }).click();
  await expect(host).toHaveAttribute(
    'data-saved-subtitle',
    '/temp/captions.srt',
  );
  await expect(page.getByText('Unsaved scene changes')).toBeVisible();
  await expect(host).not.toHaveAttribute('data-quit-discard', /.+/);
  await invokeWorkspaceAction(host, 'quit');
  await expect(dialog).toBeVisible();
  await expect(dialog).not.toContainText('subtitle or cue-draft');
  await dialog.getByRole('button', { name: 'Discard changes' }).click();
  await expect(host).toHaveAttribute('data-quit-discard', 'true');
});

for (const action of ['quit', 'closeMedia'] as const)
  test(`combined dirty prompt describes losses for ${action}`, async ({
    page,
  }) => {
    await page.goto(
      '/tests/frontend/cue-editor/?groupMenu&markers&dirtySubtitle',
    );
    await page.getByRole('button', { name: 'Fit', exact: true }).click();
    await page.getByLabel(/^Audio waveform:/).press('Shift+F10');
    await page.getByRole('menuitem', { name: /^Add scene change at/ }).click();
    await expect(page.getByText('Unsaved scene changes')).toBeVisible();
    await invokeWorkspaceAction(page.locator('#test'), action);
    const dialog = page.getByRole('dialog', {
      name: 'Unsaved project changes',
    });
    await expect(dialog).toContainText('added and removed scene changes');
    if (action === 'quit')
      await expect(dialog).toContainText('subtitle or cue-draft');
    else await expect(dialog).not.toContainText('subtitle or cue-draft');
  });

test('saving other project work after a video replacement requires consent', async ({
  page,
}) => {
  await page.goto(
    '/tests/frontend/projects/?referenceTrial=changedMarkerMedia',
  );
  const prompt = page.getByRole('dialog', { name: 'Video content changed' });
  await expect(prompt).toContainText('remain unsaved');
  await expect(page.locator('body')).not.toHaveAttribute(
    'data-omitted-markers',
    'true',
  );
  await prompt
    .getByRole('button', { name: 'Save without scene changes' })
    .click();
  await expect(page.locator('body')).toHaveAttribute(
    'data-omitted-markers',
    'true',
  );
  await expect(
    page.getByText('Unsaved scene changes', { exact: true }),
  ).toBeVisible();
});
