import { expect, test, type Page } from '@playwright/test';

async function owner(page: Page) {
  const path = '/tests/frontend/workspace-lifecycle/paused-seek.ts';
  await page.goto(path);
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'));
  return page.evaluateHandle(async (url) => {
    const fixture: typeof import('./paused-seek') = await import(url);
    return fixture.pausedSeek();
  }, path);
}

test('paused seek within the displayed frame settles, including with an unknown frame rate', async ({
  page,
}) => {
  const unit = await owner(page);
  for (const rate of [24, null]) {
    await unit.evaluate(async (u, nominalFrameRate) => {
      await u.poll({ nominalFrameRate });
      await u.seek(9.02);
    }, rate);
    expect(await unit.evaluate((u) => u.media.settledPosition)).toBe(9);
  }
});

test('repeated seek beyond the known duration settles on the last video frame', async ({
  page,
}) => {
  const u = await owner(page);
  await u.evaluate(async (u) => {
    await u.poll({ positionSeconds: 887.958 });
    await u.seek(890.032);
  });
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(887.958);
});

test('a far seek rejects an immediate stale echo until the new frame arrives', async ({
  page,
}) => {
  const u = await owner(page);
  await u.evaluate((u) => u.seek(1.02));
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(null);
  await u.evaluate((u) => u.poll({ positionSeconds: 1 }));
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(1);
});

test('paused seek fallback waits for continuous not-seeking replies including unchanged polls', async ({
  page,
}) => {
  const u = await owner(page);
  await u.evaluate((u) => u.seek(1.02));
  await page.clock.runFor(200);
  await u.evaluate((u) => u.poll({ positionSeconds: 1.02, seeking: true }));
  await page.clock.runFor(1000);
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(null);
  await u.evaluate((u) => u.poll({ positionSeconds: 9, seeking: false }));
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(null);
  await page.clock.runFor(200);
  await u.evaluate((u) => u.poll({}));
  await page.clock.runFor(201);
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(9);
});

test('a newer seek replaces the fallback and disposal cancels its timer', async ({
  page,
}) => {
  const u = await owner(page);
  await u.evaluate((u) => u.seek(1.02));
  await page.clock.runFor(300);
  await u.evaluate((u) => u.seek(3));
  await page.clock.runFor(101);
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(null);
  await page.clock.runFor(300);
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(9);
  await u.evaluate(async (u) => {
    await u.seek(4);
    u.media.dispose();
  });
  const atDisposal = await u.evaluate((u) => u.media.settledPosition);
  await page.clock.runFor(500);
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(atDisposal);
});

test('explicit Follow immediately follows the displayed frame while edit anchors wait for settlement', async ({
  page,
}) => {
  const u = await owner(page);
  await u.evaluate((u) => u.seek(2));
  await u.evaluate((u) => u.media.allowFollowingCurrentPosition());
  expect(await u.evaluate((u) => u.media.awaitingSeekPosition)).toBe(false);
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(null);
  await page.clock.runFor(401);
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(9);
});

test('a second far seek cannot settle on a stale displayed frame after a transient seeking position', async ({
  page,
}) => {
  const u = await owner(page);
  await u.evaluate(async (u) => {
    await u.seek(1.02);
    await u.poll({ positionSeconds: 1.02, seeking: true });
    await u.seek(60.012, { positionSeconds: 9, seeking: false });
  });
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(null);
  await u.evaluate((u) => u.poll({ positionSeconds: 60 }));
  expect(await u.evaluate((u) => u.media.settledPosition)).toBe(60);
});

test('rapid stopped clicks keep only the latest pending preview and use actual PTS', async ({
  page,
}) => {
  const url = '/tests/frontend/workspace-lifecycle/paused-seek.ts';
  await page.goto(url);
  const values = await page.evaluate(async (url) => {
    const { pointPreview }: typeof import('./paused-seek') = await import(url);
    const fixture = await pointPreview();
    const { media } = fixture;
    const first = media.placePoint(1.11);
    const replaced = media.placePoint(2.22);
    const latest = media.placePoint(3.33);
    const pending = [
      media.editCursorSeconds,
      media.displayedFrameSeconds,
      media.pending,
    ];
    fixture.release();
    const accepted = await Promise.all([first, replaced, latest]);
    const ack = media.displayedFrameSeconds;
    await fixture.poll({ displayedFrameSeconds: 3.211, positionSeconds: 3.33 });
    const result = {
      accepted,
      pending,
      ack,
      cursor: media.projectPosition,
      pts: media.displayedFrameSeconds,
      previews: fixture.actions
        .filter((action) => action.kind === 'previewPoint')
        .map((action) => action.seconds),
    };
    media.dispose();
    return result;
  }, url);
  expect(values).toEqual({
    accepted: [false, false, true],
    pending: [3.33, null, false],
    ack: null,
    cursor: 3.33,
    pts: 3.211,
    previews: [1.11, 3.33],
  });
});

test('starting playback drains an outstanding preview and supersedes its queued successor', async ({
  page,
}) => {
  const url = '/tests/frontend/workspace-lifecycle/paused-seek.ts';
  await page.goto(url);
  const result = await page.evaluate(async (url) => {
    const { pointPreview }: typeof import('./paused-seek') = await import(url);
    const fixture = await pointPreview();
    const { media } = fixture;
    void media.placePoint(1);
    void media.placePoint(2);
    const play = media.command({
      kind: 'startRun',
      start: media.editCursorSeconds,
      end: null,
      audition: 'whole',
      looping: false,
    });
    fixture.release();
    await play;
    await media.placePoint(4);
    await fixture.poll({
      runState: 'paused',
      paused: true,
      positionSeconds: 2.75,
      displayedFrameSeconds: 2.68,
    });
    await media.placePoint(5);
    const result = {
      actions: fixture.actions.map((action) => action.kind),
      edit: media.editCursorSeconds,
      resume: media.settledPosition,
      pts: media.displayedFrameSeconds,
    };
    media.dispose();
    return result;
  }, url);
  expect(result).toEqual({
    actions: ['status', 'previewPoint', 'startRun', 'status'],
    edit: 5,
    resume: 2.75,
    pts: 2.68,
  });
});

test('a frame step adopts the observed VFR timestamp after ACK, and a later point supersedes it', async ({
  page,
}) => {
  const url = '/tests/frontend/workspace-lifecycle/paused-seek.ts';
  await page.goto(url);
  const values = await page.evaluate(async (url) => {
    const { pointPreview }: typeof import('./paused-seek') = await import(url);
    const u = await pointPreview();
    await u.poll({
      framePreviewAvailable: true,
      videoStream: 0,
      displayedFrameSeconds: 1,
      positionSeconds: 1,
      nominalFrameRate: 60,
    });
    await u.media.command({ kind: 'step', backwards: false });
    const ack = [
      u.media.editCursorSeconds,
      u.media.displayedFrameSeconds,
      u.media.settledPosition,
    ];
    await u.poll({ displayedFrameSeconds: null, seeking: true });
    await u.poll({
      displayedFrameSeconds: null,
      seeking: false,
      positionSeconds: 1.15,
    });
    const transit = u.media.editCursorSeconds;
    await u.poll({
      displayedFrameSeconds: 1.131,
      positionSeconds: 1.15,
      seeking: false,
    });
    const step = [
      u.media.editCursorSeconds,
      u.media.displayedFrameSeconds,
      u.media.settledPosition,
    ];
    await u.media.command({ kind: 'step', backwards: true });
    const point = u.media.placePoint(2.361);
    u.release();
    await point;
    await u.poll({ displayedFrameSeconds: 2.294, positionSeconds: 2.361 });
    const last = [u.media.editCursorSeconds, u.media.displayedFrameSeconds];
    u.media.dispose();
    return { ack, transit, step, last };
  }, url);
  expect(values).toEqual({
    ack: [0, null, null],
    transit: 0,
    step: [1.131, 1.131, 1.15],
    last: [2.361, 2.294],
  });
});

for (const runtime of ['patched video', 'system player'] as const) {
  test(`a slow frame step adopts the settled result on the ${runtime}`, async ({
    page,
  }) => {
    const u = await owner(page);
    await u.evaluate(async (u, patched) => {
      await u.poll({ framePreviewAvailable: patched, videoStream: 0 });
      await u.media.command({ kind: 'step', backwards: true });
      await u.poll({ seeking: true });
    }, runtime === 'patched video');
    await page.clock.runFor(900);
    await u.evaluate((u) => u.poll({ seeking: true }));
    expect(await u.evaluate((u) => u.media.editCursorSeconds)).toBe(0);
    await u.evaluate(
      (u, patched) =>
        u.poll({
          seeking: false,
          displayedFrameSeconds: patched ? 8.913 : null,
          positionSeconds: 8.94,
        }),
      runtime === 'patched video',
    );
    expect(await u.evaluate((u) => u.media.editCursorSeconds)).toBe(
      runtime === 'patched video' ? 8.913 : 8.94,
    );
  });
}

test('seeking or resuming playback restarts the frame-step quiet window', async ({
  page,
}) => {
  const u = await owner(page);
  await u.evaluate(async (u) => {
    await u.poll({ framePreviewAvailable: true, videoStream: 0 });
    await u.media.command({ kind: 'step', backwards: true });
    await u.poll({});
  });
  for (const busy of [{ seeking: true }, { paused: false }]) {
    await page.clock.runFor(300);
    await u.evaluate((u, busy) => u.poll(busy), busy);
    await page.clock.runFor(150);
    await u.evaluate((u) => u.poll({ seeking: false, paused: true }));
  }
  await u.evaluate((u) => u.poll({ displayedFrameSeconds: 8.913 }));
  expect(await u.evaluate((u) => u.media.editCursorSeconds)).toBe(8.913);
});

for (const scenario of [
  'advanced audio',
  'stationary audio',
  'video at EOF',
  'seeking video',
] as const) {
  test(`patched frame step stops publishing unchanged status for ${scenario}`, async ({
    page,
  }) => {
    const u = await owner(page);
    await u.evaluate(async (u, scenario) => {
      await u.poll({
        framePreviewAvailable: true,
        videoStream: scenario.includes('video') ? 0 : null,
        ...(scenario === 'video at EOF' && {
          positionSeconds: u.media.status.durationSeconds,
        }),
      });
      await u.media.command({ kind: 'step', backwards: false });
      if (scenario === 'advanced audio') await u.poll({ positionSeconds: 9.1 });
      else if (scenario === 'seeking video')
        await u.poll({ positionSeconds: 9.1, seeking: true });
    }, scenario);
    if (scenario !== 'advanced audio') {
      const busy = scenario === 'seeking video';
      // A late first settled poll starts its own quiet window.
      if (!busy) await page.clock.runFor(450);
      await u.evaluate((u) => u.poll({}));
      await page.clock.runFor(busy ? 4999 : 399);
      expect(
        await u.evaluate(async (u) => {
          await u.poll({});
          const before = u.media.status;
          await u.poll({});
          return u.media.status !== before;
        }),
      ).toBe(true);
      await page.clock.runFor(1);
      await u.evaluate((u) => u.poll({}));
    }
    const result = await u.evaluate(async (u) => {
      let publications = 0;
      for (let i = 0; i < 5; i++) {
        const before = u.media.status;
        await u.poll({});
        if (u.media.status !== before) publications++;
      }
      u.media.dispose();
      return { cursor: u.media.editCursorSeconds, publications };
    });
    expect(result).toEqual({
      cursor: scenario === 'advanced audio' ? 9.1 : 0,
      publications: 0,
    });
  });
}

test('system mpv delayed steps adopt the advanced clock and Play starts there', async ({
  page,
}) => {
  await page.goto('/tests/frontend/cue-editor/?groupMenu&systemMpv');
  const host = page.locator('#test');
  await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
  const command = (detail: string) =>
    host.evaluate(
      (node, action) =>
        node.dispatchEvent(
          new CustomEvent('fixture-native-clipboard', { detail: action }),
        ),
      detail,
    );
  await command('diagnostics');
  const diagnostics = page.getByRole('complementary', {
    name: 'Playback diagnostics',
  });
  let previous = '0.000';
  for (const cursor of ['2.100', '2.200', '2.300', '2.400', '2.500']) {
    await command('nextFrame');
    await expect(diagnostics).toContainText('Edit cursor ' + cursor + ' s');
    await expect(host).toHaveAttribute('data-intermediate-cursor', previous);
    previous = cursor;
  }
  await page.getByRole('button', { name: 'Play', exact: true }).click();
  await expect(host).toHaveAttribute('data-start-run', '2.5');
});

test('system mpv steps from the drained preview clock and ignores the intermediate poll', async ({
  page,
}) => {
  await page.clock.install();
  await page.goto('/tests/frontend/cue-editor/?groupMenu&systemMpv');
  const host = page.locator('#test');
  await expect(host).toHaveAttribute('data-midpoint-enabled', 'true');
  const command = (detail: string) =>
    host.evaluate(
      (node, action) =>
        node.dispatchEvent(
          new CustomEvent('fixture-native-clipboard', { detail: action }),
        ),
      detail,
    );
  await command('diagnostics');
  await host.evaluate((node) => (node.dataset.hold = 'previewPoint'));
  const canvas = page.getByLabel(/^Audio waveform:/);
  await canvas.evaluate((el) => {
    el.style.width = '1000px';
  });
  await canvas.click({ position: { x: 133, y: 10 }, modifiers: ['Alt'] });
  await expect(host).toHaveAttribute('data-held-preview', /.+/);
  const point = Number(await host.getAttribute('data-held-preview'));
  const previewClock = Math.ceil(point * 10) / 10;
  expect(previewClock).not.toBe(point);
  expect(previewClock).not.toBe(2);
  await command('nextFrame');
  await expect(page.locator('main')).toHaveAttribute('aria-busy', 'true');
  // Time spent waiting for the old preview must not consume the step's window.
  await page.clock.fastForward(500);
  await host.dispatchEvent('release-previewPoint');
  await expect(host).toHaveAttribute(
    'data-intermediate-cursor',
    point.toFixed(3),
  );
  await expect(
    page.getByRole('complementary', { name: 'Playback diagnostics' }),
  ).toContainText('Edit cursor ' + (previewClock + 0.1).toFixed(3) + ' s');
});
