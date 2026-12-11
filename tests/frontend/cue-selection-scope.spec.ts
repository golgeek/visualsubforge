import { expect, test, type Page } from '@playwright/test';
import { expectStableUnderPointer } from './stable-under-pointer';

const row = (page: Page, id: number) => page.locator(`[data-cue-id="${id}"]`);
const filter = (page: Page) => page.getByLabel('Filter cues by text or number');
const keep = (page: Page) =>
  page.getByRole('button', { name: 'Keep visible only' });
const editor = (page: Page) =>
  page.getByLabel('Subtitle text', { exact: true });

async function openQualityList(page: Page, large = false) {
  await page.goto(
    '/tests/frontend/quality-checking/?editor=70' + (large ? '&large' : ''),
  );
  // The fixture opens the review panel through the command palette on startup.
  await expect(
    page.getByRole('complementary', { name: 'Review panel' }),
  ).toBeVisible();
}

test('narrow list and group menu identify filtered cues before a destructive action', async ({
  page,
}) => {
  await page.setViewportSize({ width: 880, height: 720 });
  await openQualityList(page);
  await row(page, 2).click();
  await row(page, 3).click({ modifiers: ['Shift'] });
  await filter(page).fill('#2');
  await expect(editor(page)).toHaveValue('Cue 3');
  const list = page.locator('.cue-table');
  await expect(list.getByText('2 selected · 1 hidden')).toBeInViewport();
  await expect(list.getByText('(#3)')).toBeInViewport();
  await expect(keep(page)).toBeInViewport();
  await row(page, 2).press('Shift+F10');
  for (const name of ['Merge', 'Merge as dialog', 'Delete 2 cues']) {
    await expect(
      page.getByRole('menuitem', { name, exact: true }),
    ).toHaveAccessibleDescription('2 selected · 1 hidden (#3)');
  }
  await page.keyboard.press('Escape');
  await expect(row(page, 2)).toBeFocused();
  await keep(page).click();
  await expect(keep(page)).toHaveCount(0);
  await expect(row(page, 2)).toBeFocused();
  await expect(editor(page)).toHaveValue('Cue 2');
  await expect(filter(page)).toHaveValue('#2');
  await filter(page).clear();
  await expect(row(page, 3)).toHaveAttribute('aria-pressed', 'false');
});

test('offscreen selections count as visible and no matching selection clears safely', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 768 });
  await openQualityList(page);
  await row(page, 1).press('Control+a');
  await expect(row(page, 2)).toHaveAttribute('aria-pressed', 'true');
  await expect(row(page, 70)).toHaveCount(0);
  await expect(keep(page)).toHaveCount(0);
  await filter(page).fill('Cue 1');
  await expect(page.getByText('70 selected · 59 hidden')).toBeVisible();
  await keep(page).click();
  await expect(row(page, 1)).toBeFocused();
  await filter(page).fill('#2');
  await expect(row(page, 2)).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByText('11 selected · 11 hidden')).toBeInViewport();
  await expect(page.getByText('(#1, #10–19)')).toBeInViewport();
  await filter(page).fill('#71');
  await expect(page.getByText('No cues match this filter.')).toBeVisible();
  await keep(page).click();
  await expect(filter(page)).toBeFocused();
  await filter(page).clear();
  await expect(row(page, 1)).toHaveAttribute('aria-pressed', 'false');
});

test('review filters only retain selected matches and leave unselected matches alone', async ({
  page,
}) => {
  await page.goto(
    '/tests/frontend/version-comparison/?draftSafety&mode=rejected',
  );
  const review = page.getByRole('group', { name: 'Review cues' });
  await expect(
    review.getByRole('button', { name: 'Changed only 6' }),
  ).toBeVisible();
  await row(page, 3).click({ modifiers: ['Shift'] });
  await review.getByRole('button', { name: /Changed only/ }).click();
  await expect(page.getByText('3 selected · 2 hidden')).toBeVisible();
  await expect(page.getByText('(#1–2)')).toBeVisible();
  await keep(page).click();
  await expect(row(page, 3)).toBeFocused();
  await expect(row(page, 4)).toHaveAttribute('aria-pressed', 'false');
  await review.getByRole('button', { name: /All cues/ }).click();
  await expect(row(page, 2)).toHaveAttribute('aria-pressed', 'false');
});

test('narrowing a batch preserves a rejected draft and its focus', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu');
  await row(page, 2).click({ modifiers: ['Shift'] });
  await filter(page).fill('#1');
  const start = page.getByLabel('Cue start', { exact: true });
  await start.fill('invalid');
  await keep(page).click();
  await expect(start).toBeFocused();
  await expect(start).toHaveValue('invalid');
  await expect(page.getByText('2 selected · 1 hidden')).toBeVisible();
});

test('single-cue delete still targets the editor and Undo restores it', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu');
  await row(page, 2).click({ modifiers: ['Shift'] });
  await filter(page).fill('#1');
  await expect(editor(page)).toHaveValue('Three issues');
  await page.getByRole('button', { name: 'Delete cue', exact: true }).click();
  await filter(page).clear();
  await expect(row(page, 1)).toBeVisible();
  await expect(row(page, 2)).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(row(page, 2)).toBeVisible();
});

test('a group merge includes the hidden cue and undoes in one edit', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu');
  await row(page, 2).click({ modifiers: ['Shift'] });
  await filter(page).fill('#1');
  await row(page, 1).click({ button: 'right' });
  const merge = page.getByRole('menuitem', { name: 'Merge as dialog' });
  await expect(merge).toHaveAccessibleDescription('2 selected · 1 hidden (#2)');
  await merge.click();
  await expect(page.locator('#test')).toHaveAttribute(
    'data-group-request',
    JSON.stringify({
      action: { kind: 'mergeRun', ids: [1, 2], dialogue: true },
      revision: 0,
    }),
  );
  await expect(keep(page)).toHaveCount(0);
  await filter(page).clear();
  await expect(row(page, 2)).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(row(page, 2)).toBeVisible();
});

test('the header and clicked row stay put when a filtered selection shrinks, including at the end of 10k cues', async ({
  page,
}) => {
  await page.setViewportSize({ width: 880, height: 720 });
  await openQualityList(page, true);
  const header = page.getByRole('toolbar', { name: 'Cue column headers' });
  const heading = await header.boundingBox();
  for (const id of [10, 10000]) {
    await filter(page).clear();
    await row(page, 1).click();
    await row(page, 1).press('Control+a');
    await expect(row(page, 2)).toHaveAttribute('aria-pressed', 'true');
    const controls = await filter(page).boundingBox();
    await filter(page).fill('Cue 1');
    await expect(keep(page)).toBeInViewport();
    expect(await filter(page).boundingBox()).toEqual(controls);
    expect(await header.boundingBox()).toEqual(heading);
    if (id === 10000)
      await page
        .locator('.cue-list')
        .evaluate((el) => (el.scrollTop = el.scrollHeight));
    const target = row(page, id);
    await expectStableUnderPointer(
      page,
      target,
      () => target.click({ modifiers: ['Shift'] }),
      async () => {
        await expect(keep(page)).toHaveCount(0);
        await expect(editor(page)).toHaveValue('Cue ' + id);
      },
    );
    expect(await filter(page).boundingBox()).toEqual(controls);
    expect(await header.boundingBox()).toEqual(heading);
  }
});
