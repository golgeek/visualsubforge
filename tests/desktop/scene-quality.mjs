import { chooseProjectReference } from './create-project.mjs';
import { waitForIssueIndex } from './checks.mjs';
import { acceptReview } from './review.mjs';
import { commitCue, discardCue } from './editor-input.mjs';
import { chooseCommand } from './commands.mjs';
// Real media-enabled WebView/IPC workflow. Synthetic media has known cut times;
// prepared project caches exercise restoration separately from the live rescan.
import assert from 'node:assert/strict';
import { copyFile, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  time,
  identity,
  makeVideos,
  measureTimingInteraction,
  startTimingProposal,
} from './timing-fixtures.mjs';
export async function prepareSceneFixtures(root, context) {
  const { small, large } = await makeVideos(root, 'scene', [
    ['black', 1],
    ['red', 3],
    ['green', 2],
    ['blue', 2],
    ['white', 4],
  ]);
  const source =
    '\uFEFF1\r\n00:00:01,000 --> 00:00:03,000\r\n{\\i1}First é 😀\r\n\r\n2\r\n00:00:04,050 --> 00:00:06,050\r\nSecond\r\n\r\n3\r\n00:00:08,000 --> 00:00:10,000\r\n{\\k20}Timed\r\n\r\n';
  await writeFile(join(root, 'scene-small.srt'), source);
  const text =
    '{\\c&H00FFFF&}<i>This is a subtitle line with Unicode 日本語 😀.</i>\nAnother line to wrap.';
  const big = Array.from(
    { length: 10000 },
    (_, i) =>
      `${i + 1}\n${time(i * 1400 + 1350)} --> ${time(i * 1400 + 2250)}\n${text}\n`,
  ).join('\n');
  await writeFile(join(root, 'scene-large.srt'), big);
  for (const [name, path, cuts] of [
    ['small', small, [1, 4, 6, 8]],
    ['large', large, Array.from({ length: 10000 }, (_, i) => (i + 1) * 1.4)],
  ]) {
    const profile = structuredClone(context.profile);
    profile.id = `scene-desktop-${name}`;
    profile.name = `Desktop scene ${name}`;
    profile.revision = 1;
    profile.timing = { cueGapMs: 80, sceneBeforeMs: 130, sceneAfterMs: 130 };
    profile.rules.duration = {
      enabled: true,
      minimumMs: name === 'large' ? 500 : 800,
      maximumMs: 7000,
    };
    profile.rules.speed = {
      enabled: name === 'large',
      minimumRs: null,
      maximumRsExclusive: 500,
      minimumCps: null,
      maximumCps: 150,
    };
    const mediaIdentity = await identity(path);
    await writeFile(
      join(root, `scene-${name}.vsfproject`),
      JSON.stringify({
        version: 1,
        mediaPath: path,
        subtitlePath: join(root, `scene-${name}.srt`),
        mediaIdentity,
        positionSeconds: 0,
        scenes: { version: 3, mode: 'visual', cuts, identity: mediaIdentity },
        options: {
          waveformStart: 0,
          waveformSpan: 20,
          followPlayback: false,
          followSubtitle: false,
          showScenes: true,
          timing: { ...context.timing, ...profile.timing },
          quality: profile,
        },
      }),
    );
  }
  return source;
}

export async function rescanBeforeQuit({ browser, menu, invoke, until, path }) {
  const before = await readFile(path, 'utf8');
  const project = JSON.parse(before);
  assert.equal(project.scenes.version, 3);
  await menu('openProject');
  await until('restored older scene scan', () =>
    browser.$('[aria-label="Scene detection"] button').isExisting(),
  );
  const { session } = await invoke('media_action', {
    action: { kind: 'status' },
    session: 0,
  });
  const generation = await invoke('scenes_start', {
    session,
    path: project.mediaPath,
    mode: 'visual',
    detail: 'standard',
  });
  const completed = await until('finished rescan before quit', async () => {
    const view = await invoke('scenes_view', {
      generation,
      start: 0,
      end: 12,
      position: 0,
    });
    assert.equal(view.error, null);
    return (
      !view.running &&
      !view.partial &&
      !view.olderScan &&
      view.mode === 'visual' &&
      view
    );
  });
  // A local search must not replace the completed scan or its generation.
  const request = { session, sequence: 1, startUs: 0, endUs: 900_000 };
  const result = await invoke('scenes_search', { request });
  assert.deepEqual(result.request, request);
  assert.deepEqual(result.identity, project.mediaIdentity);
  assert.equal(result.videoStream, 0);
  assert.deepEqual(result.candidates, []);
  await invoke('scenes_search_cancel', { session, sequence: 2 });
  assert.equal(
    await invoke('scenes_search', {
      request: { ...request, sequence: 2 },
    }),
    null,
  );
  const after = await invoke('scenes_view', {
    generation,
    start: 0,
    end: 12,
    position: 0,
  });
  assert.deepEqual(after, completed);
  assert.equal(await readFile(path, 'utf8'), before);
  return completed.cuts;
}

export async function scanReplacedMedia(root, invoke, until) {
  const path = join(root, 'open-video.mkv');
  const replacement = join(root, 'replacement.mkv');
  await copyFile(join(root, 'scene-large.mkv'), path);
  await copyFile(join(root, 'scene-small.mkv'), replacement);
  const open = (session) =>
    invoke('media_action', {
      action: { kind: 'open', path, hardware: false },
      session,
    });
  const scan = (session) =>
    invoke('scenes_start', {
      session,
      path,
      mode: 'visual',
      detail: 'standard',
    });
  const first = await open(0);
  assert.equal(first.loaded, true);
  await rename(replacement, path);
  await assert.rejects(
    invoke('scenes_search', {
      request: {
        session: first.session,
        sequence: 1,
        startUs: 0,
        endUs: 900_000,
      },
    }),
    /reopen/i,
  );
  const rejected = await scan(first.session);
  const sceneView = (generation) =>
    invoke('scenes_view', {
      generation,
      start: 0,
      end: 12,
      position: 0,
    });
  const refused = await until('refused scan of replaced media', async () => {
    const view = await sceneView(rejected);
    return !view.running && view;
  });
  assert.match(refused.error ?? '', /reopen/i);
  assert.deepEqual(refused.cuts, []);

  const reopened = await open(first.session);
  assert.equal(reopened.loaded, true);
  assert.ok(reopened.session > first.session);
  const generation = await scan(reopened.session);
  const view = await until('completed scan of replacement', async () => {
    const view = await sceneView(generation);
    assert.equal(view.error, null);
    return !view.running && view;
  });
  assert.equal(view.partial, false);
  assert.ok(view.cuts.includes(1));
  await invoke('media_action', {
    action: { kind: 'close' },
    session: reopened.session,
  });
}

export async function sceneQuality({
  browser,
  menu,
  invoke,
  status,
  until,
  root,
  evidence,
  record,
}) {
  const context = (await invoke('quality_settings')).current;
  const source = await prepareSceneFixtures(root, context);
  const ready = () =>
    until('scene workspace ready', () =>
      browser
        .$('main')
        .getAttribute('aria-busy')
        .then((busy) => busy === 'false'),
    );
  const media = () =>
    invoke('media_action', { action: { kind: 'status' }, session: 0 });
  const quality = async (rule = null) => {
    const doc = await status(),
      state = await media();
    return invoke('quality_read', {
      request: {
        session: state.session,
        generation: doc.generation,
        revision: doc.revision,
        run: true,
        restart: false,
        offset: 0,
        limit: 200,
        metricsOffset: 0,
        metricsLimit: 0,
        selected: 1,
        rule,
        severity: null,
        draft: null,
      },
    });
  };
  const proposal = async () => {
    const doc = await status(),
      state = await media();
    const id = await startTimingProposal(invoke, until, {
      input: {
        families: { gaps: false, speed: false, shots: true },
        options: {
          priority: 'readingSpeed',
          startToleranceMs: 0,
          sceneEdges: 'inward',
        },
        scope: null,
        toggled: [],
        omitTrades: false,
      },
      session: state.session,
      generation: doc.generation,
      revision: doc.revision,
    });
    const view = await until('completed scene IPC proposal', async () => {
      const v = await invoke('timing_fix_view', {
        section: 'changes',
        id,
        offset: 0,
        limit: 100,
      });
      assert.notEqual(v.phase, 'failed', v.error);
      return v.phase === 'reviewing' && v;
    });
    return view;
  };
  await ready();
  await menu('openProject');
  await until('small scene project', async () => {
    const d = await status();
    return d.cues.length === 3 && d.cues[0].text.includes('First é');
  });
  await ready();
  let checked = await until('scene findings', async () => {
    const v = await quality();
    return v.phase === 'ready' && v.sceneCoverage === 'checked' && v;
  });
  assert.equal(checked.findingsCount, 4);
  const before = await status();
  // Actual Problems filtering and draft-protected navigation.
  if (
    !(await browser.$('[aria-label="Subtitle issues and fixes"]').isExisting())
  )
    await chooseCommand(browser, 'problems');
  await until(
    'scene Problems rows',
    async () =>
      (await browser.$$('[aria-label="Subtitle issues and fixes"] .finding'))
        .length > 0,
  );
  await browser.execute(() => {
    const s = document.querySelector('[aria-label="Issue rule"]');
    s.value = 'scene_end';
    s.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await until(
    'scene end filter',
    async () =>
      (await browser.$$('[aria-label="Subtitle issues and fixes"] .finding'))
        .length === 1,
  );
  const text = await browser.$('[aria-label="Subtitle text"]');
  await (await browser.$('[aria-label="Cue start"]')).setValue('invalid');
  await text.setValue('Preserve scene navigation draft');
  await (await browser.$('button=Cue 2 · End near shot change')).click();
  await until(
    'invalid draft blocks scene navigation',
    async () => (await text.getAttribute('aria-invalid')) === 'true',
  );
  assert.equal(await text.getValue(), 'Preserve scene navigation draft');
  assert.deepEqual(await status(), before);
  await discardCue(browser);
  await (await browser.$('[aria-label="Close review panel"]')).click();
  await chooseCommand(browser, 'snapShots');
  let dialog = await browser.$('[aria-label="Review panel"]');
  await until('scene dialog', () => dialog.isDisplayed());
  // Options automatically prepare a current read-only proposal.
  await until('scene preview rows', async () =>
    (await dialog.getText()).includes('2 changes'),
  );
  assert.equal(
    await (await dialog.$('[aria-label="Live timing review"]')).isExisting(),
    true,
  );
  assert.deepEqual(await status(), before);
  await browser.saveScreenshot(join(evidence, 'scene-preview.png'));
  await acceptReview(browser, status, until);
  await ready();
  const accepted = await status();
  assert.equal(accepted.revision, before.revision + 1);
  assert.deepEqual(
    accepted.cues.map((c) => [c.startMs, c.endMs]),
    [
      [1130, 3000],
      [4130, 5870],
      [8000, 10000],
    ],
  );
  assert.deepEqual(
    accepted.cues.map((c) => [c.id, c.text]),
    before.cues.map((c) => [c.id, c.text]),
  );
  await assert.rejects(() =>
    invoke('document_action', {
      action: { kind: 'save', path: root },
      generation: accepted.generation,
      revision: accepted.revision,
    }),
  );
  assert.deepEqual(await status(), accepted);
  await (await browser.$('button=Undo')).click();
  await ready();
  assert.deepEqual((await status()).cues, before.cues);
  await (await browser.$('button=Redo')).click();
  await ready();
  assert.deepEqual((await status()).cues, accepted.cues);
  await menu('saveAs');
  await until('saved scene copy', async () => !(await status()).dirty);
  const expected = source
    .replace('00:00:01,000', '00:00:01,130')
    .replace('00:00:04,050', '00:00:04,130')
    .replace('00:00:06,050', '00:00:05,870');
  assert.equal(await readFile(join(root, 'scene-copy.srt'), 'utf8'), expected);
  assert.equal(await readFile(join(root, 'scene-small.srt'), 'utf8'), source);
  await menu('openSubtitles');
  await chooseProjectReference(browser, 'Open without project');
  await ready();
  assert.deepEqual((await status()).cues, accepted.cues);
  const old = await proposal();
  await menu('scanScenes');
  const reviewed = await invoke('timing_fix_view', {
    section: 'changes',
    id: old.id,
    offset: 0,
    limit: 100,
  });
  assert.deepEqual(reviewed.sceneSnapshot, old.sceneSnapshot);
  assert.deepEqual(reviewed.rows, old.rows);
  checked = await until(
    'quality report from the promoted FFmpeg scan',
    async () => {
      const v = await quality();
      return (
        v.phase === 'ready' &&
        v.sceneCoverage === 'checked' &&
        v.sceneSnapshot.revision > old.sceneSnapshot.revision &&
        v
      );
    },
    60000,
  );
  assert.deepEqual((await status()).cues, accepted.cues);
  await record({
    step: 'real scene Problems navigation, preview, preserved tags, failed save, atomic Undo/Redo, exact save/reopen, retained review and promoted scan',
    beforeFindings: 4,
    changed: 2,
    skipped: 1,
    afterLiveScanFindings: checked.findingsCount,
  });
  const mediaOld = await proposal();
  await menu('openProject');
  await until(
    '10k scene project',
    async () => (await status()).cues.length === 10000,
    60000,
  );
  await ready();
  await assert.rejects(() => invoke('timing_fix_accept', { id: mediaOld.id }));
  await scenePerformance({
    browser,
    invoke,
    status,
    media,
    proposal,
    quality,
    ready,
    until,
    evidence,
    record,
  });
  await menu('closeMedia');
  await ready();
  const absent = await until('media-free scene report', async () => {
    const v = await quality();
    return v.phase === 'ready' && v.sceneCoverage === 'noMedia' && v;
  });
  assert.equal(
    absent.findings.filter((f) => f.rule.startsWith('scene_')).length,
    0,
  );
}

async function scenePerformance({
  browser,
  invoke,
  status,
  media,
  proposal,
  quality,
  ready,
  until,
  evidence,
  record,
}) {
  const baseline = await status(),
    state = await media();
  const result = {
    cues: 10000,
    cuts: 10000,
    budgetMs: 1000,
    status: 'running',
  };
  try {
    result.checking = await until('10k scene findings', async () => {
      const v = await quality('scene_start');
      return v.phase === 'ready' && v;
    });
    assert.equal(result.checking.filteredCount, 10000);
    await waitForIssueIndex(browser, until, result.checking.affectedCues);
    delete result.checking;
    // The automatic cue preview shares the timing slot. Let it finish before
    // starting the cancellation trial so it cannot replace the cancelled job
    // between the cancel acknowledgment and the exact-ID view assertion.
    await until('settled scene cue preview', () =>
      browser.execute(() => {
        const plan = document.querySelector('.issue-strip .plan');
        return (
          !!plan?.querySelector('#cue-fix-summary') ||
          plan?.textContent?.trim() === 'Review manually'
        );
      }),
    );
    result.interaction = await measureTimingInteraction(
      browser,
      until,
      {
        input: {
          families: { gaps: false, speed: false, shots: true },
          options: {
            priority: 'readingSpeed',
            startToleranceMs: 0,
            sceneEdges: 'inward',
          },
          scope: null,
          toggled: [],
          omitTrades: false,
        },
        session: state.session,
        generation: baseline.generation,
        revision: baseline.revision,
      },
      'Scene performance draft',
    );
    assert.equal(result.interaction.phase, 'cancelled');
    assert.ok(result.interaction.typingMs < 1000);
    await discardCue(browser);
    await ready();
    await chooseCommand(browser, 'snapShots');
    const dialog = await browser.$('[aria-label="Review panel"]');
    await until('10k scene dialog', () => dialog.isDisplayed());
    const began = Date.now();
    // Options automatically prepare a current read-only proposal.
    await until(
      '10k completed scene preview',
      () =>
        browser.execute(
          () =>
            document
              .querySelector('.timing-review .apply')
              ?.textContent?.trim() === 'Apply 10000 changes',
        ),
      20000,
    );
    result.previewMs = Date.now() - began;
    assert.ok(
      result.previewMs < result.budgetMs,
      'Timing preview exceeded budget',
    );
    // An automatic request may already be in flight when the user opens Timing.
    // Admit it after the visible review is ready to exercise that ordering.
    const refusal = await browser.execute(
      async (request) => {
        try {
          await window.__TAURI__.core.invoke('cue_fixes_start', request);
          return null;
        } catch (error) {
          return error;
        }
      },
      {
        session: state.session,
        generation: baseline.generation,
        revision: baseline.revision,
        cueId: baseline.cues[0].id,
        origin: 'automatic',
      },
    );
    assert.equal(refusal?.kind, 'reviewOpen');
    assert.ok(Number.isSafeInteger(refusal.waitId));
    await browser.execute((id) => {
      window.__vsfTimingSlot = 'waiting';
      void window.__TAURI__.core.invoke('timing_slot_wait', { id }).then(
        () => {
          window.__vsfTimingSlot = 'released';
        },
        (error) => {
          window.__vsfTimingSlot = String(error);
        },
      );
    }, refusal.waitId);
    assert.equal((await dialog.$$('.change')).length, 100);
    await (await dialog.$('button=Next')).click();
    await until('10k second scene page', async () =>
      (await dialog.getText()).includes('101–200 / 10000'),
    );
    await browser.saveScreenshot(join(evidence, 'scene-10000-preview.png'));
    assert.equal(
      await browser.execute(() => window.__vsfTimingSlot),
      'waiting',
    );
    // Keep both authoritative status reads inside the timed interval. Only
    // the revision is needed over WebDriver. Verify all cues below as before.
    const revisionStatus = () =>
      browser.execute(async () => {
        const { revision } = await window.__TAURI__.core.invoke(
          'document_action',
          {
            action: { kind: 'status' },
            generation: 0,
            revision: 0,
          },
        );
        return { revision };
      });
    const acceptStart = Date.now();
    await acceptReview(browser, revisionStatus, until);
    await ready();
    result.acceptanceMs = Date.now() - acceptStart;
    await until('10k review released its cue-preview wait', () =>
      browser.execute(() => window.__vsfTimingSlot === 'released'),
    );
    assert.ok(
      result.acceptanceMs < result.budgetMs,
      'Scene acceptance exceeded budget',
    );
    const changed = await status();
    assert.equal(changed.revision, baseline.revision + 1);
    assert.equal(
      changed.cues.filter((c, i) => c.startMs !== baseline.cues[i].startMs)
        .length,
      10000,
    );
    assert.deepEqual(
      changed.cues.map((c) => [c.id, c.text, c.endMs]),
      baseline.cues.map((c) => [c.id, c.text, c.endMs]),
    );
    await (await browser.$('button=Undo')).click();
    await ready();
    assert.deepEqual((await status()).cues, baseline.cues);
    const captured = await proposal();
    const before = await status();
    await browser
      .$('[aria-label="Subtitle text"]')
      .then((e) => e.setValue('Invalidate scene proposal'));
    const invalidationStart = Date.now();
    await commitCue(browser);
    await until('10k scene invalidation', async () => {
      const v = await invoke('timing_fix_view', {
        section: 'changes',
        id: captured.id,
        offset: 0,
        limit: 100,
      });
      return v.phase === 'stale' && v.rows.length === 0;
    });
    result.invalidationMs = Date.now() - invalidationStart;
    assert.ok(result.invalidationMs < 1000);
    await ready();
    await (await browser.$('button=Undo')).click();
    await ready();
    assert.equal((await status()).revision, before.revision + 2);
    assert.deepEqual((await status()).cues, baseline.cues);
    result.status = 'passed';
    await record({
      step: 'real 10000-cue scene check, review, paging, full acceptance/Undo, cancellation, interaction and invalidation',
      ...result,
    });
  } catch (error) {
    result.status = 'failed';
    result.error = String(error.stack ?? error);
    throw error;
  } finally {
    await writeFile(
      join(evidence, 'scene-performance.json'),
      JSON.stringify(result, null, 2),
    );
  }
}
