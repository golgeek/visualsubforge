import { expect, test, type Page } from '@playwright/test';
import { allLocales, localeText } from './locale-cases';

const fixture = '/tests/frontend/cue-editor/?groupMenu&clipboard';
const row = (page: Page, id: number) =>
  page.locator('[data-cue-id="' + id + '"]');
async function setup(page: Page, extra = '') {
  await page.goto(fixture + extra);
  await expect(page.locator('#test')).toHaveAttribute(
    'data-midpoint-enabled',
    'true',
  );
}
async function shortcut(page: Page, key: string) {
  const mac = await page.evaluate(() => navigator.platform.startsWith('Mac'));
  await page.keyboard.press((mac ? 'Meta' : 'Control') + '+' + key);
}
async function discovery(page: Page, action: string) {
  await shortcut(page, 'k');
  const dialog = page.locator('dialog[open] [data-action="' + action + '"]');
  await dialog.click();
}
test('row and window keydown dispatch once, Edit roles respect focus, selection adopts every inserted ID', async ({
  page,
}) => {
  await setup(page);
  const host = page.locator('#test');
  await row(page, 1).focus();
  await shortcut(page, 'c');
  await expect(host).toHaveAttribute('data-clipboard-calls', '1');
  await expect(page.locator('footer')).toContainText('Copied 1 cue');
  await shortcut(page, 'v');
  await expect(host).toHaveAttribute('data-clipboard-calls', '2');
  await expect(page.locator('[data-cue-id][aria-pressed=true]')).toHaveCount(2);
  for (const id of [4, 5])
    await expect(row(page, id)).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByLabel('Subtitle text', { exact: true })).toHaveValue(
    'Inserted one',
  );
  const canvas = page.getByLabel(/^Audio waveform:/);
  await canvas.focus();
  for (const [type, count] of [
    ['copy', '3'],
    ['paste', '4'],
  ] as const) {
    expect(
      await canvas.evaluate(
        (el, k) =>
          el.dispatchEvent(new Event(k, { bubbles: true, cancelable: true })),
        type,
      ),
    ).toBe(false);
    await expect(host).toHaveAttribute('data-clipboard-calls', count);
  }
  const field = page.getByLabel('Subtitle text', { exact: true });
  await field.focus();
  for (const type of ['copy', 'paste']) {
    expect(
      await field.evaluate(
        (el, k) =>
          el.dispatchEvent(new Event(k, { bubbles: true, cancelable: true })),
        type,
      ),
    ).toBe(true);
  }
  await expect(host).toHaveAttribute('data-clipboard-calls', '4');
});
// The waveform's accessible name can change with the locale or plugin help.
// Both keyboard shortcuts and platform Edit events must still target cues.
for (const language of allLocales) {
  test(`waveform clipboard routing in ${language}`, async ({ page }) => {
    const query = language === 'pseudo' ? 'en&pseudo' : language;
    await setup(page, '&language=' + query);
    const host = page.locator('#test');
    const canvas = page.locator('.wavecanvas canvas');
    await expect(canvas).toHaveAccessibleName(
      localeText(language).t('waveform:canvas'),
    );
    let count = 0;
    for (const keyboard of [true, false]) {
      for (const kind of ['copy', 'paste'] as const) {
        await canvas.focus();
        const consumed = await canvas.evaluate(
          (el, { keyboard, kind }) => {
            const mac = navigator.platform.startsWith('Mac');
            const props = { bubbles: true, cancelable: true };
            const event = keyboard
              ? new KeyboardEvent('keydown', {
                  ...props,
                  key: kind === 'copy' ? 'c' : 'v',
                  ctrlKey: !mac,
                  metaKey: mac,
                })
              : new Event(kind, props);
            return !el.dispatchEvent(event);
          },
          { keyboard, kind },
        );
        expect(consumed).toBe(true);
        await expect(host).toHaveAttribute(
          'data-clipboard-calls',
          String(++count),
        );
        expect(
          JSON.parse((await host.getAttribute('data-transfer'))!).command,
        ).toBe(kind + '_cues');
        await expect(page.locator('main')).toHaveAttribute(
          'aria-busy',
          'false',
        );
      }
    }
    await expect(row(page, 7)).toHaveAttribute('aria-pressed', 'true');
  });
}
test('list and discovery run copy and paste and list cursor paste captures the edit cursor', async ({
  page,
}) => {
  await setup(page);
  const host = page.locator('#test');
  for (const [index, action] of [
    'Copy Cues',
    'Paste Cues',
    'Paste Cues at Cursor',
  ].entries()) {
    await row(page, 1).click({ button: 'right' });
    await page.getByRole('menuitem', { name: action, exact: true }).click();
    await expect(host).toHaveAttribute(
      'data-clipboard-calls',
      String(index + 1),
    );
  }
  const last = JSON.parse((await host.getAttribute('data-transfer'))!);
  expect(last.placement).toEqual({ kind: 'atCursor', cursorMs: 0 });
  for (const [i, id] of ['copyCues', 'pasteCues'].entries()) {
    await row(page, 1).focus();
    await discovery(page, id);
    await expect(host).toHaveAttribute('data-clipboard-calls', String(4 + i));
  }
});
test('keyboard waveform menu pastes at the edit cursor without seeking', async ({
  page,
}) => {
  await setup(page);
  const host = page.locator('#test');
  const canvas = page.getByLabel(/^Audio waveform:/);
  await canvas.focus();
  await canvas.dispatchEvent('contextmenu', { clientX: 0, clientY: 0 });
  await page.getByRole('menuitem', { name: 'Paste Cues at Cursor' }).click();
  await expect(host).toHaveAttribute('data-clipboard-calls', '1');
  expect(
    JSON.parse((await host.getAttribute('data-transfer'))!).placement,
  ).toEqual({ kind: 'atCursor', cursorMs: 0 });
  expect(await host.getAttribute('data-seek-count')).toBeNull();
});

for (const state of ['playing', 'pausedRun', 'seeking']) {
  test(`keyboard cursor paste retains its edit anchor while ${state}`, async ({
    page,
  }) => {
    await setup(page, '&' + state);
    const canvas = page.getByLabel(/^Audio waveform:/);
    await canvas.focus();
    await canvas.dispatchEvent('contextmenu');
    await page.getByRole('menuitem', { name: 'Paste Cues at Cursor' }).click();
    const host = page.locator('#test');
    await expect(host).toHaveAttribute('data-clipboard-calls', '1');
    expect(
      JSON.parse((await host.getAttribute('data-transfer'))!).placement,
    ).toEqual({ kind: 'atCursor', cursorMs: 0 });
    expect(await host.getAttribute('data-seek-count')).toBeNull();
  });
}
test('without media the row offers paste and the waveform ignores its keyboard menu', async ({
  page,
}) => {
  await setup(page, '&noMedia');
  await row(page, 1).click({ button: 'right' });
  const menu = page.getByRole('menu');
  const cursorPaste = menu.getByRole('menuitem', {
    name: 'Paste Cues at Cursor',
  });
  await expect(cursorPaste).toBeDisabled();
  await expect(cursorPaste).toHaveAccessibleDescription('Open media first');
  await expect(
    menu.getByRole('menuitem', { name: 'Paste Cues', exact: true }),
  ).toBeEnabled();

  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  const canvas = page.getByLabel(/^Audio waveform:/);
  await canvas.focus();
  await canvas.dispatchEvent('contextmenu');
  await expect(menu).toHaveCount(0);
  expect(
    await page.locator('#test').getAttribute('data-seek-count'),
  ).toBeNull();
});

test('empty waveform offers paste at the captured point', async ({ page }) => {
  await setup(page);
  const host = page.locator('#test');
  await page.getByRole('button', { name: 'Fit', exact: true }).click();
  const canvas = page.getByLabel(/^Audio waveform:/);
  const box = (await canvas.boundingBox())!;
  await canvas.click({
    button: 'right',
    position: { x: Math.round(box.width * 0.85), y: 35 },
  });
  const seek = Number(await host.getAttribute('data-last-seek'));
  expect(seek).toBeCloseTo(17, 1);
  await expect(
    page.getByRole('menuitem', { name: 'Paste Cues', exact: true }),
  ).toBeVisible();
  await page.getByRole('menuitem', { name: 'Paste Cues at Cursor' }).click();
  await expect(host).toHaveAttribute('data-clipboard-calls', '1');
  expect(
    JSON.parse((await host.getAttribute('data-transfer'))!).placement,
  ).toEqual({ kind: 'atCursor', cursorMs: Math.round(seek * 1000) });
  await expect(page.getByLabel('Cue start', { exact: true })).toHaveValue(
    /^00:00:1[67]/,
  );
});
for (const failure of ['staleRevision', 'outcomeUnknown'] as const) {
  test(
    failure + ' refreshes status without replaying paste',
    async ({ page }) => {
      await setup(page, '&clipboardError=' + failure);
      const host = page.locator('#test');
      const before = Number(await host.getAttribute('data-status-reads'));
      await row(page, 1).focus();
      await shortcut(page, 'v');
      const text = localeText('en');
      await expect(page.locator('footer .message')).toHaveText(
        text.t(
          failure === 'outcomeUnknown'
            ? 'cueMenu:pasteRefreshed'
            : 'cueMenu:verify',
          { message: text.t(`editor:${failure}`) },
        ),
      );
      await expect(host).toHaveAttribute('data-clipboard-calls', '1');
      expect(
        Number(await host.getAttribute('data-status-reads')),
      ).toBeGreaterThan(before);
      await expect(row(page, 4)).toHaveCount(
        failure === 'outcomeUnknown' ? 1 : 0,
      );
    },
  );
}
test('invalid draft keeps its field and text and prevents native Cue commands', async ({
  page,
}) => {
  await setup(page);
  const start = page.getByLabel('Cue start', { exact: true });
  await start.fill('invalid');
  await page
    .locator('#test')
    .evaluate((el) =>
      el.dispatchEvent(
        new CustomEvent('fixture-native-clipboard', { detail: 'pasteCues' }),
      ),
    );
  await expect(start).toBeFocused();
  await expect(start).toHaveValue('invalid');
  await expect(page.locator('footer')).toContainText(/time/i);
  expect(
    await page.locator('#test').getAttribute('data-clipboard-calls'),
  ).toBeNull();
});

for (const change of [
  'generation',
  'revision',
  'session',
  'selection',
] as const) {
  test(
    change + ' changes after draft settlement and before clipboard IPC',
    async ({ page }) => {
      await setup(page);
      const result = await page.evaluate(async (change) => {
        const fixtureModule = './clipboard-race.ts';
        const { clipboardRace } = await import(fixtureModule);
        return clipboardRace(change);
      }, change);
      expect(result.flushes).toBe(1);
      expect(result.afterCapture).toBe(true);
      expect(result.message).toContain('document or media changed');
      expect(
        await page.locator('#test').getAttribute('data-clipboard-calls'),
      ).toBeNull();
    },
  );
}

test('Paste at Cursor waits for cue activation and keeps the edit cursor when the player settles elsewhere', async ({
  page,
}) => {
  await setup(page, '&echo=9&systemMpv&seeking');
  const host = page.locator('#test');
  await host.evaluate((el) => (el.dataset.hold = 'previewPoint'));
  await row(page, 1).dblclick();
  await expect(host).toHaveAttribute('data-held-preview', '1');
  await expect(host).toHaveAttribute('data-cursor-paste-enabled', 'false');
  expect(await host.getAttribute('data-transfer')).toBeNull();

  await host.dispatchEvent('release-previewPoint');
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await row(page, 1).focus();
  await shortcut(page, 'k');
  const palette = page.locator('dialog[open]');
  // Acknowledged point placement has an edit cursor even while the native
  // player is seeking. Only playhead commands need the new player sample.
  await expect(palette.locator('[data-action="setStart"]')).toBeDisabled();
  const paste = palette.locator('[data-action="pasteCuesAtCursor"]');
  await expect(paste).toBeEnabled();
  await host.evaluate((el) => (el.dataset.settled = '1.02'));
  await expect(palette.locator('[data-action="setStart"]')).toBeEnabled();
  await paste.click();
  await expect(host).toHaveAttribute('data-transfer', /"cursorMs":1000/);
  await expect(row(page, 4)).toBeVisible();
  await expect(row(page, 5)).toBeVisible();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(row(page, 4)).toHaveCount(0);
  await expect(row(page, 5)).toHaveCount(0);
});

for (const action of ['setEnd', 'setStart'] as const) {
  test(
    action + ' waits for a settled playhead after cue activation',
    async ({ page }) => {
      // The old and new clock values are both legal for the edit.
      await setup(page, '&seeking&echo=' + (action === 'setStart' ? '2' : '9'));
      const host = page.locator('#test');
      await row(page, 1).dblclick();
      await expect(host).toHaveAttribute('data-last-seek', '1');
      await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
      await row(page, 1).focus();
      await shortcut(page, 'k');
      const item = page.locator('dialog[open] [data-action="' + action + '"]');
      await expect(item).toBeDisabled();
      await expect(page.getByLabel('Cue end', { exact: true })).toHaveValue(
        '00:00:04,000',
      );
      await expect(page.getByLabel('Cue start', { exact: true })).toHaveValue(
        '00:00:01,000',
      );
      await host.evaluate((el) => (el.dataset.settled = '1.02'));
      await expect(host).toHaveAttribute('data-observed', '1.02');
      await expect(item).toBeEnabled();
      await item.click();
      await expect(
        page.getByLabel(action === 'setEnd' ? 'Cue end' : 'Cue start', {
          exact: true,
        }),
      ).toHaveValue('00:00:01,020');
    },
  );
}

test('same-frame paused seek allows Set Start, Paste at Cursor and the relative seek key', async ({
  page,
}) => {
  await setup(page, '&echo=0.98');
  const host = page.locator('#test');
  await row(page, 1).dblclick();
  await expect(host).toHaveAttribute('data-last-seek', '1');
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await row(page, 1).focus();
  await shortcut(page, 'k');
  const palette = page.locator('dialog[open]');
  await expect(palette.locator('[data-action="setStart"]')).toBeEnabled();
  const paste = palette.locator('[data-action="pasteCuesAtCursor"]');
  await expect(paste).toBeEnabled();
  await paste.click();
  await expect(host).toHaveAttribute('data-transfer', /"cursorMs":1000/);
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await page.getByLabel(/^Audio waveform:/).focus();
  await page.keyboard.press('Alt+ArrowRight');
  await expect(host).toHaveAttribute('data-last-seek', '1.98');
});
