import { localeText } from './locale-cases';
import { test, expect } from '@playwright/test';

test('Issues inspects cut evidence, applies a prepared cue fix after a status refresh, follows the next finding and restores with Undo', async ({
  page,
}) => {
  await page.goto(
    '/tests/frontend/cue-editor/?inspector&noMedia&clipboardError=outcomeUnknown',
  );
  const panel = page.getByLabel('Subtitle issues and fixes', { exact: true });
  const scene = panel.getByRole('button', {
    name: 'Cue 9 · Start near shot change',
  });
  const spelling = panel.getByRole('button', { name: 'Cue 10 · Spelling' });
  await expect(panel.getByRole('status')).toHaveText('3 findings');
  await expect(
    panel.getByText('2 affected cues', { exact: true }),
  ).toBeVisible();
  await scene.click();
  const t = localeText('en').getFixedT(null, 'findings');
  await expect(scene.locator('..')).toContainText(
    t('cutStart', { time: '00:02:18,125' }),
  );
  await expect(scene.locator('..')).toContainText(t('checkedCuts'));
  await expect(scene.locator('..')).toContainText(
    t('sceneWindow', { left: '137995', right: '138255' }),
  );
  await expect(
    panel.getByRole('button', { name: 'Review cue timing…' }),
  ).toBeEnabled();
  const fix = panel.getByRole('button', { name: 'Fix cue · 1 issue group' });
  await expect(fix).toBeEnabled();
  await expect(scene.locator('..')).toContainText('Start 255 ms later');
  // Recovering a lost Copy reply reads status at the same document revision.
  await page
    .locator('#test')
    .evaluate((el) =>
      el.dispatchEvent(
        new CustomEvent('fixture-native-action', { detail: 'copyCues' }),
      ),
    );
  await expect(page.locator('footer')).toContainText('Document refreshed');
  await fix.click();
  await expect(scene).toHaveCount(0);
  await expect(spelling).toBeFocused();
  await expect(panel.getByRole('status')).toHaveText('2 findings');
  await expect(
    panel.getByText('1 affected cue', { exact: true }),
  ).toBeVisible();
  await expect(
    panel.getByRole('button', { name: 'Suggestions' }),
  ).toBeEnabled();
  await expect(panel.getByText(t('protectedText'))).toBeVisible();
  await expect(
    panel.getByRole('button', { name: 'Review correction' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect(scene).toBeVisible();
  await expect(panel.getByRole('status')).toHaveText('3 findings');
});

test('inspecting a finding reveals its cue and preserves a paused range loop and edit cursor', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto('/tests/frontend/cue-editor/?inspector&assAudition');
  const host = page.locator('#test');
  const panel = page.getByLabel('Subtitle issues and fixes', { exact: true });
  const finding = panel.getByRole('button', {
    name: 'Cue 9 · Start near shot change',
  });
  await expect(finding).toBeVisible();
  await page.locator('[data-cue-id="2"]').dblclick();
  const range = 'Range 15.000–16.600 s · Cue-bound';
  await expect(page.locator('footer')).toContainText(range);
  await page.getByRole('button', { name: 'Loop range' }).click();
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect(host).toHaveAttribute('data-run', 'paused');

  const diagnostics = page.getByLabel('Playback diagnostics');
  const openDiagnostics = () =>
    host.evaluate((el) =>
      el.dispatchEvent(
        new CustomEvent('fixture-native-action', { detail: 'diagnostics' }),
      ),
    );
  await openDiagnostics();
  const cursor = 'Edit cursor 15.000 s · Transport paused';
  await expect(diagnostics).toContainText(cursor);
  await diagnostics.getByRole('button', { name: 'Close diagnostics' }).click();

  const row = page.locator('[data-cue-id="9"]');
  await page.locator('.cue-list').evaluate((list) => {
    list.style.maxHeight = '80px';
    list.scrollTop = 0;
  });
  await expect(row).not.toBeInViewport();
  const seeks = await host.getAttribute('data-seek-count');
  expect(seeks).toBeTruthy();
  const retargets = await host.getAttribute('data-retargets');
  await finding.click();
  await expect(page.getByLabel('Subtitle text', { exact: true })).toHaveValue(
    'Cue 9',
  );
  await expect(row).toBeInViewport();
  await expect(finding).toBeFocused();
  await expect(page.locator('footer')).toContainText(range);
  await expect(
    page.getByRole('button', { name: 'Clear loop' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await openDiagnostics();
  await expect(diagnostics).toContainText(cursor);
  expect(await host.getAttribute('data-seek-count')).toBe(seeks);
  expect(await host.getAttribute('data-retargets')).toBe(retargets);
});

test('editor Fix N keeps the current cue and text focus after the Issues recheck', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?inspector&noMedia');
  const panel = page.getByLabel('Subtitle issues and fixes', { exact: true });
  await expect(panel.getByRole('status')).toHaveText('3 findings');
  await panel
    .getByRole('button', { name: 'Cue 9 · Start near shot change' })
    .click();
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await editor.click();
  await page
    .locator('.issue-strip')
    .getByRole('button', { name: /^Fix \d/ })
    .click();
  await expect(panel.getByRole('status')).toHaveText('2 findings');
  await expect(editor).toHaveValue('Cue 9');
  await expect(editor).toBeFocused();
});

test('Back restores the filtered page, exact finding, inspected cue and scroll position', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto(
    '/tests/frontend/scene-quality/?policy&scroll&navigation=0&issueBack',
  );
  const dock = page.getByRole('complementary', { name: 'Review panel' });
  const back = dock.getByRole('button', { name: 'Back to Issues' });
  await expect(
    dock.getByRole('button', { name: 'Apply 160 changes' }),
  ).toBeEnabled();
  await back.click();
  const panel = dock.getByLabel('Subtitle issues and fixes');
  const severity = panel.getByLabel('Issue severity');
  await severity.selectOption('violation');
  await expect(
    panel.getByText('160 matching findings · 159 cues'),
  ).toBeVisible();
  await panel.getByRole('button', { name: 'Next page' }).click();
  const row = panel.getByRole('button', {
    name: 'Cue 135 · End near shot change',
  });
  await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
  await row.click();
  await expect(row).toBeFocused();
  const offset = () =>
    row.evaluate(
      (el) =>
        el.getBoundingClientRect().top -
        el.closest('.findings')!.getBoundingClientRect().top,
    );
  const before = await offset();
  await panel.getByRole('button', { name: 'Review timing fixes…' }).click();
  await dock.getByRole('button', { name: 'Go to cue 33', exact: true }).click();
  await expect(page.getByLabel('Subtitle text')).toHaveValue('Cue 33');
  await back.click();
  await expect(page.getByLabel('Subtitle text')).toHaveValue('Cue 135');
  await expect(row).toBeFocused();
  await expect(severity).toHaveValue('violation');
  await expect(panel.getByText('101–160 of 160')).toBeAttached();
  expect(Math.abs((await offset()) - before)).toBeLessThanOrEqual(1);
});

test('an editor draft and its focus survive a late post-fix diagnostic reply', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?inspector&noMedia');
  const panel = page.getByLabel('Subtitle issues and fixes', { exact: true });
  const scene = panel.getByRole('button', {
    name: 'Cue 9 · Start near shot change',
  });
  await scene.click();
  const host = page.locator('#test');
  await host.evaluate((el) => {
    el.dataset.holdRecheck = 'true';
  });
  await panel.getByRole('button', { name: 'Fix cue · 1 issue group' }).click();
  await expect(host).toHaveAttribute('data-rechecking', 'true');
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await editor.fill('Continue editing cue nine');
  await host.dispatchEvent('release-recheck');
  await expect(scene).toHaveCount(0);
  await expect(editor).toBeFocused();
  await expect(editor).toHaveValue('Continue editing cue nine');
});

test('native cue navigation cancels a pending post-repair follow', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?inspector&noMedia');
  const panel = page.getByLabel('Subtitle issues and fixes', { exact: true });
  await panel
    .getByRole('button', { name: 'Cue 9 · Start near shot change' })
    .click();
  const host = page.locator('#test');
  await host.evaluate((el) => {
    el.dataset.holdRecheck = 'true';
  });
  await panel.getByRole('button', { name: 'Fix cue · 1 issue group' }).click();
  await expect(host).toHaveAttribute('data-rechecking', 'true');
  await host.evaluate((el) =>
    el.dispatchEvent(
      new CustomEvent('fixture-native-action', { detail: 'previousCue' }),
    ),
  );
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await expect(editor).toHaveValue('Cue 8');
  const focus = await page.evaluateHandle(() => document.activeElement);
  await host.dispatchEvent('release-recheck');
  await expect(panel.getByRole('status')).toHaveText('2 findings');
  await expect(editor).toHaveValue('Cue 8');
  expect(await focus.evaluate((el) => el === document.activeElement)).toBe(
    true,
  );
});

test('playback cue following takes precedence over a delayed repair recheck', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?inspector&playing');
  const panel = page.getByLabel('Subtitle issues and fixes', { exact: true });
  await panel
    .getByRole('button', { name: 'Cue 9 · Start near shot change' })
    .click();
  // Resume follow inside the repairable cue, then move playback during the recheck.
  const host = page.locator('#test');
  await host.evaluate((el) => (el.dataset.settled = '138.5'));
  await expect(host).toHaveAttribute('data-observed', '138.5');
  await page.getByRole('button', { name: 'Jump to playhead' }).click();
  await expect(page.getByLabel('Subtitle text')).toHaveValue('Cue 9');
  await host.evaluate((el) => {
    el.dataset.holdRecheck = 'true';
  });
  await panel.getByRole('button', { name: 'Fix cue · 1 issue group' }).click();
  await expect(host).toHaveAttribute('data-rechecking', 'true');
  await host.evaluate((el) => {
    el.dataset.settled = '15.5';
  });
  const editor = page.getByLabel('Subtitle text', { exact: true });
  await expect(editor).toHaveValue('Cue 2');
  await host.dispatchEvent('release-recheck');
  await expect(panel.getByRole('status')).toHaveText('2 findings');
  await expect(editor).toHaveValue('Cue 2');
  await expect(
    panel.getByRole('button', { name: 'Cue 10 · Spelling' }),
  ).not.toBeFocused();
});

for (const [origin, next, pageRange] of [
  [135, 136, '101–159 of 159'],
  [160, 1, '1–100 of 160'],
] as const) {
  test(`current-cue Apply from cue ${origin} finds cue ${next} across issue pages`, async ({
    page,
  }) => {
    await page.goto(
      '/tests/frontend/scene-quality/?policy&scroll&navigation=0&issueBack',
    );
    const dock = page.getByRole('complementary', { name: 'Review panel' });
    await dock
      .getByRole('navigation', { name: 'Timing proposal pages' })
      .getByRole('button', { name: 'Next' })
      .click();
    await dock
      .getByRole('button', { name: 'Go to cue ' + origin, exact: true })
      .click();
    await expect(page.getByLabel('Subtitle text')).toHaveValue('Cue ' + origin);
    await dock.getByLabel('Review scope').selectOption('current');
    await dock
      .getByRole('button', { name: 'Apply 1 change', exact: true })
      .click();
    const panel = dock.getByLabel('Subtitle issues and fixes');
    await expect(
      panel.getByRole('button', { name: new RegExp('^Cue ' + next + ' ·') }),
    ).toBeFocused();
    await expect(panel.getByText(pageRange)).toBeAttached();
    await expect(page.getByLabel('Subtitle text')).toHaveValue('Cue ' + next);
  });
}
