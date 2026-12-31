import { english } from '../../src/lib/i18n/language';
import { expect, test, type Page, type Locator } from '@playwright/test';

const button = (root: Locator | Page, name: string) =>
  root.getByRole('button', { name, exact: true });
const host = (page: Page) => page.locator('#test');
async function command(page: Page, action: string) {
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'false');
  await host(page).evaluate(
    (el, detail) =>
      el.dispatchEvent(new CustomEvent('fixture-command', { detail })),
    action,
  );
}
async function setup(page: Page, threads = false, context = false) {
  await page.goto(
    '/tests/frontend/version-comparison/?draftSafety&reviewDrafts' +
      (threads ? '&threads' : '') +
      (context ? '&context' : ''),
  );
  await page.getByRole('button', { name: /compared with/ }).click();
  const panel = page.getByRole('region', { name: 'Changes', exact: true });
  const rows = panel.getByRole('article');
  await expect(rows).toHaveCount(3);
  const thread = rows.first().getByRole('region', { name: 'Review thread' });
  return {
    panel,
    rows,
    first: rows.first(),
    a: thread.first(),
    b: thread.last(),
  };
}

test('an unnamed Resolve can switch to a reply on another thread without losing other drafts', async ({
  page,
}) => {
  const { first, a, b } = await setup(page, true);
  await button(a, 'Reply').click();
  await a.locator('textarea').fill('Reply for Ana');
  await button(a, 'Resolve').click();
  await expect(button(a, 'Resolve thread')).toBeVisible();
  await button(b, 'Reply').click();
  await expect(b.locator('textarea')).toHaveValue('');
  await b.locator('textarea').fill('Reply for Sam');
  await b.locator('form input').fill('Robin');
  await button(b, 'Post').click();
  await expect(b).toContainText('Reply for Sam');
  await expect(host(page)).toHaveAttribute(
    'data-edit',
    JSON.stringify({
      kind: 'reply',
      threadId: 'threadB',
      event: 'comment',
      text: 'Reply for Sam',
    }),
  );
  await expect(button(a, 'Resolve')).toBeVisible();
  await button(a, 'Resolve').click();
  await expect(button(a, 'Reopen')).toBeVisible();
  await button(a, 'Reply').click();
  await expect(first.locator('textarea')).toHaveValue('Reply for Ana');
  await button(b, 'Reply').click();
  await expect(first.locator('textarea')).toHaveValue('');
});

test('Reopen cancels cleanly and switching to Comment creates a new thread', async ({
  page,
}) => {
  const { first, b } = await setup(page, true);
  await button(b, 'Reopen').click();
  await expect(button(b, 'Reopen thread')).toBeVisible();
  await button(b, 'Cancel').click();
  await expect(first.locator('form')).toHaveCount(0);
  await expect(host(page)).not.toHaveAttribute('data-edit');
  await button(b, 'Reopen').click();
  await button(first, 'Comment').click();
  await first.locator('form input').fill('Robin');
  await first.locator('textarea').fill('New question');
  await button(first, 'Post').click();
  await expect(host(page)).toHaveAttribute(
    'data-edit',
    JSON.stringify({
      kind: 'post',
      changeKey: 'change1',
      sourceIndex: 0,
      text: 'New question',
    }),
  );
  await expect(first.locator('form')).toHaveCount(0);
});

test('drafts survive filters, Statistics, closing Changes and a rejected post without moving the field', async ({
  page,
}) => {
  const { panel, rows } = await setup(page);
  const row = rows.nth(1);
  await button(row, 'Comment').click();
  const field = row.locator('textarea');
  await field.fill('Temporary');
  await button(panel, 'Unsent (1)').click();
  await expect(panel.locator('textarea[readonly]')).toBeVisible();
  await field.scrollIntoViewIfNeeded();
  await field.focus();
  await expect(field).toBeInViewport({ ratio: 1 });
  const before = await field.boundingBox();
  const filter = button(panel, 'All');
  const initialFilter = await filter.boundingBox();
  for (const text of ['', 'R', '', 'REJECT this comment']) {
    await field.fill(text);
    await expect(field).toBeFocused();
    const recovery = panel.locator('textarea[readonly]');
    if (text) await expect(recovery).toHaveValue(text);
    else {
      await expect(recovery).toHaveCount(0);
      await expect(panel.getByText(/No unsent comments/)).toBeVisible();
    }
    expect(await field.boundingBox()).toEqual(before);
    expect(await filter.boundingBox()).toEqual(initialFilter);
  }
  await button(panel, 'Unsent (1)').click();
  await expect(panel.locator('textarea[readonly]')).toHaveCount(0);
  await row.locator('form input').fill('Robin');
  await button(row, 'Post').click();
  await expect(row.getByRole('alert')).toHaveText(
    english.t('comments:unconfirmed'),
  );
  await button(panel, 'Timing').click();
  await expect(rows).toHaveCount(1);
  await button(panel, 'All').click();
  await button(rows.nth(2), 'Comment').click();
  await expect(rows.nth(2).locator('textarea')).toHaveValue('');
  await rows.nth(2).locator('textarea').fill('Separate duplicate');
  const tabs = page.getByRole('navigation', { name: 'Review tools' });
  await button(tabs, 'Statistics').click();
  await expect(panel).toHaveCount(0);
  await button(tabs, 'Changes').click();
  await button(page, 'Close review panel').click();
  await page.getByRole('button', { name: /compared with/ }).click();
  await button(row, 'Comment').click();
  await expect(field).toHaveValue('REJECT this comment');
  await button(row, 'Discard').click();
  await expect(button(panel, 'Unsent (1)')).toBeVisible();
  await button(rows.nth(2), 'Comment').click();
  await expect(rows.nth(2).locator('textarea')).toHaveValue(
    'Separate duplicate',
  );
});

test('only posted text can leave the review and losing an anchor allows copying the unsent text', async ({
  page,
}) => {
  const { panel, first } = await setup(page);
  await button(first, 'Comment').click();
  await first.locator('textarea').fill('PRIVATE DRAFT');
  for (const kind of ['report', 'package']) {
    await command(
      page,
      kind === 'report' ? 'exportComparisonReport' : 'exportReviewPackage',
    );
    const dialog = page.getByRole('dialog');
    await dialog.getByLabel('Name on this export').fill('Robin');
    await button(dialog, 'Export anyway').click();
    await expect(host(page)).toHaveAttribute('data-export', kind);
  }
  await button(first, 'Revert').click();
  await expect(panel.getByRole('article')).toHaveCount(2);
  await expect(panel.locator('textarea')).toHaveCount(0);
  await button(panel, 'Unsent (1)').click();
  await expect(panel.locator('textarea[readonly]')).toHaveValue(
    'PRIVATE DRAFT',
  );
  await button(panel, 'Discard').click();
  await expect(panel.locator('textarea')).toHaveCount(0);
  await expect(host(page)).not.toHaveAttribute('data-leak');
});

test('a clean saved review prompts once on loss, keeps drafts on failure and clears them on replacement', async ({
  page,
}) => {
  const { panel, first } = await setup(page);
  await button(first, 'Comment').click();
  await first.locator('textarea').fill('Unsent');
  const dialog = page.getByRole('dialog', { name: 'Unsent review comments' });
  for (const action of ['quit', 'openSubtitles', 'endReview']) {
    await command(page, action);
    await button(dialog, 'Cancel').click();
    await expect(first.locator('textarea')).toHaveValue('Unsent');
  }
  await host(page).evaluate((el) => (el.dataset.rejectAttach = 'true'));
  await command(page, 'compareOriginal');
  await button(dialog, 'Discard comments').click();
  const status = page.locator('main > footer .message');
  await expect(status).toHaveText(english.t('changes:openFailed'));
  await expect(status).toHaveAttribute('title', 'Original unavailable');
  await expect(first.locator('textarea')).toHaveValue('Unsent');
  await host(page).evaluate((el) => {
    delete el.dataset.rejectAttach;
  });
  await command(page, 'compareOriginal');
  await button(dialog, 'Discard comments').click();
  await expect(button(panel, 'Unsent (1)')).toHaveCount(0);
  await button(first, 'Comment').click();
  await expect(first.locator('textarea')).toHaveValue('');
});

test('the same field stays editable while recomputing, and a stale card cannot post', async ({
  page,
}) => {
  const { panel, first } = await setup(page);
  await button(first, 'Comment').click();
  const field = first.locator('textarea');
  await first.locator('form input').fill('Robin');
  await field.fill('Before');
  await host(page).evaluate((el) => (el.dataset.holdFilter = 'all'));
  await panel.getByText('Comparison options').click();
  await panel.getByLabel('Ignore tags').check();
  await expect(host(page)).toHaveAttribute('data-waiting-filter', 'all');
  await button(first, 'Post').click();
  await expect(first.getByRole('alert')).toContainText('after comparison');
  await expect(host(page)).not.toHaveAttribute('data-edit');
  await field.fill('After');
  const box = await field.boundingBox();
  await host(page).dispatchEvent('release-all');
  await expect(panel).toHaveAttribute('aria-busy', 'false');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('After');
  expect(await field.boundingBox()).toEqual(box);
});

test('a new working document with the same rows never inherits a cue editor draft', async ({
  page,
}) => {
  const { panel, first } = await setup(page);
  await button(first, 'Select Timing change').click();
  const editor = page.locator('.original[aria-label="Original"]');
  await button(editor, 'Comment').click();
  await editor.locator('textarea').fill('For this document');
  await button(first, 'Comment').click();
  await expect(first.locator('textarea')).toHaveValue('For this document');
  await command(page, 'compareFiles');
  await button(page.getByRole('dialog'), 'Discard comments').click();
  await expect(button(panel, 'Unsent (0)')).toBeDisabled();
  await button(first, 'Comment').click();
  await expect(first.locator('textarea')).toHaveValue('');
});

test('a failed Save from the combined warning keeps the unsent comment', async ({
  page,
}) => {
  const { first, rows } = await setup(page);
  await button(first, 'Revert').click();
  await expect(rows).toHaveCount(2);
  await button(first, 'Comment').click();
  await first.locator('textarea').fill('Keep me');
  await host(page).evaluate((el) => (el.dataset.rejectSave = 'true'));
  await command(page, 'openSubtitles');
  const dialog = page.getByRole('dialog', { name: 'Unsaved subtitle changes' });
  await expect(dialog).toContainText('1 unsent review comment');
  await button(dialog, 'Save changes').click();
  await expect(page.getByText(/Save refused/).first()).toBeVisible();
  await expect(first.locator('textarea')).toHaveValue('Keep me');
});

test('a compact comment keeps the message and actions in view through editing and a rejected post', async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 680 });
  const { rows } = await setup(page);
  const card = rows.nth(1);
  await button(card, 'Comment').click();
  const form = card.getByRole('form');
  const name = form.getByLabel('Your name');
  const field = form.getByLabel('Comment', { exact: true });
  const post = button(form, 'Post');
  await expect(name).toBeFocused();
  await expect(form).toBeInViewport({ ratio: 0.99 });
  await expect(post).toBeDisabled();
  await name.fill('Camille');
  await name.press('Tab');
  await expect(field).toBeFocused();
  const bounds = await field.boundingBox();
  expect(bounds!.width).toBeGreaterThan(
    (await form.boundingBox())!.width * 0.95,
  );
  const actions = await post.boundingBox();
  await field.pressSequentially('Hello');
  await field.press('Enter');
  await expect(field).toHaveValue('Hello\n');
  await field.fill('A long comment\n'.repeat(12));
  await field.fill('');
  await expect(button(form, 'Cancel')).toBeVisible();
  await field.fill('REJECT this comment');
  await expect(button(form, 'Discard')).toBeVisible();
  expect(await field.boundingBox()).toEqual(bounds);
  expect(await post.boundingBox()).toEqual(actions);
  await post.click();
  await expect(form.getByRole('alert')).toBeInViewport();
  await expect(field).toHaveValue('REJECT this comment');
  expect(await field.boundingBox()).toEqual(bounds);
  expect(await post.boundingBox()).toEqual(actions);
});

test('returning reviewers can type immediately and wide editors keep Post close to the message', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const { rows } = await setup(page);
  const card = rows.nth(1);
  await button(card, 'Comment').click();
  await card.getByLabel('Your name').fill('Camille');
  await card.locator('textarea').fill('Check the pause.');
  await card.locator('textarea').press('Tab');
  await expect(button(card, 'Post')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(card).toContainText('Check the pause.');
  await button(card, 'Reply').click();
  await expect(card.getByLabel('Reply', { exact: true })).toBeFocused();
  await expect(card.locator('form')).toContainText('Camille');
  await button(card, 'Cancel').click();
  await expect(button(card, 'Reply')).toBeFocused();
  await button(card, 'Select Text change').click();
  const original = page.locator('.original[aria-label="Original"]');
  await button(original, 'Comment').click();
  const form = original.getByRole('form');
  await expect(form.locator('textarea')).toBeFocused();
  await expect(form).toBeInViewport({ ratio: 0.99 });
  expect((await form.boundingBox())!.width).toBeLessThan(
    (await original.boundingBox())!.width * 0.6,
  );
});

test('strict comparison clears every ignore flag and leaves individual controls editable', async ({
  page,
}) => {
  const { panel } = await setup(page);
  await panel.getByText('Comparison options').click();
  const strict = button(panel, 'Use strict comparison');
  const tolerance = panel.getByLabel('Timing tolerance (ms)');
  const tags = panel.getByLabel('Ignore tags');
  const breaks = panel.getByLabel('Ignore line-break changes');
  const spaces = panel.getByLabel('Ignore whitespace-only changes');
  await expect(spaces).toBeChecked();
  await tags.check();
  await expect(panel).toHaveAttribute('aria-busy', 'false');
  await breaks.check();
  await expect(panel).toHaveAttribute('aria-busy', 'false');
  await strict.click();
  await expect(strict).toBeDisabled();
  await expect(tolerance).toHaveValue('0');
  for (const field of [tags, breaks, spaces])
    await expect(field).not.toBeChecked();
  await spaces.check();
  await expect(strict).toBeEnabled();
  await expect(tolerance).toHaveValue('0');
  await expect(tags).not.toBeChecked();
  await expect(breaks).not.toBeChecked();
});

test('inclusive statistics keep the full denominator across pages and filters', async ({
  page,
}) => {
  await page.goto(
    '/tests/frontend/version-comparison/?draftSafety&reviewDrafts&inclusive',
  );
  await page.getByRole('button', { name: /compared with/ }).click();
  const panel = page.getByRole('region', { name: 'Changes', exact: true });
  await panel.getByText('Comparison options').click();
  const stats = panel.locator('.overview details');
  await expect(stats).toContainText('Of 201 original cues');
  await expect(stats).toContainText(
    'Including additions · text 101/202 (50.0 %)',
  );
  await button(panel, 'Next page').click();
  await expect(panel.getByRole('article')).toHaveCount(1);
  await expect(stats).toContainText('total 101/202 (50.0 %)');
  await panel.getByText('Comparison options').click();
  await button(panel, 'Text').click();
  await expect(panel.getByRole('article')).toHaveCount(100);
  await panel.getByText('Comparison options').click();
  await expect(stats).toContainText('total 101/202 (50.0 %)');
});

test('a late strict comparison cannot replace a newer whitespace choice', async ({
  page,
}) => {
  const { panel } = await setup(page);
  await panel.getByText('Comparison options').click();
  await host(page).evaluate((el) => (el.dataset.holdFilter = 'all'));
  const strict = button(panel, 'Use strict comparison');
  await strict.click();
  await expect(host(page)).toHaveAttribute('data-waiting-filter', 'all');
  await host(page).evaluate((el) => {
    delete el.dataset.holdFilter;
  });
  const spaces = panel.getByLabel('Ignore whitespace-only changes');
  await spaces.check();
  await expect(panel).toHaveAttribute('aria-busy', 'false');
  await host(page).dispatchEvent('release-all');
  await page.evaluate(
    () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      ),
  );
  await expect(spaces).toBeChecked();
  await expect(strict).toBeEnabled();
  await expect(panel.getByLabel('Timing tolerance (ms)')).toHaveValue('0');
});

test('translation context survives keyboard toggles, ignores stale replies and requires fresh export consent', async ({
  page,
}) => {
  const { panel, first, rows } = await setup(page, false, true);
  await expect(
    page.locator('.cue-table [data-cell="text"] .diff').first(),
  ).toHaveAttribute('lang', 'fr-CA');
  await expect(first).toContainText('<b>Source 0</b>');
  await expect(rows.nth(1)).toContainText('No overlapping cue');
  await button(first, 'Comment').click();
  await first.locator('textarea').fill('PRIVATE DRAFT');
  const toggle = panel.getByRole('checkbox', {
    name: /Show translation reference/,
  });
  await toggle.focus();
  await page.keyboard.press('Space');
  await expect(first).not.toContainText('Source 0');
  await host(page).evaluate((el) => (el.dataset.holdReference = 'true'));
  await page.keyboard.press('Space');
  await expect(host(page)).toHaveAttribute('data-waiting-reference', 'yes');
  await toggle.uncheck();
  await host(page).evaluate((el) => {
    delete el.dataset.holdReference;
  });
  await toggle.check();
  await expect(first).toContainText('Source 0');
  await host(page).dispatchEvent('release-reference');
  await expect(first.locator('textarea')).toHaveValue('PRIVATE DRAFT');
  await expect(first).not.toContainText('Old result');
  for (const include of [true, false]) {
    await command(page, 'exportComparisonReport');
    const dialog = page.getByRole('dialog');
    const option = dialog.getByRole('checkbox', {
      name: /Include matching translation/,
    });
    await expect(option).not.toBeChecked();
    if (include) await option.check();
    await dialog.getByLabel('Name on this export').fill('Robin');
    await button(dialog, 'Export anyway').click();
    await expect(host(page)).toHaveAttribute(
      'data-reference-epoch',
      include ? '42' : 'omitted',
    );
  }
});

test('keyboard timing diagrams share a scale and detach review cuts without losing drafts', async ({
  page,
}) => {
  const { first, panel } = await setup(page);
  await button(first, 'Comment').click();
  await first.locator('textarea').fill('PRIVATE DRAFT');
  await panel.getByText('Comparison options').click();
  const summary = first.getByText('Timing diagram', { exact: true });
  await summary.focus();
  await page.keyboard.press('Enter');
  const diagram = first
    .locator('details')
    .filter({ hasText: 'Timing diagram' });
  await expect(diagram).toContainText('No scene cuts');
  await button(panel, 'Load scene cuts…').click();
  await expect(diagram).toContainText('Cut 00:00:01,100 · original only');
  await expect(diagram).toContainText('In +240 ms');
  const lines = diagram.locator('.track');
  await expect(lines).toHaveCount(2);
  const x = async (row: Locator, selector: string) =>
    (await row.locator(selector).boundingBox())!.x;
  expect(await x(lines.first(), 'i')).toBeLessThan(await x(lines.first(), 'b'));
  expect(await x(lines.last(), 'i')).toBeGreaterThan(
    await x(lines.last(), 'b'),
  );
  expect(await x(lines.first(), 'b')).toBeCloseTo(
    await x(lines.last(), 'b'),
    1,
  );
  await button(panel, 'Detach scene cuts').click();
  await expect(diagram).toContainText('No scene cuts');
  await expect(first.locator('textarea')).toHaveValue('PRIVATE DRAFT');
});

test('combined filters keep a half-open range, reset and handle zero matches', async ({
  page,
}) => {
  const { panel, rows } = await setup(page);
  const scope = panel.locator('.scope');
  await scope.locator('summary').click();
  const kind = (name: string) =>
    scope.getByRole('checkbox', { name, exact: true });
  await kind('Text').check();
  await expect(rows).toHaveCount(2);
  await kind('Timing').check();
  await expect(rows).toHaveCount(3);
  await scope.getByLabel('From', { exact: true }).fill('00:00:03.000');
  await scope.getByLabel('Until', { exact: true }).fill('00:00:02.000');
  await button(scope, 'Apply range').click();
  await expect(scope.getByRole('alert')).toBeVisible();
  await scope.getByLabel('Until', { exact: true }).fill('00:00:04.000');
  await button(scope, 'Apply range').click();
  await expect(rows).toHaveCount(1);
  await expect(button(panel, 'Revert 1 Change')).toBeEnabled();
  await rows.first().locator('button.select').click();
  await expect(rows.first()).toHaveClass(/selected/);
  await panel.getByText('Comparison options').click();
  await button(panel, 'Use strict comparison').click();
  await expect(panel).toHaveAttribute('aria-busy', 'false');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toHaveClass(/selected/);
  await expect(scope.locator('summary')).toContainText(
    'Matches for revert · 1',
  );
  await kind('Timing').uncheck();
  await expect(rows).toHaveCount(0);
  await expect(button(panel, 'Revert 0 Changes')).toBeDisabled();
  await button(scope, 'Clear range').click();
  await expect(rows).toHaveCount(2);
  await button(scope, 'Reset filters').click();
  await expect(rows).toHaveCount(3);
  await button(scope, 'Select range on graph').click();
  const bucket = panel.locator('.spark button').first();
  await bucket.focus();
  await page.keyboard.press('Enter');
  await expect(button(scope, 'Choose last bucket')).toBeVisible();
  await bucket.click();
  await expect(scope.locator('summary')).toContainText('00:00:00');
  await button(scope, 'Reset filters').click();
  await expect(rows).toHaveCount(3);
});

test('superseded detached thread navigation and failures cannot move the latest selection', async ({
  page,
}) => {
  const { a, panel } = await setup(page, true);
  for (const delay of ['detached', 'error']) {
    await host(page).evaluate((el, mode) => {
      el.dataset.delayThread = mode;
    }, delay);
    await command(page, 'previousOpenThread');
    await expect(host(page)).toHaveAttribute('data-waiting-thread', delay);
    await command(page, 'nextOpenThread');
    await expect(a).toHaveClass(/current/);
    const seek = await host(page).getAttribute('data-last-seek');
    await host(page).evaluate((el) =>
      el.dispatchEvent(new Event('release-thread')),
    );
    await expect(host(page)).toHaveAttribute('data-finished-thread', delay);
    await expect(a).toHaveClass(/current/);
    await expect(panel).not.toContainText('Old thread lookup failed');
    expect(await host(page).getAttribute('data-last-seek')).toBe(seek);
  }
});

test('narrow review uses file numbers, active line limit and the unrounded speed band', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 540 });
  await page.goto(
    '/tests/frontend/version-comparison/?draftSafety&reviewDrafts&metrics',
  );
  await page.locator('button.comparison').click();
  const first = page
    .getByRole('region', { name: 'Changes', exact: true })
    .getByRole('article')
    .first();
  await expect(first.locator('.identifier')).toHaveText(['#42', '#87']);
  const details = first.locator('.readability');
  await expect(details.first()).toContainText('Insufficient reading time');
  await expect(details.last()).toContainText('Reading speed 15, good slow');
  await expect(
    details.locator('strong').filter({ hasText: '5 (over 4)' }),
  ).toHaveCount(2);
  await expect(first).not.toContainText('4 (over 4)');
  await expect(details.first()).toContainText('11 chars');
  expect(
    await first.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
});

test('keyboard copy is private per action and clipboard failure retains selection and drafts', async ({
  page,
}) => {
  const { first, panel } = await setup(page, true, true);
  await first.locator('button.select').click();
  await button(first, 'Comment').click();
  const draft = first.locator('textarea').first();
  await draft.fill('PRIVATE DRAFT');
  const plain = button(first, 'Copy change');
  await plain.focus();
  await page.keyboard.press('Enter');
  await expect(
    first.getByRole('status').filter({ hasText: 'Copied' }),
  ).toBeVisible();
  await expect(plain).toBeFocused();
  const copy = async (discussion: boolean, epoch: number | null) => {
    const request = JSON.parse(
      (await host(page).getAttribute('data-copy-request'))!,
    );
    expect(request).toEqual({
      key: expect.any(Object),
      index: 0,
      includeDiscussion: discussion,
      referenceEpoch: epoch,
    });
  };
  await copy(false, null);
  await button(first, 'Copy with reference').click();
  await copy(false, 42);
  await button(first, 'Copy with discussion').click();
  await copy(true, null);
  await panel
    .getByRole('checkbox', { name: /Show translation reference/ })
    .uncheck();
  await expect(button(first, 'Copy with reference')).toHaveCount(0);
  await host(page).evaluate((el) => {
    el.dataset.failCopy = 'yes';
  });
  await plain.click();
  await expect(first.getByRole('alert')).toHaveText(
    'Could not copy this change.',
  );
  await copy(false, null);
  await expect(draft).toHaveValue('PRIVATE DRAFT');
  await expect(first).toHaveClass(/selected/);
  expect(await host(page).getAttribute('data-leak')).toBeNull();
});

test('display choices preserve checks, comparison and batch scope in a narrow review', async ({
  page,
}) => {
  await page.setViewportSize({ width: 400, height: 540 });
  const { first, panel } = await setup(page);
  await button(panel, 'Timing').click();
  await expect(panel.getByRole('article')).toHaveCount(1);
  const check = first.getByRole('checkbox', { name: 'Checked change' });
  await check.check();
  const controls = panel.locator('.display-options');
  await controls.locator('summary').click();
  const option = (name: string) =>
    controls.getByRole('checkbox', { name, exact: true });
  await option('Inline changes').focus();
  await page.keyboard.press('Space');
  await expect(option('Inline changes')).toBeFocused();
  const inline = first.locator('.inline-diff');
  await expect(inline).toContainText('OriginalRevised');
  for (const theme of ['dark', 'light']) {
    await page
      .locator('html')
      .evaluate((el, value) => el.setAttribute('data-theme', value), theme);
    for (const tag of ['ins', 'del']) {
      const ratio = await inline.locator(tag).evaluate((el) => {
        const style = getComputedStyle(el);
        const rgb = (css: string) => css.match(/[0-9.]+/g)!.map(Number);
        let background = rgb(style.backgroundColor);
        for (
          let node = el.parentElement;
          node && background[3] !== undefined && background[3] < 1;
          node = node.parentElement
        ) {
          const base = rgb(getComputedStyle(node).backgroundColor);
          const alpha = background[3],
            under = (base[3] ?? 1) * (1 - alpha);
          if (!under) continue;
          background = [0, 1, 2].map(
            (i) =>
              (background[i]! * alpha + base[i]! * under) / (alpha + under),
          );
          background.push(alpha + under);
        }
        function luminance(color: number[]) {
          const [r, g, b] = color.slice(0, 3).map((v) => {
            const x = v / 255;
            return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
          });
          return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
        }
        const a = luminance(rgb(style.color)),
          b = luminance(background);
        return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
      });
      expect(ratio).toBeGreaterThanOrEqual(4.5);
    }
  }
  for (const name of [
    'Highlight differences',
    'Cue identifiers',
    'Character counts',
    'Reading speed',
  ])
    await option(name).uncheck();
  await expect(panel.locator('.save-display')).toHaveText(
    'Display settings saved',
  );
  await expect(inline).toHaveText('[−Original][+Revised]');
  await expect(first.locator('.identifier,.readability,ins,del')).toHaveCount(
    0,
  );
  await expect(check).toBeChecked();
  await expect(button(panel, 'Revert 1 Timing Change')).toBeEnabled();
  expect(JSON.parse((await host(page).getAttribute('data-display'))!)).toEqual({
    inline: true,
    highlight: false,
    identifiers: false,
    characters: false,
    speed: false,
    reference: true,
  });
  await option('Inline changes').uncheck();
  await expect(first.locator('.diff')).toHaveText(['Original', 'Revised']);
  await expect(check).toBeChecked();
  await host(page).evaluate((el) => {
    el.dataset.rejectPreference = 'yes';
  });
  await option('Reading speed').click();
  await expect(option('Reading speed')).not.toBeChecked();
  await expect(panel.getByRole('alert')).toHaveText(
    'Could not save display settings.',
  );
  await expect(check).toBeChecked();
});
