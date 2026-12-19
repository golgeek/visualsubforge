// Explicit external pack lane. The staged folder stays manifest-free in the UI.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFile,
  mkdir,
  readFile,
  realpath,
  writeFile,
} from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { stagePack } from './live-performance.mjs';
import { installPluginBench, sampleMemory } from './plugin-performance.mjs';

const hash = (data) => createHash('sha256').update(data).digest('hex');
const stamp = (ms) =>
  new Date(ms).toISOString().slice(11, 23).replace('.', ',');
const range = (cue) => stamp(cue.startMs) + ' → ' + stamp(cue.endMs);

const srt = (cues) =>
  cues
    .map(
      ({ id, startMs, endMs, text }) =>
        `${id}\n${stamp(startMs)} --> ${stamp(endMs)}\n${text}\n\n`,
    )
    .join('');

// Same timed dialogue as typography_stage_timings.
function dialogue(count) {
  const lines = [
    'Léa, attends ici.',
    'Tu as trouvé les clés?',
    'Je ne sais pas.',
    'Non, regarde...',
    'Le train arrive dans une heure.',
    'Tu le connais?',
    'C’est un ami de Paris.',
    'Il faut partir.\nOn va rater le train.',
  ];
  return srt(
    Array.from({ length: count }, (_, i) => {
      const startMs = (i + 1) * 4000;
      return {
        id: i + 1,
        startMs,
        endMs: startMs + 3000,
        text: lines[i % lines.length],
      };
    }),
  );
}

async function reference(runner, source, manifest, trial, contents) {
  const at = performance.now();
  const { stdout } = await promisify(execFile)(
    runner,
    [
      'plugin',
      'preview',
      '--subtitles',
      source,
      '--package',
      manifest,
      '--execution-ms',
      '3000',
      '--json',
    ],
    { maxBuffer: 16 * 1024 * 1024, timeout: 30_000 },
  );
  trial.cliMs = performance.now() - at;
  const { changes, findings, outputSha256 } = JSON.parse(stdout);
  // Build the expected text independently to catch errors shared by both hosts.
  assert.equal(
    outputSha256,
    hash(contents.replaceAll('?', '\u202f?').replaceAll('...', '…')),
  );
  assert.equal(changes.length, trial.count === 1500 ? 563 : 3750);
  assert.deepEqual(
    findings.map((f) => f.cueId),
    changes.map((c) => c.cueId),
  );
  trial.outputSha256 = outputSha256;
  trial.changes = changes.length;
  return { changes, findings };
}

async function preview(browser, retry) {
  return browser.execute(async (retry) => {
    const b = window.__pluginBench;
    const label = 'Retry this preview with a 3 s limit';
    const button = await b.wait(() =>
      b.button(retry ? label : 'Preview plugin fixes'),
    );
    const at = performance.now();
    button.click();
    await b.frame();
    const firstFrameMs = performance.now() - at;
    const outcome = await b.wait(() => {
      const alert = b.dialog()?.querySelector('[role="alert"]');
      if (alert) {
        const problem = alert.textContent.trim();
        if (!retry && b.button(label) && !b.button('Accept plugin changes'))
          return { timeout: problem };
        throw new Error(problem);
      }
      return b.button('Accept plugin changes') && { timeout: null };
    });
    await b.frame();
    return {
      retry,
      firstFrameMs,
      previewMs: performance.now() - at,
      ...outcome,
    };
  }, retry);
}

async function comparePages(browser, changes, findings) {
  for (let offset = 0; offset < changes.length; offset += 50) {
    const expected = changes.slice(offset, offset + 50);
    const rows = await browser.execute(
      async (offset, total) => {
        const b = window.__pluginBench;
        const messages = (await b.reviewRows('findings', offset, total)).map(
          (row) => row.textContent.trim(),
        );
        const changes = await b.reviewRows('changes', offset, total);
        return changes.map((row, i) => [
          messages[i],
          row.querySelector('h4').textContent.trim(),
          ...[...row.querySelectorAll('.comparison p')].map((p) =>
            p.textContent.trim(),
          ),
          ...[...row.querySelectorAll('pre')].map((p) => p.textContent),
        ]);
      },
      offset,
      changes.length,
    );
    assert.deepEqual(
      rows,
      expected.map((c, i) => [
        `Cue ID ${c.cueId}: ${findings[offset + i].message}`,
        `Cue ${c.cue} · ID ${c.cueId}`,
        range(c.before),
        range(c.after),
        c.before.text,
        c.after.text,
      ]),
      `Rendered changes from row ${offset + 1}`,
    );
  }
}

export async function typographyPerformance({
  root,
  evidence,
  binary,
  cli,
  launch,
  status,
  record,
  getPid,
}) {
  const runner = join(
    dirname(binary),
    process.platform === 'win32' ? 'vsf.exe' : 'vsf',
  );
  if (cli)
    assert.equal(
      await realpath(cli),
      await realpath(runner),
      'Use the desktop sibling CLI',
    );
  const pack = join(root, 'Règles VSS');
  const revision = await stagePack(pack);
  const control = join(root, 'typography');
  await mkdir(join(control, 'common'), { recursive: true });
  for (const name of ['typography.js', 'common/common.js', 'common/difflib.js'])
    await copyFile(join(pack, name), join(control, name));
  const manifest = join(control, 'manifest.json');
  await writeFile(
    manifest,
    JSON.stringify({
      version: 1,
      id: 'perf.typography',
      name: 'Typography',
      api: 'vss-1',
      entry: 'typography.js',
      requires: ['approximate-text-width'],
    }),
    { flag: 'wx' },
  );
  const report = {
    revision,
    binarySha256: hash(await readFile(binary)),
    runnerSha256: hash(await readFile(runner)),
    trials: [],
  };
  const save = () =>
    writeFile(
      join(evidence, 'typography-performance.json'),
      JSON.stringify(report, null, 2) + '\n',
    );
  const counts = [1500, 10000];
  const sources = counts.map((count) => join(root, count + '.srt'));
  const browser = await launch([
    { kind: 'subtitles', path: sources[0] },
    { kind: 'pluginFolder', path: pack },
    { kind: 'subtitles', path: sources[1] },
  ]);
  await installPluginBench(browser);
  for (const [index, count] of counts.entries()) {
    const source = sources[index];
    const contents = dialogue(count);
    await writeFile(source, contents, { flag: 'wx' });
    const trial = { count, sourceSha256: hash(contents), attempts: [] };
    report.trials.push(trial);
    await save();
    try {
      const { changes, findings } = await reference(
        runner,
        source,
        manifest,
        trial,
        contents,
      );
      await browser.execute(
        async (count, first) => {
          const b = window.__pluginBench;
          await b.wait(b.ready);
          await b.menu('openSubtitles');
          await b.wait(
            async () => b.ready() && (await b.state()).cues.length === count,
          );
          await b.menu('plugins');
          await b.wait(b.dialog);
          if (first) {
            await b.click('Import VSS folder…');
            await b.click('Trust and import');
          }
          const rule = await b.wait(() => {
            const entries = b
              .dialog()
              .querySelectorAll('.checker button[aria-pressed]');
            return (
              entries.length === 16 &&
              [...entries].find(
                (e) =>
                  e.title.endsWith('typography.js') && !e.matches(':disabled'),
              )
            );
          });
          rule.click();
          await b.wait(() => rule.getAttribute('aria-pressed') === 'true');
        },
        count,
        index === 0,
      );
      const before = await status();
      assert.equal(before.path, source);
      assert.equal(hash(srt(before.cues)), trial.sourceSha256);
      assert.equal(before.dirty, false);
      assert.equal(before.canUndo, false);
      for (const retry of [false, true]) {
        const memory = await sampleMemory(getPid());
        const attempt = { retry, memory: memory.report };
        trial.attempts.push(attempt);
        try {
          Object.assign(attempt, await preview(browser, retry));
        } finally {
          await memory.stop();
          await save();
        }
        assert.deepEqual(await status(), before);
        if (!attempt.timeout) break;
        assert.match(
          attempt.timeout,
          /typography\.js timed out during preview execution \(up to 1 s\)\. No changes were applied/i,
        );
      }
      assert.equal(trial.attempts.at(-1).timeout, null);
      await comparePages(browser, changes, findings);
      const expected = structuredClone(before.cues);
      for (const { cue, cueId, after } of changes) {
        assert.equal(String(expected[cue - 1].id), cueId);
        Object.assign(expected[cue - 1], after);
      }
      trial.acceptMs = await browser.execute(() =>
        window.__pluginBench.accept(),
      );
      const accepted = await status();
      assert.deepEqual(accepted.cues, expected);
      assert.equal(hash(srt(accepted.cues)), trial.outputSha256);
      assert.equal(accepted.revision, before.revision + 1);
      assert.equal(accepted.dirty, true);
      assert.equal(accepted.canUndo, true);
      trial.undoMs = await browser.execute(() =>
        window.__pluginBench.history('Undo'),
      );
      const undone = await status();
      assert.deepEqual(undone.cues, before.cues);
      assert.equal(undone.canUndo, false);
      assert.equal(undone.canRedo, true);
      assert.equal(undone.dirty, false);
      await record({
        step: 'Compared all typography findings and edits and undid once',
        count,
        changes: changes.length,
      });
    } finally {
      await save();
      assert.equal(await readFile(source, 'utf8'), contents);
    }
  }
}
