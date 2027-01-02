import test from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator, english } from '../i18n/language.ts';
import { classifyFiles } from './file-kinds.ts';
test('opening classifies supported files and orders subtitle protection before media', () => {
  assert.deepEqual(
    classifyFiles(['C:\\clips\\MOVIE.MKV', '/captions.EN.VTT']),
    [
      { path: '/captions.EN.VTT', kind: 'subtitles' },
      { path: 'C:\\clips\\MOVIE.MKV', kind: 'media' },
    ],
  );
  for (const [path, kind] of [
    ['a.vsfproject', 'project'],
    ['a.VSSPRJ', 'legacy'],
    ['a.ass', 'subtitles'],
    ['programme.STL', 'subtitles'],
    ['a.flac', 'media'],
  ])
    assert.equal(classifyFiles([path!])[0]?.kind, kind);
});
test('opening refuses ambiguous groups before opening any file', () => {
  for (const files of [
    [],
    ['a.srt', 'b.srt'],
    ['a.mkv', 'b.mp4'],
    ['a.vsfproject', 'a.srt'],
    ['a.vssprj', 'a.mp4'],
    ['a.mp4', 'b.srt', 'c.ass'],
    ['script.exe'],
    ['a\0.srt'],
  ])
    assert.throws(() => classifyFiles(files));
});

test('file selection errors follow the UI language without changing paths or opening order', () => {
  const fr = createTranslator('fr');
  for (const [key, paths] of [
    ['fileCount', []],
    ['filePair', ['p.vssprj', 'é.srt']],
    ['unsupportedFile', ['東京.xyz']],
    ['invalidPath', ['a\0.srt']],
  ] as const) {
    assert.throws(() => classifyFiles([...paths]), {
      message: english.t(`start:${key}`),
    });
    assert.throws(() => classifyFiles([...paths], fr), {
      message: fr.t(`start:${key}`),
    });
  }
  assert.deepEqual(classifyFiles(['東京.MKV', 'Épisode.SRT'], fr), [
    { path: 'Épisode.SRT', kind: 'subtitles' },
    { path: '東京.MKV', kind: 'media' },
  ]);
});
