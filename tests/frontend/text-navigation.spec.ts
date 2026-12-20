import { expect, test, type Locator } from '@playwright/test';
import { expectTransportToFit } from './stable-layout';

function arrow(target: Locator, key: string, shiftKey = false) {
  return target.evaluate(
    (el, init) => {
      (el as HTMLElement).focus();
      return el.dispatchEvent(
        new KeyboardEvent('keydown', {
          ...init,
          altKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    { key, shiftKey },
  );
}

test('macOS word jumps and selections reach editable fields, and seeking still works from the cue list and waveform', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }),
  );
  await page.goto('/tests/frontend/cue-editor/?groupMenu');
  const host = page.locator('#test');
  await expect(host).toHaveAttribute('data-dialogue-enabled', 'false');
  const editor = page.getByLabel('Subtitle text', { exact: true });
  const filter = page.getByLabel('Filter cues by text or number');
  for (const target of [editor, filter]) {
    for (const key of ['ArrowLeft', 'ArrowRight']) {
      for (const shift of [false, true])
        expect(await arrow(target, key, shift)).toBe(true);
    }
  }
  await expect(host).not.toHaveAttribute('data-last-seek', /.+/);
  expect(await arrow(page.locator('[data-cue-id="1"]'), 'ArrowRight')).toBe(
    false,
  );
  await expect(host).toHaveAttribute('data-last-seek', '3');
  expect(
    await arrow(
      page.locator('canvas[aria-label^="Audio waveform"]'),
      'ArrowLeft',
    ),
  ).toBe(false);
  await expect(host).toHaveAttribute('data-last-seek', '2');
});

test('macOS cue text keeps paragraph navigation while cue jump keys select adjacent cues', async ({
  page,
}) => {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel' }),
  );
  await page.goto('/tests/frontend/cue-editor/?groupMenu');
  await expect(page.locator('#test')).toHaveAttribute(
    'data-dialogue-enabled',
    'false',
  );
  const editor = page.getByLabel('Subtitle text', { exact: true });
  const filter = page.getByLabel('Filter cues by text or number');
  for (const target of [editor, filter])
    for (const key of ['ArrowUp', 'ArrowDown'])
      expect(await arrow(target, key)).toBe(true);
  await editor.press('Meta+Alt+ArrowDown');
  await expect(editor).toHaveValue('Three issues');
  await editor.press('Meta+Alt+ArrowUp');
  await expect(editor).toHaveValue('One issue');
  for (const target of [
    page.locator('[data-cue-id="1"]'),
    page.locator('canvas[aria-label^="Audio waveform"]'),
  ]) {
    expect(await arrow(target, 'ArrowDown')).toBe(false);
    await expect(editor).toHaveValue('Three issues');
    expect(await arrow(target, 'ArrowUp')).toBe(false);
    await expect(editor).toHaveValue('One issue');
  }
});

test('Escape keeps quick and paused cue edits in one Undo step each', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu');
  const editor = page.getByLabel('Subtitle text', { exact: true });
  const canvas = page.getByLabel(/^Audio waveform:/);
  const undo = page
    .locator('.editorfooter')
    .getByRole('button', { name: 'Undo' });
  await expect(editor).toHaveValue('One issue');
  for (const pause of [false, true]) {
    const text = pause ? 'After the pause' : 'Immediate edit';
    await editor.fill(text);
    if (pause)
      await expect(page.locator('.editorfooter')).toContainText(
        'Unsaved changes',
      );
    await editor.press('Escape');
    await expect(canvas).toBeFocused();
    await expect(page.locator('[data-cue-id="1"]')).toContainText(text);
    await undo.click();
    await expect(editor).toHaveValue('One issue');
    await expect(undo).toBeDisabled();
  }
});

test('invalid timing keeps focus and the editor stays put through correction and discard', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.goto('/tests/frontend/cue-editor/?groupMenu');
  const start = page.getByLabel('Cue start', { exact: true });
  const end = page.getByLabel('Cue end', { exact: true });
  const discard = page.getByRole('button', {
    name: 'Discard draft',
    exact: true,
  });
  const canvas = page.getByLabel(/^Audio waveform:/);
  const geometry = () =>
    page
      .locator(
        '.editorbar, .quality-readout, .editor textarea, .editorfooter, .editorfooter > button',
      )
      .evaluateAll((nodes) =>
        nodes.map((node) => node.getBoundingClientRect().toJSON()),
      );
  await expect(start).toHaveValue('00:00:01,000');
  // The harness heading above the app otherwise scrolls away on a footer click.
  await page.addStyleTag({ content: '#result, #checks { display: none; }' });
  await page.evaluate(() => document.fonts.ready);
  await expectTransportToFit(page);
  await start.focus();
  const initial = await geometry();
  await start.fill('invalid');
  await start.press('Escape');
  await expect(start).toBeFocused();
  await expect(start).toHaveValue('invalid');
  await expect(start).toHaveAccessibleDescription(/HH:MM:SS,mmm/);
  await expect(page.locator('#cue-commit-error')).toContainText('HH:MM:SS,mmm');
  expect(await geometry()).toEqual(initial);
  await start.fill('00:00:01,200');
  await start.press('Escape');
  await expect(canvas).toBeFocused();
  await expect(start).toHaveValue('00:00:01,200');
  expect(await geometry()).toEqual(initial);
  await end.fill('00:00:03,500');
  await discard.click();
  await expect(canvas).toBeFocused();
  await expect(end).toHaveValue('00:00:04,000');
  await expect(start).toHaveValue('00:00:01,200');
  expect(await geometry()).toEqual(initial);
});

test('the command palette discards a draft without committing it on blur', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu');
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await editor.fill('Uncommitted edit');
  await editor.press('ControlOrMeta+k');
  const search = page.getByLabel('Search actions or cues');
  await search.fill('Discard Uncommitted Edit');
  await search.press('Enter');
  await expect(page.getByLabel(/^Audio waveform:/)).toBeFocused();
  await expect(editor).toHaveValue('One issue');
  await expect(page.locator('.editorfooter')).toContainText('Saved');
});
