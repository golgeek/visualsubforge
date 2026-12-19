import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  chooseProjectReference,
  submitCreateProject,
} from './create-project.mjs';

export async function extractionWorkflow({
  mode,
  root,
  source,
  launch,
  menu,
  documentIs,
  samePath,
  status,
  invoke,
  until,
  record,
}) {
  const track = join(root, 'embedded.srt');
  const video = join(root, 'tracks.mkv');
  const project = join(root, 'extraction.vsfproject');
  const copy = join(root, 'extracted.srt');
  const expected = '1\n00:00:00,000 --> 00:00:01,250\nBonjour 世界\n\n';
  await writeFile(track, expected);
  execFileSync(
    process.env.VSF_FFMPEG ?? 'ffmpeg',
    [
      '-v',
      'error',
      '-nostdin',
      '-i',
      source,
      '-i',
      track,
      '-map',
      '0:s',
      '-map',
      '1:s',
      '-c:s',
      'copy',
      video,
    ],
    { timeout: 30_000 },
  );
  const sourceBytes = await readFile(source);
  const videoBytes = await readFile(video);

  const browser = await launch([
    { kind: 'subtitles', path: source },
    { kind: 'extractSubtitles', path: video },
    ...(mode === 'accept'
      ? [
          { kind: 'saveSubtitles', path: copy },
          { kind: 'subtitles', path: copy },
        ]
      : []),
  ]);
  const idle = () =>
    until('idle workspace without a dialog', () =>
      browser.execute(
        () =>
          document.querySelector('main')?.getAttribute('aria-busy') ===
            'false' && !document.querySelector('dialog[open]'),
      ),
    );

  await menu('openSubtitles');
  await documentIs('source document', (doc) => samePath(doc.path, source));
  await idle();
  await menu('saveProject');
  await submitCreateProject(browser, project);
  await until('subtitle-only project created', async () =>
    (await browser.$('footer [role="status"]').getText()).includes(
      'Project created',
    ),
  );
  await idle();
  const before = await status();
  const projectBytes = await readFile(project);
  await record({ step: 'extract ' + mode + ' from the second embedded track' });
  await menu('extractSubtitles');
  const dialog = browser.$('dialog[open][aria-labelledby="extraction-title"]');
  const selected = dialog.$('input[name="track"][value="1"]');
  await selected.waitForEnabled();
  await selected.click();
  await dialog.$('button=Extract').click();
  // This prompt occurs after FFmpeg prepares the selection, before Rust adopts it.
  await chooseProjectReference(
    browser,
    mode === 'cancel' ? 'Cancel' : 'Open without project',
  );
  if (mode === 'cancel') {
    await idle();
    assert.deepEqual(await status(), before);
    assert.equal((await invoke('quality_settings')).projectOwned, true);
    await record({
      step: 'cancelled prepared extraction preserved document, history and project attachment',
    });
  } else {
    const accepted = await documentIs(
      'accepted extracted track',
      (doc) =>
        doc.generation > before.generation &&
        samePath(doc.extractedFrom?.media_path, video),
    );
    assert.equal(accepted.extractedFrom.stream_index, 1);
    assert.ok(
      accepted.dirty && accepted.requiresSaveAs && accepted.path === null,
    );
    assert.deepEqual(
      accepted.cues.map(({ startMs, endMs, text }) => [startMs, endMs, text]),
      [[0, 1250, 'Bonjour 世界']],
    );
    await idle();
    await menu('saveAs');
    await documentIs(
      'saved extracted copy',
      (doc) => !doc.dirty && !doc.requiresSaveAs && samePath(doc.path, copy),
    );
    assert.equal(await readFile(copy, 'utf8'), expected);
    await idle();
    await menu('closeSubtitles');
    await documentIs('closed extracted copy', (doc) => !doc.loaded);
    await idle();
    await menu('openSubtitles');
    const reopened = await documentIs('reopened saved copy', (doc) =>
      samePath(doc.path, copy),
    );
    assert.deepEqual(reopened.cues, accepted.cues);
    await idle();
    await record({
      step: 'accepted track, saved exact SRT bytes and reopened matching cues',
    });
  }
  assert.deepEqual(await readFile(video), videoBytes);
  assert.deepEqual(await readFile(source), sourceBytes);
  assert.deepEqual(await readFile(project), projectBytes);
}
