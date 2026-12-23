// The default desktop lane has a real webview and Rust, with no libmpv.
// Capture the actual release controls and verify three independent releases.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export async function richEditing({
  browser,
  root,
  evidence,
  menu,
  documentIs,
  invoke,
  record,
  until,
  status,
}) {
  const source = join(root, 'station.ass');
  const bytes = await readFile(
    new URL('../fixtures/subtitles/station.ass', import.meta.url),
  );
  await writeFile(source, bytes, { flag: 'wx' });
  await menu('openSubtitles');
  const opened = await documentIs(
    'station script',
    (doc) => doc.cues.length === 6 && doc.format?.name === 'ass',
  );
  const { generation, revision, cues } = opened;
  const key = { generation, revision };
  const sign = await invoke('cue_placement', { ...key, cueId: cues[0].id });
  assert.deepEqual(sign.placement.point, [320, 40]);
  const [moving] = await invoke('motion_view', { ...key, ids: [cues[4].id] });
  assert.deepEqual(moving.motion.bounds, [100, 1800]);
  const lyrics = await invoke('lyric_review', {
    ...key,
    cueId: cues[5].id,
    draft: null,
  });
  assert.deepEqual(
    lyrics.segments.map((p) => p.cs),
    [50, 150],
  );
  const id = 'station-desktop';
  const recipe = {
    scope: 'all',
    precision: 'exact',
    files: [
      { enabled: true, srt: null, pattern: '{episode}.ass', codec: 'utf-8' },
      {
        enabled: true,
        srt: 'extended',
        pattern: '{episode}.srt',
        codec: 'utf-8',
      },
      {
        enabled: true,
        srt: 'basic',
        pattern: '{episode}.no-tags.srt',
        codec: 'utf-8',
      },
    ],
  };
  const summary = await invoke('release_prepare', {
    ...key,
    id,
    request: {
      folder: root,
      episode: 'Station-release',
      sampleId: String(cues[0].id),
      lossOffset: 0,
      recipe,
    },
  });
  assert.equal(summary.blocked, false, JSON.stringify(summary.files));
  const results = await invoke('release_publish', { id });
  assert.equal(results.length, 3);
  for (const file of results) assert.equal(file.error, null);
  const outputs = await Promise.all(
    results.map((file) => readFile(join(root, file.name), 'utf8')),
  );
  assert.match(outputs[0], /\\kf150/);
  assert.match(outputs[1], /\\pos\(192,32\)/);
  assert.doesNotMatch(outputs[2], /\{\\/);
  assert.equal(outputs[2].split('Next train').length, 2);
  assert.deepEqual(await readFile(source), bytes);
  assert.equal((await status()).revision, revision);
  await until('station visible in the editor', () =>
    browser.execute(
      () => !!document.querySelector('.editor button.tools:not(:disabled)'),
    ),
  );
  await browser.execute(() => {
    const select = document.querySelector('.editor button.tools');
    select.focus();
    select.click();
    document.querySelector('.tool-menu [value=variants]').click();
  });
  await until('variant preview', () =>
    browser.execute(() => !!document.querySelector('dialog[open] .body input')),
  );
  await browser.saveScreenshot(join(evidence, 'station-variants.png'));
  // Exercise the first export without changing the source folder or templates.
  await browser.execute(() =>
    document.querySelector('dialog[open] footer button:nth-child(2)').click(),
  );
  await until('default release ready', () =>
    browser.execute(
      () =>
        !!document.querySelector('dialog[open] footer .primary:not(:disabled)'),
    ),
  );
  await browser.execute(() =>
    document.querySelector('dialog[open] footer .primary').click(),
  );
  await until('three default files written', () =>
    browser.execute(
      () =>
        document.querySelectorAll('dialog[open] .results .success').length ===
        3,
    ),
  );
  const defaults = [
    'station.export.ass',
    'station.export.srt',
    'station.export.no-tags.srt',
  ];
  for (const [index, name] of defaults.entries()) {
    assert.equal(await readFile(join(root, name), 'utf8'), outputs[index]);
  }
  assert.deepEqual(await readFile(source), bytes);
  assert.equal((await status()).revision, revision);
  await browser.execute(() =>
    document
      .querySelector('dialog[open]')
      .dispatchEvent(new Event('cancel', { cancelable: true })),
  );
  await until('closed variants', () =>
    browser.execute(() => !document.querySelector('dialog[open]')),
  );
  await record({
    step: 'ASS motion, lyric timing and three releases on desktop IPC without native media',
    outputs: results.map((f) => f.name),
    defaults,
  });
}
