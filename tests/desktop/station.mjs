// Real native playback, production editor dialogs and synthetic media only.
import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { copyFile, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { previewAcknowledged } from './preview-acknowledgement.mjs';

const run = promisify(execFile);

// The existing Pulse helper selects exactly one stream by editor PID.
// Save the signal even when a playback assertion fails.
async function monitor(pid, evidence, until, playback) {
  const helper = process.env.VSF_PROCESS_AUDIO_CAPTURE;
  if (!helper || process.platform !== 'linux') return playback();
  const captureAudio = () =>
    observe(
      helper,
      [String(pid), '25', join(evidence, 'station.f32')],
      'audio',
      evidence,
      until,
      playback,
    );
  if (
    process.env.GITHUB_ACTIONS !== 'true' ||
    process.env.VSF_STATION_XVFB !== '1'
  )
    return captureAudio();
  return observe(
    '/usr/bin/python3',
    ['tests/native/station/watch_picture.py', evidence],
    'picture',
    evidence,
    until,
    captureAudio,
  );
}

async function observe(helper, args, name, evidence, until, playback) {
  const child = spawn(helper, args, { stdio: ['ignore', 'pipe', 'pipe'] });
  let log = '';
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (data) => {
      log += data;
    });
  const exit = new Promise((resolve, reject) => {
    child.once('error', reject);
    child.once('close', (code) => resolve(code));
  });
  void exit.catch(() => {});
  try {
    await until(
      'station ' + name + ' monitor',
      () => {
        assert.equal(child.exitCode, null, log);
        return log.includes('READY ');
      },
      8000,
    );
    await playback();
  } finally {
    child.kill('SIGTERM');
    const code = await exit;
    await writeFile(join(evidence, 'station-' + name + '.log'), log);
    assert.equal(code, 0, log);
  }
}

// Serialized into the WebView by WebDriver. As in live-playback.mjs, keep
// sampling and stopping in the same turn as playback. A driver round trip
// during a busy software draw can otherwise outlast the entire phrase.
export async function observeLyricLoop(session, action) {
  const invoke = (action, target = session) =>
    window.__TAURI__.core.invoke('media_action', { session: target, action });
  const samples = [];
  let late = false;
  let wrapped = false;
  await invoke(action);
  try {
    const deadline = performance.now() + 12000;
    while (performance.now() < deadline) {
      const m = await invoke({ kind: 'status' }, 0);
      if (m.error !== null || m.session !== session)
        return { samples, failure: m.error || 'Unexpected media session' };
      const t = m.positionSeconds;
      if (!m.seeking && !m.paused && t !== null) {
        samples.push(t);
        if (m.loopActive !== true)
          return { samples, failure: 'Lyric loop inactive during playback' };
        if (t > 14.5 && t <= 15.05) late = true;
        if (late && t >= 12.95 && t < 13.5) wrapped = true;
        // Leave time for stopRun after the second attack at 13.5 s.
        if (wrapped && t >= 13.8 && t < 15) return { samples };
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    return { samples, failure: 'Lyric loop did not return to first syllable' };
  } finally {
    await invoke({ kind: 'stopRun' });
  }
}

// The Linux submission counter advances for both an initial frame and a
// paused redraw. Wait at the same timestamp until the native surface is
// quiet. WebKit animation frames alone cannot establish that GTK painted it.
export function pausedSurface(before, frame) {
  let last = null;
  let consecutive = 0;
  return (media) => {
    if (
      !media ||
      media.renderedFrames <= before ||
      (media.framePreviewAvailable &&
        (media.displayedFrameSeconds === null ||
          Math.round(media.displayedFrameSeconds * 60) !== frame))
    ) {
      consecutive = 0;
      return false;
    }
    consecutive = last === media.renderedFrames ? consecutive + 1 : 1;
    last = media.renderedFrames;
    return consecutive >= 3;
  };
}

export async function stationWorkflow({
  restart,
  root,
  evidence,
  menu,
  invoke,
  status,
  until,
  record,
  documentIs,
  binary,
}) {
  const video = join(root, 'station.mkv');
  const source = join(root, 'signs.ass');
  await copyFile(resolve('test-results/station/station.mkv'), video);
  const bytes = await readFile(resolve('tests/fixtures/subtitles/station.ass'));
  await writeFile(source, bytes, { flag: 'wx' });
  const { browser, pid } = await restart([
    { kind: 'media', path: video },
    { kind: 'subtitles', path: source },
  ]);
  const report = {
    scope:
      'Synthetic station, VSF native player. Status times are sampled clocks, not speaker or display latency.',
    platform: process.platform,
    revision: process.env.GITHUB_SHA,
    captures: [],
    loop: [],
    focus: [],
  };
  const save = () =>
    writeFile(
      join(evidence, 'station.json'),
      JSON.stringify(report, null, 2) + '\n',
    );
  const state = () =>
    invoke('media_action', { session: 0, action: { kind: 'status' } });
  await menu('openMedia');
  const opened = await until('station media', async () => {
    const m = await state();
    assert.equal(m.error, null);
    return (
      m.loaded &&
      m.audioTrack !== null &&
      m.videoStream !== null &&
      m.paused &&
      m
    );
  });
  const session = opened.session;
  const act = (action) => invoke('media_action', { session, action });
  if (process.env.VSF_EXPECT_MPV) {
    await run(
      'python3',
      [
        'scripts/record-native-runtime.py',
        '--pid',
        String(pid),
        '--expect',
        binary,
        '--expect',
        resolve(process.env.VSF_EXPECT_MPV),
        '--output',
        join(evidence, 'station-runtime.json'),
      ],
      { timeout: 60000 },
    );
  }
  const visible = (label, selector) =>
    until(label, () =>
      browser.execute((s) => !!document.querySelector(s), selector),
    );
  const idle = () => visible('workspace ready', 'main[aria-busy=false]');
  const shot = async (label) => {
    await browser.execute(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        ),
    );
    // A WebKit snapshot alone may omit the sibling GL surface. Only capture
    // the root of the isolated, synthetic CI display, never a user's desktop.
    if (
      process.env.GITHUB_ACTIONS === 'true' &&
      process.env.VSF_STATION_XVFB === '1'
    ) {
      await run(
        'ffmpeg',
        [
          '-v',
          'error',
          '-nostdin',
          '-f',
          'x11grab',
          '-video_size',
          '1440x900',
          '-draw_mouse',
          '0',
          '-i',
          process.env.DISPLAY,
          '-frames:v',
          '1',
          join(evidence, label + '-x11.png'),
        ],
        { timeout: 10000 },
      );
    } else await browser.saveScreenshot(join(evidence, label + '-webview.png'));
  };
  async function capture(label, frame) {
    const doc = await status();
    const seconds = frame / 60;
    // Exact image comparisons use the sign and the overlapping dialogue.
    const settled =
      process.platform === 'linux' && (frame === 30 || frame === 177)
        ? pausedSurface((await state()).renderedFrames, frame)
        : () => true;
    await act({ kind: 'seek', seconds });
    const media = await until(label, async () => {
      const m = await state();
      assert.equal(m.error, null);
      assert.equal(m.subtitlePreviewError, null);
      const ready =
        m.paused &&
        previewAcknowledged(m, session, doc) &&
        m.positionSeconds !== null &&
        Math.abs(m.positionSeconds - seconds) < 1 / 60;
      return settled(ready ? m : null) && ready && m;
    });
    await idle();
    await shot(label);
    report.captures.push({
      label,
      frame,
      revision: doc.revision,
      errorMs: (media.positionSeconds - seconds) * 1000,
      media,
    });
    await save();
  }
  await idle();
  await menu('openSubtitles');
  const original = await documentIs(
    'station script',
    (d) => d.format?.name === 'ass' && d.cues.length === 6,
  );
  await idle();
  const cueId = original.cues[0].id;
  await capture('minimum', 30);
  await browser.setWindowSize(1400, 880);
  await capture('baseline', 30);
  const click = async (selector) => {
    await visible(selector, selector + ':not(:disabled)');
    await browser.execute((s) => document.querySelector(s).click(), selector);
  };
  const close = async (label, apply) => {
    await click(
      'dialog[open] footer ' + (apply ? 'button.apply' : 'button:first-child'),
    );
    await until(label, () =>
      browser.execute(() => !document.querySelector('dialog[open]')),
    );
    await idle();
    report.focus.push({
      label,
      target: await browser.execute(() => ({
        element: document.activeElement?.tagName,
        classes: document.activeElement?.className,
        inEditor: !!document.activeElement?.closest('.editor'),
      })),
    });
    await save();
    assert.ok(report.focus.at(-1).target.inEditor, label);
  };
  await browser.execute(() => {
    const text = document.querySelector('.editor textarea');
    if (!text.value.includes('West Gate'))
      throw new Error('Station sign not selected');
    text.focus();
    text.setSelectionRange(
      text.value.indexOf('West'),
      text.value.indexOf('West') + 4,
    );
    const button = [...document.querySelectorAll('.editor button')].find(
      (b) => b.textContent.trim() === 'Format selection…',
    );
    button.click();
  });
  await visible(
    'selection inspected',
    'dialog[open] .controls select:not(:disabled)',
  );
  await browser.execute(() => {
    const property = document.querySelector('dialog[open] .controls select');
    property.value = 'fill';
    property.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await visible('fill control', 'dialog[open] input[type=color]');
  await browser.execute(() => {
    const color = document.querySelector('dialog[open] input[type=color]');
    color.value = '#abcdef';
    color.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await shot('selection');
  await close('word-applied', true);
  const word = await documentIs('only West styled', (d) =>
    d.cues[0].text.includes(String.raw`{\1c&HEFCDAB&}West{\1c&H0000FF&} Gate`),
  );
  assert.deepEqual(word.cues.slice(1), original.cues.slice(1));
  await capture('word', 30);
  for (const apply of [false, true]) {
    await menu('placeSubtitle');
    await visible(
      'paused picture',
      'dialog[open] .picture img:not(.unavailable)',
    );
    await visible('alignment', 'dialog[open] .anchors button:not(:disabled)');
    await browser.execute(() => {
      document.querySelector('dialog[open] .anchors [title$="· 3"]').click();
      const fields = document.querySelectorAll(
        'dialog[open] .controls input[type=number]',
      );
      for (const [index, value] of ['600', '337.5'].entries()) {
        fields[index].value = value;
        fields[index].dispatchEvent(new Event('change', { bubbles: true }));
      }
    });
    await shot(apply ? 'place' : 'cancel');
    await close(apply ? 'placed' : 'cancelled', apply);
    if (!apply) {
      assert.equal((await status()).revision, word.revision);
      await capture('cancelled', 30);
    }
  }
  const placed = await documentIs(
    'placed sign',
    (d) => d.revision > word.revision,
  );
  const { placement } = await invoke('cue_placement', {
    generation: placed.generation,
    revision: placed.revision,
    cueId,
  });
  assert.equal(placement.anchor, 3);
  assert.deepEqual(placement.point, [600, 337.5]);
  await capture('placed', 30);
  for (const [label, expected] of [
    ['word-undo', word],
    ['restored', original],
  ]) {
    // A native menu event with a focused textarea belongs to its local
    // history. Use the same explicit document Undo as the ASS desktop lane.
    const undo = await browser.$('button=Undo');
    await until('document Undo enabled', () => undo.isEnabled());
    await undo.click();
    await documentIs(label, (d) => d.cues[0].text === expected.cues[0].text);
    await capture(label, 30);
  }
  for (const frame of [
    177, 359, 360, 420, 480, 539, 540, 599, 600, 606, 657, 708, 719, 720, 779,
    780, 809, 810, 855, 899, 900,
  ]) {
    await capture('frame-' + frame, frame);
  }
  const doc = await status();
  const { segments } = await invoke('lyric_review', {
    generation: doc.generation,
    revision: doc.revision,
    cueId: doc.cues[5].id,
    draft: null,
  });
  assert.deepEqual(
    segments.map((s) => s.cs),
    [50, 150],
  );
  // Match LyricsDialog.playback, including the seek to the first attack.
  const cue = doc.cues[5];
  await monitor(pid, evidence, until, async () => {
    const result = await browser.execute(observeLyricLoop, session, {
      kind: 'startRun',
      start: cue.startMs / 1000,
      end: cue.endMs / 1000,
      looping: true,
      audition: 'whole',
    });
    report.loop = result.samples;
    await save();
    if (result.failure) assert.fail(result.failure);
  });
  await capture('dialogue-after-loop', 177);
  assert.deepEqual((await status()).cues, original.cues);
  assert.deepEqual(await readFile(source), bytes);
  await record({
    step: 'station selection, placement, Undo, motion, mask and lyric loop',
    captures: report.captures.length,
  });
}
