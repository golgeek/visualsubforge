import { expect, test, type Page } from '@playwright/test';

// Run the same production-component harnesses that contributors can open by URL.
// Their visible results are the contract; no access to component internals or IPC.
async function verifyChecks(
  page: Page,
  load: () => Promise<unknown>,
  timeout = 45_000,
) {
  const errors: string[] = [];
  const onError = (error: Error) => errors.push(error.message);
  page.on('pageerror', onError);
  try {
    await load();
    const summary = page.getByText(/^PASS: all \d+ /);
    const failures = page.getByText(/^FAIL:/);
    await expect(summary.or(failures).first()).toBeVisible({ timeout });
    expect(await failures.allTextContents(), 'Harness failure').toEqual([]);
    expect(errors, 'Unhandled page errors').toEqual([]);
    const text = await summary.innerText();
    const count = Number(/^PASS: all (\d+) /.exec(text)?.[1]);
    expect(count, 'Harness must execute checks').toBeGreaterThan(0);
    await expect(page.locator('li').filter({ hasText: /^PASS:/ })).toHaveCount(
      count,
      { timeout },
    );
    return { summary: text, rows: await page.locator('li').allTextContents() };
  } finally {
    page.off('pageerror', onError);
  }
}

test('extraction locks Cancel and Escape while acceptance is pending', async ({
  page,
}) => {
  await verifyChecks(page, async () => {
    await page.goto('/tests/frontend/extraction/?delayAcceptance');
    const dialog = page.getByRole('dialog', {
      name: 'Open Subtitles from Video',
    });
    const cancel = dialog.getByRole('button', { name: 'Cancel' });
    const stage = page.locator('#test');
    await expect(stage).toHaveAttribute('data-stage', 'ready');
    await expect(cancel).toBeEnabled();
    const bounds = await cancel.boundingBox();
    for (const [release, next] of [
      ['ready', 'accept'],
      ['accept', 'committed'],
    ] as const) {
      await page.evaluate(
        (name) => window.dispatchEvent(new Event(name)),
        release,
      );
      await expect(stage).toHaveAttribute('data-stage', next);
      await expect(dialog.getByRole('status')).toHaveText('Opening subtitles…');
      await expect(cancel).toBeDisabled();
      expect(await cancel.boundingBox()).toEqual(bounds);
      await cancel.evaluate((button: HTMLButtonElement) => button.click());
      await page.keyboard.press('Escape');
      await expect(dialog).toBeVisible();
    }
    await page.evaluate(() => window.dispatchEvent(new Event('committed')));
  });
});

test('workflow: recovery in a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 520, height: 720 });
  await verifyChecks(page, () => page.goto('/tests/frontend/recovery/'));
});

for (const name of [
  'version-comparison',
  'projects',
  'legacy-import',
  'recovery',
  'fast-editing',
  'new-subtitles',
  'extraction',
  'magnetic-timing',
  'scenes',
  'cue-timing',
  'waveform-selection',
  'timeline-overview',
  'arrange-panels',
  'workspace-lifecycle',
  'timing-modal',
  'feature-modal',
  'edit-reconciliation',
  'auto-commit',
  'cue-editor',
  'resync',
  'quality-settings',
  'settings-live',
  'appearance',
  'start-screen',
  'recent-work',
  'window-chrome',
  'quality-checking',
  'gap-review',
  'live-review',
  'scene-quality',
  'duration-quality',
  'statistics',
  'text-editing',
  'ass-documents',
  'style-authoring',
  'font-authoring',
  'plugins',
  'conversion',
  'batch-timing',
  'theme',
  'copy-noise',
  'action-discovery',
  'layout-presets',
  'cue-columns',
]) {
  test(`workflow: ${name}`, async ({ page }, info) => {
    const result = await verifyChecks(page, async () => {
      await page.goto(`/tests/frontend/${name}/`);
      if (name === 'arrange-panels') {
        await expect(page.locator('[data-awaiting-drag="true"]')).toBeVisible();
        const source = await page.locator('[data-panel="video"]').boundingBox();
        const target = await page
          .locator('[data-panel="waveform"]')
          .boundingBox();
        expect(source).not.toBeNull();
        expect(target).not.toBeNull();
        await page.mouse.move(
          source!.x + source!.width / 2,
          source!.y + source!.height / 2,
        );
        await page.mouse.down();
        await page.mouse.move(
          target!.x + target!.width / 2,
          target!.y + target!.height / 2,
          { steps: 10 },
        );
        await page.mouse.up();
      }
    });
    await info.attach('harness-results', {
      body: [result.summary, ...result.rows].join('\n'),
      contentType: 'text/plain',
    });
    console.log(`${name}: ${result.summary}`);
  });
}

// Outer window sizes lose native title/menu/border space. Use the smallest
// observed hosted client height and Windows client width at each target size.
for (const [width, height, rows] of [
  [1084, 656, 4],
  [1424, 836, 8],
] as const) {
  test(`layout capacity with native chrome: ${width}x${height}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height });
    await verifyChecks(page, () =>
      page.goto(`/tests/frontend/layout-presets/?capacity=${rows}`),
    );
  });
}

test('projects waits for delayed workspace listener registration', async ({
  page,
}) => {
  await verifyChecks(page, async () => {
    await page.goto('/tests/frontend/projects/?delayListener');
    await expect(page.locator('body')).toHaveAttribute(
      'data-workspace-listener',
      'waiting',
    );
    // Document/menu readiness can precede listener registration. Hold the
    // modeled IPC response until Start is usable, without a sleep.
    // The empty workspace stays mounted but inert; New subtitles owns Create.
    await expect(
      page.getByRole('button', { name: 'New subtitles', exact: true }),
    ).toBeEnabled();
    await page.evaluate(() =>
      window.dispatchEvent(new Event('vsf-test-release-listener')),
    );
  });
});

test('projects remain ready after scene completion replaces the restore notice', async ({
  page,
}) => {
  await verifyChecks(page, () =>
    page.goto('/tests/frontend/projects/?observeAfterSceneCompletion'),
  );
});

// Negative controls prove a green runner requires real, complete passing rows.
test('runner rejects a FAIL row despite a passing heading', async ({
  page,
}) => {
  await expect(
    verifyChecks(page, () =>
      page.setContent('<h1>PASS: all 1 checks</h1><li>FAIL: assertion</li>'),
    ),
  ).rejects.toThrow('Harness failure');
});

test('runner rejects an uncaught page error', async ({ page }) => {
  await expect(
    verifyChecks(page, () =>
      page.setContent(
        '<script>throw new Error("control error")</script><h1>PASS: all 1 checks</h1><li>PASS: row</li>',
      ),
    ),
  ).rejects.toThrow('Unhandled page errors');
});

test('runner rejects incomplete or empty results', async ({ page }) => {
  await expect(
    verifyChecks(page, () => page.setContent('<h1>Running…</h1>'), 50),
  ).rejects.toThrow();
  await expect(
    verifyChecks(page, () => page.setContent('<h1>PASS: all 0 checks</h1>')),
  ).rejects.toThrow('Harness must execute checks');
});

test('runner rejects a heading that overcounts passing rows', async ({
  page,
}) => {
  await expect(
    verifyChecks(
      page,
      () => page.setContent('<h1>PASS: all 2 checks</h1><li>PASS: row</li>'),
      50,
    ),
  ).rejects.toThrow();
});
