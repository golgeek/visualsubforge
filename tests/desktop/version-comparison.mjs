import { openTimingDetails } from './commands.mjs';
// Isolated real Rust/WebView review lane. All subtitles/media are generated here.
// File choices and DOM events are supplied; native-window observations are separate.
import {
  chooseProjectReference,
  submitCreateProject,
} from './create-project.mjs';
import { packageChoices, exchangeRoundTrip } from './review-packages.mjs';
import { acceptReview, setReviewScope } from './review.mjs';
import { prepareRemovals, reviewRemovals } from './review-removals.mjs';
import { time } from './timing-fixtures.mjs';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import {
  mkdir,
  writeFile,
  readFile,
  open,
  mkdtemp,
  utimes,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { resolve, join } from 'node:path';
import { parseArgs } from 'node:util';
import { remote } from 'webdriverio';
import { installEditorInput, commitCue } from './editor-input.mjs';
const { values } = parseArgs({
  options: {
    binary: { type: 'string' },
    scenes: { type: 'boolean', default: false },
    context: { type: 'boolean', default: false },
    legacy: { type: 'boolean', default: false },
    detection: { type: 'boolean', default: false },
    clipboard: { type: 'boolean', default: false },
    packages: { type: 'boolean', default: false },
    removals: { type: 'string' },
    'keyboard-undo': { type: 'boolean', default: false },
    root: { type: 'string' },
    hold: { type: 'boolean', default: false },
  },
});
assert(values.binary, '--binary must name an isolated desktop-e2e build');
if (values.clipboard)
  assert(
    values.detection &&
      process.platform === 'linux' &&
      process.env.GDK_BACKEND === 'x11',
    '--clipboard requires --detection on an isolated Linux X11 display',
  );
const binary = resolve(values.binary);
await mkdir(values.root ?? 'test-results', { recursive: true });
const root = await mkdtemp(
  join(resolve(values.root ?? 'test-results'), 'comparison-'),
);
const original = join(root, 'episode.srt'),
  copy = join(root, 'episode.reviewed.srt'),
  revised = join(root, 'received.srt'),
  project = join(root, 'review.vsfproject'),
  report = join(root, 'report.html'),
  video = join(root, 'synthetic.mp4');
const scene = (delta) =>
  Array.from(
    { length: 3 },
    (_, i) =>
      `${i + 5}\n${time(10500 + i * 1500 + delta)} --> ${time(11500 + i * 1500 + delta)}\nScene ${i + 1}\n\n`,
  ).join('');
const base =
  '1\n00:00:01,000 --> 00:00:04,000\none two three\n\n2\n00:00:05,000 --> 00:00:07,000\nsecond cue\n\n3\n00:00:08,000 --> 00:00:10,000\nunchanged\n\n' +
  scene(0);
await writeFile(original, base);
await writeFile(
  revised,
  '1\n00:00:01,000 --> 00:00:02,500\none\n\n2\n00:00:02,500 --> 00:00:04,000\ntwo three\n\n3\n00:00:05,240 --> 00:00:07,240\nsecond cue\n\n9\n00:00:07,350 --> 00:00:07,740\n(Door slams)\n\n4\n00:00:08,000 --> 00:00:10,000\nunchanged\n\n' +
    scene(400),
);
execFileSync(
  process.env.VSF_FFMPEG ?? 'ffmpeg',
  [
    '-v',
    'error',
    '-nostdin',
    '-f',
    'lavfi',
    '-i',
    'testsrc2=s=640x360:r=25:d=15',
    '-f',
    'lavfi',
    '-i',
    'sine=frequency=440:duration=15',
    '-c:v',
    'libx264',
    '-preset',
    'ultrafast',
    '-threads',
    '1',
    '-c:a',
    'aac',
    '-shortest',
    video,
  ],
  { timeout: 30000 },
);
const embedded = join(root, 'track.mkv'),
  extracted = join(root, 'track.srt'),
  reviewed = join(root, 'track.reviewed.srt');
const track = join(root, 'embedded.srt');
await writeFile(
  track,
  '1\n00:00:01,000 --> 00:00:02,000\nFirst line\n\n2\n00:00:02,050 --> 00:00:04,000\nSecond line\n\n3\n00:00:06,050 --> 00:00:08,000\nScene line\n',
);
execFileSync(process.env.VSF_FFMPEG ?? 'ffmpeg', [
  '-v',
  'error',
  '-f',
  'lavfi',
  '-i',
  'color=black:s=320x180:r=25:d=6',
  '-f',
  'lavfi',
  '-i',
  'color=white:s=320x180:r=25:d=4',
  '-i',
  track,
  '-filter_complex',
  '[0:v][1:v]concat=n=2:v=1:a=0[v]',
  '-map',
  '[v]',
  '-map',
  '2:s',
  '-c:v',
  'libx264',
  '-c:s',
  'srt',
  embedded,
]);
const choices = [
  { kind: 'subtitles', path: original },
  { kind: 'saveSubtitles', path: copy },
  { kind: 'project', path: project },
  { kind: 'subtitles', path: revised },
  { kind: 'reviewOriginal', path: original },
  { kind: 'media', path: video },
  { kind: 'comparisonReport', path: report },
  { kind: 'extractSubtitles', path: embedded },
  { kind: 'saveSubtitles', path: extracted },
  { kind: 'saveSubtitles', path: reviewed },
];
for (const pair of ['chorus', 'ad-break', 'short-rewrite']) {
  for (const [side, kind] of [
    ['original', 'reviewOriginal'],
    ['revised', 'reviewRevised'],
  ]) {
    const path = join(root, pair + '-' + side + '.srt');
    const fixture = new URL(
      '../fixtures/comparison/' + pair + '/' + side + '.srt',
      import.meta.url,
    );
    await writeFile(path, await readFile(fixture));
    choices.push({ kind, path });
  }
}
if (values.detection) {
  assert(!values.packages && values.removals === undefined);
  const extra = '\n2\n00:00:03,000 --> 00:00:04,000\nHello world\n';
  const before = join(root, 'short-rewrite-original.srt');
  const after = join(root, 'short-rewrite-revised.srt');
  await writeFile(original, (await readFile(before, 'utf8')) + extra);
  await writeFile(
    revised,
    (await readFile(after, 'utf8')).replace(/^42/, '87') +
      extra.replace('03,000', '03,001').replace('Hello world', 'Hello  world'),
  );
  choices.splice(
    0,
    choices.length,
    { kind: 'reviewOriginal', path: original },
    { kind: 'reviewRevised', path: revised },
    { kind: 'project', path: project },
  );
}
if (values.scenes) {
  assert(
    !values.context &&
      !values.legacy &&
      !values.detection &&
      !values.packages &&
      values.removals === undefined,
  );
  const a = '1\n00:00:01,000 --> 00:00:02,000\nTest\n';
  await writeFile(original, a);
  await writeFile(revised, a.replaceAll(',000', ',150'));
  const cuts = join(root, 'episode.scenechange');
  await writeFile(cuts, '\ufeff00:00:01.100\n', 'utf16le');
  const other = join(root, 'replacement.scenechange');
  await writeFile(other, '00:00:02.050\n');
  choices.splice(
    0,
    choices.length,
    { kind: 'reviewOriginal', path: original },
    { kind: 'reviewRevised', path: revised },
    { kind: 'reviewScenes', path: cuts },
    { kind: 'comparisonReport', path: report },
    { kind: 'reviewScenes', path: other },
  );
}
const third = join(root, 'translation.srt');
if (values.context) {
  assert(
    !values.legacy &&
      !values.detection &&
      !values.packages &&
      values.removals === undefined,
  );
  const source = '1\n00:00:01,000 --> 00:00:03,000\nSecret <b>bonjour</b>\n';
  await writeFile(third, source);
  await writeFile(copy, source.replace('bonjour', 'replacement'));
  choices.splice(
    0,
    choices.length,
    { kind: 'reviewOriginal', path: original },
    { kind: 'reviewRevised', path: revised },
    { kind: 'subtitles', path: third },
    { kind: 'project', path: project },
    { kind: 'comparisonReport', path: report },
    { kind: 'subtitles', path: copy },
  );
}
const corrected = join(root, 'corrected.srt');
const unicode = join(root, 'unicode.srt');
const legacyBytes = (amount, euro) =>
  Buffer.from(
    `1\n00:00:01,000 --> 00:00:04,000\nCafé ${amount}${euro}\n`,
    'latin1',
  );
if (values.legacy) {
  assert(
    !values.detection && !values.packages && values.removals === undefined,
  );
  await writeFile(original, legacyBytes(10, '\xa4'));
  await writeFile(copy, legacyBytes(20, '\xa4'));
  await writeFile(revised, legacyBytes(10, '\x80'));
  await writeFile(corrected, legacyBytes(10, '\xa4'));
  await writeFile(unicode, '1\n00:00:01,000 --> 00:00:04,000\nCafé 10€\n');
  // Force the order dialog even on filesystems with coarse timestamps.
  await utimes(unicode, 1000000000, 1000000000);
  choices.splice(
    0,
    choices.length,
    { kind: 'subtitles', path: corrected },
    { kind: 'reviewOriginal', path: corrected },
    { kind: 'reviewRevised', path: unicode },
    { kind: 'reviewOriginal', path: corrected },
    { kind: 'reviewRevised', path: unicode },
    { kind: 'reviewOriginal', path: original },
    { kind: 'reviewRevised', path: revised },
    { kind: 'project', path: project },
    { kind: 'reviewOriginal', path: copy },
    { kind: 'reviewOriginal', path: copy },
  );
}
const removalCount =
  values.removals === undefined ? null : Number(values.removals);
if (removalCount !== null) {
  assert(
    Number.isSafeInteger(removalCount) &&
      removalCount >= 2 &&
      removalCount <= 10000,
  );
  await prepareRemovals(original, revised, removalCount);
  choices.splice(
    0,
    choices.length,
    { kind: 'subtitles', path: revised },
    { kind: 'reviewOriginal', path: original },
  );
}
const server = createServer();
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const port = server.address().port;
await new Promise((r) => server.close(r));
const log = await open(join(root, 'application.log'), 'wx');
const launch = () =>
  spawn(binary, [], {
    env: {
      ...process.env,
      VSF_E2E_ROOT: root,
      VSF_E2E_CHOICES: JSON.stringify(
        values.packages
          ? packageChoices(root, original, copy, video, project, report)
          : choices,
      ),
      TAURI_WEBDRIVER_PORT: String(port),
    },
    stdio: ['ignore', log.fd, log.fd],
  });
let app = launch();
let browser;
const receipt = {
  binary,
  root,
  steps: [],
  status: 'running',
  scope:
    'Real desktop WebView/Rust/files; supplied chooser results and DOM input. Generated media only.',
};
const save = () =>
  writeFile(
    join(root, 'receipt.json'),
    JSON.stringify(receipt, null, 2) + '\n',
  );
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(name, fn, timeout = 30000) {
  const end = Date.now() + timeout;
  while (Date.now() < end) {
    const result = await fn();
    if (result) return result;
    await delay(50);
  }
  throw new Error('Timed out: ' + name);
}
async function invoke(command, args = {}) {
  const r = await browser.execute(
    async (name, input) => {
      try {
        return { value: await window.__TAURI__.core.invoke(name, input) };
      } catch (error) {
        return { error: String(error) };
      }
    },
    command,
    args,
  );
  assert(!r.error, r.error);
  return r.value;
}
const status = () =>
  invoke('document_action', {
    action: { kind: 'status' },
    generation: 0,
    revision: 0,
  });
async function menu(action) {
  await ready();
  await browser.execute(
    (action) => window.__TAURI__.event.emit('workspace-action', action),
    action,
  );
  await delay(100);
}
async function ready() {
  await until('workspace ready', () =>
    browser.execute(
      () =>
        document.querySelector('main')?.getAttribute('aria-busy') === 'false' &&
        !document.querySelector('dialog[open]'),
    ),
  );
}
async function click(text) {
  const ok = await browser.execute((text) => {
    const b = [...document.querySelectorAll('button')].find(
      (b) => b.textContent.trim() === text && !b.disabled,
    );
    b?.click();
    return !!b;
  }, text);
  assert(ok, 'Button unavailable: ' + text);
}
async function compared() {
  return until('comparison ready', async () => {
    const s = await status();
    const r = await invoke('review_action', {
      action: {
        kind: 'query',
        key: {
          generation: s.generation,
          revision: s.revision,
          epoch: s.review?.epoch ?? 0,
        },
        offset: 0,
        limit: 100,
        filter: null,
      },
    }).catch((error) => {
      if (String(error).includes('Review changed; refresh')) return null;
      throw error;
    });
    if (!r) return false;
    if (r.error) throw new Error(r.error);
    return !r.working && r.statistics && r;
  });
}
async function record(step) {
  receipt.steps.push(step);
  await save();
  console.log(step);
}
async function connect() {
  await until('driver', async () => {
    try {
      return (await (await fetch(`http://127.0.0.1:${port}/status`)).json())
        .value?.ready;
    } catch {
      return false;
    }
  });
  browser = await remote({
    hostname: '127.0.0.1',
    port,
    path: '/',
    capabilities: { browserName: 'wry' },
    logLevel: 'error',
    connectionRetryCount: 0,
    connectionRetryTimeout: 10000,
  });
  await browser.setTimeout({ script: 10000, implicit: 0 });
  await until(
    'document',
    async () => (await browser.getTitle()) === 'VisualSubForge',
  );
  await until('APIs', () =>
    browser.execute(
      () =>
        !!window.__TAURI__?.core &&
        !!document.querySelector('[aria-label="Subtitle text"]'),
    ),
  );
  await installEditorInput(browser);
  await ready();
}
try {
  await connect();
  if (removalCount !== null) {
    await reviewRemovals({
      browser,
      menu,
      until,
      ready,
      status,
      record,
      count: removalCount,
    });
  } else if (values.scenes) {
    await scenesWorkflow();
  } else if (values.context) {
    await contextWorkflow();
  } else if (values.legacy) {
    await legacyWorkflow();
  } else if (values.detection) {
    await detectionWorkflow();
  } else {
    await startReviewWorkflow();
  }
  receipt.status = 'workflows-passed';
  await save();
  console.log('EVIDENCE ' + root);
  if (values.hold) {
    console.log(
      'Holding isolated app for independent native-window observation',
    );
    await delay(120000);
  }
  await quit();
  if (values.clipboard) {
    await browser.deleteSession().catch(() => {});
    app = launch();
    await connect();
    await menu('compareFiles');
    await until(
      'review after process restart',
      async () => (await status()).review?.path === original,
    );
    await until('saved presentation after restart', () =>
      browser.execute(() => {
        const panel = document.querySelector('section[aria-label="Changes"]');
        const inline = panel?.querySelector('article .inline-diff');
        return (
          inline?.textContent.includes('[−Hello]') &&
          inline.textContent.includes('[+Bye]') &&
          !panel.querySelector('article .identifier')
        );
      }),
    );
    assert.equal((await compared()).statistics.changes, 1);
    await record(
      'A new desktop process restores inline review without highlighting or identifiers and uses fresh comparison settings',
    );
    await quit();
  }
  receipt.exitCode = app.exitCode;
  receipt.status = 'passed';
  await save();
} catch (error) {
  receipt.status = 'failed';
  receipt.error = String(error);
  if (browser) {
    await browser.saveScreenshot(join(root, 'failure.png')).catch(() => {});
    receipt.dom = await browser
      .execute(() => document.body.innerText)
      .catch(() => null);
  }
  await save();
  throw error;
} finally {
  if (browser) await browser.deleteSession().catch(() => {});
  if (app.exitCode === null && app.signalCode === null) app.kill('SIGTERM');
  await log.close();
}

async function startReviewWorkflow() {
  await menu('openSubtitles');
  await until('original open', async () => (await status()).path === original);
  await menu('startReview');
  await until('copy open', async () => (await status()).path === copy);
  assert.equal(await readFile(copy, 'utf8'), base);
  assert.equal((await compared()).statistics.changes, 0);
  await record(
    'Start Review writes byte-exact copy and opens an unchanged comparison without media',
  );
  await browser.$('[aria-label="Subtitle text"]').setValue('one revised three');
  if (!values.packages) await commitCue(browser);
  await until(
    'text edit',
    async () => (await status()).cues[0].text === 'one revised three',
  );
  assert.equal((await compared()).statistics.changes, 1);
  await until('singular change summary', () =>
    browser.execute(
      () =>
        document
          .querySelector('section[data-comment-pane] .overview > p')
          ?.innerText.trim()
          .startsWith('1 change ·') === true,
    ),
  );
  if (values.packages) {
    await exchangeRoundTrip({
      keyboardUndo: values['keyboard-undo'],
      browser,
      root,
      project,
      report,
      menu,
      until,
      status,
      compared,
      record,
      invoke,
      ready,
    });
  } else {
    await comparisonWorkflows();
  }
}
async function comparisonWorkflows() {
  await menu('saveProject');
  await submitCreateProject(browser, project);
  await until('saved project', async () => {
    try {
      return JSON.parse(await readFile(project, 'utf8')).review;
    } catch {
      return false;
    }
  });
  const persisted = JSON.parse(await readFile(project, 'utf8'));
  assert.equal(persisted.version, 4);
  assert(persisted.review);
  await record(
    'Reviewer edit and project v4 save retain original identity and options',
  );
  await menu('openProject');
  await until('reopened review', async () => {
    const s = await status();
    return s.path === copy && s.review?.path === original && !s.review.dirty;
  });
  assert.equal((await compared()).statistics.changes, 1);
  await record('Saved subtitles-only review project reopens');
  await menu('openSubtitles');
  await chooseProjectReference(browser, 'Open without project');
  await until('received open', async () => (await status()).path === revised);
  await menu('compareOriginal');
  const changes = await compared();
  assert.deepEqual(
    changes.rows.map((c) => c.kind),
    ['split', 'timing', 'added', 'timing'],
  );
  await record('Author attaches original and sees split plus timing changes');
  await menu('openMedia');
  await until(
    'media loaded',
    async () =>
      (await invoke('media_action', { action: { kind: 'status' }, session: 0 }))
        .loaded,
  );
  await until('ghosts', () =>
    browser.execute(
      () => document.querySelectorAll('[data-preview-cue]').length > 0,
    ),
  );
  await menu('nextChange');
  await until('Original line', () =>
    browser.execute(() => !!document.querySelector('[aria-label="Original"]')),
  );
  await browser.saveScreenshot(join(root, 'author-with-ghosts.png'));
  await record(
    'Opening generated media adds waveform ghosts and Original line',
  );
  await browser.execute(() =>
    [...document.querySelectorAll('button')]
      .find((b) => b.textContent.trim().startsWith('compared with'))
      ?.click(),
  );
  await until('Changes visible', () =>
    browser.execute(
      () => !!document.querySelector('[aria-label="Changes"] article'),
    ),
  );
  const panel = browser.$('section[aria-label="Changes"]');
  await (await panel.$('[aria-label="Select Split change"]')).click();
  await until('split detail and fixed Revert header', () =>
    browser.execute(() => {
      const original = document.querySelector('[aria-label="Original"]');
      const header = original
        ?.querySelector('header button')
        ?.getBoundingClientRect();
      return (
        !!header &&
        header.bottom <= original.getBoundingClientRect().bottom + 1 &&
        original
          .querySelector('.compare .columns')
          ?.innerText.toLowerCase()
          .includes('revised')
      );
    }),
  );
  await browser.saveScreenshot(join(root, 'split-detail.png'));
  await (await browser.$('[data-cue-id="5"]')).click();
  await menu('previousChange');
  await until('previous from unchanged cue', () =>
    browser.execute(() =>
      [
        ...document.querySelectorAll(
          'section[aria-label="Changes"] article button[aria-pressed="true"]',
        ),
      ].some((b) => b.getAttribute('aria-label') === 'Select Added change'),
    ),
  );
  await (await panel.$('nav').$('button=Timing')).click();
  await until('Timing filter excludes insertion and split', () =>
    panel.$('button=Revert 4 Timing Changes').isExisting(),
  );
  await (await panel.$('button=Expand')).click();
  await until(
    'expanded individual changes',
    async () => (await panel.$$('article')).length === 4,
  );
  await (await panel.$('button=Collapse')).click();
  await (await panel.$('button*=Shifted 3 cues')).click();
  await until(
    'selected block',
    async () =>
      (await browser.$$('[data-cue-id][aria-pressed="true"]')).length === 3,
  );
  await browser.saveScreenshot(join(root, 'shift-block.png'));
  await (await panel.$('button=Revert Block')).click();
  await until('block reverted', async () => (await compared()).matched === 3);
  await click('Undo');
  await until('block restored', async () => (await compared()).matched === 6);
  await (await panel.$('button=Revert Block')).click();
  await until(
    'second block revert',
    async () => (await compared()).matched === 3,
  );
  await (await panel.$('nav').$('button=All')).click();
  await until('insertion visible', () => panel.$('button=Added').isExisting());
  await record(
    'Unrelated insertion, kind filters, selected-cue navigation, group span, fixed Revert header and shift block Revert/Undo',
  );
  await menu('play');
  await until(
    'playing',
    async () =>
      !(
        await invoke('media_action', { action: { kind: 'status' }, session: 0 })
      ).paused,
  );
  for (const kind of ['added', 'split', 'timing']) {
    await ready();
    await until(kind + ' Revert button', () =>
      browser.execute((kind) => {
        const article = [
          ...document.querySelectorAll('[aria-label="Changes"] article'),
        ].find(
          (a) =>
            a.querySelector('[data-kind]')?.getAttribute('data-kind') === kind,
        );
        const revert = [...(article?.querySelectorAll('button') ?? [])].find(
          (b) => b.textContent === 'Revert',
        );
        if (revert && !revert.disabled) {
          revert.click();
          return true;
        }
        return false;
      }, kind),
    );
    await until(
      kind + ' reverted',
      async () => !(await compared()).rows.some((c) => c.kind === kind),
    );
    await record('Author reverts ' + kind + ' during native playback');
  }
  assert.equal((await compared()).statistics.changes, 0);
  await until('Revert UI settled', () =>
    browser.execute(() => document.body.innerText.includes('No cue changes')),
  );
  receipt.undoBefore = await status();
  await click('Undo');
  await delay(300);
  receipt.undoAfter = await status();
  await save();
  await until(
    'Undo restored timing',
    async () => (await compared()).statistics.changes === 1,
  );
  await record('One Undo restores the timing change');
  await until('Report ready', () =>
    browser.execute(() =>
      [...document.querySelectorAll('button')].some(
        (b) =>
          b.textContent.trim() === 'Export Comparison Report…' && !b.disabled,
      ),
    ),
  );
  await click('Export Comparison Report…');
  await until('report disclosure', () =>
    browser.$('button=Export anyway').isExisting(),
  );
  await browser.$('dialog[open] input[maxlength]').setValue('Report reviewer');
  await click('Export anyway');
  await until('report file', async () => {
    try {
      return (await readFile(report, 'utf8')).includes('Subtitle comparison');
    } catch {
      return false;
    }
  });
  assert.equal(await readFile(original, 'utf8'), base);
  await record('HTML exported and original bytes remain unchanged');
  assert(
    await browser.execute(() => {
      const footer = document
        .querySelector('.editorfooter')
        ?.getBoundingClientRect();
      const editor = document.querySelector('.editor')?.getBoundingClientRect();
      return !!footer && !!editor && footer.bottom <= editor.bottom + 1;
    }),
    'Original line preserves visible editor footer',
  );
  await browser.saveScreenshot(join(root, 'review-final.png'));
  await menu('extractSubtitles');
  await until('track listing', () => browser.$('button=Extract').isEnabled());
  await click('Extract');
  await until('discard old review', () =>
    browser.$('dialog[open]').$('button=Discard changes').isExisting(),
  );
  await click('Discard changes');
  await until(
    'extracted document',
    async () => (await status()).extractedFrom?.media_path === embedded,
  );
  await menu('saveAs');
  await until(
    'saved extracted subtitles',
    async () => (await status()).path === extracted,
  );
  await menu('startReview');
  await until(
    'reviewed extracted copy',
    async () => (await status()).path === reviewed,
  );
  const timingDocument = await status();
  const initial = timingDocument.cues;
  await menu('scanScenes');
  const { session } = await invoke('media_action', {
    action: { kind: 'status' },
    session: 0,
  });
  // This comparison exercises the default checked rows of a completed scan.
  await until(
    'completed evidence for the extracted timing review',
    async () => {
      const quality = await invoke('quality_read', {
        request: {
          session,
          generation: timingDocument.generation,
          revision: timingDocument.revision,
          run: true,
          restart: false,
          offset: 0,
          limit: 0,
          metricsOffset: 0,
          metricsLimit: 0,
          selected: null,
          rule: null,
          severity: null,
          draft: null,
        },
      });
      return quality.sceneSnapshot?.coverage === 'complete';
    },
  );
  await menu('fixGaps');
  await openTimingDetails(browser);
  await acceptReview(browser, status, until);
  const afterGaps = (await status()).cues;
  assert.notDeepEqual(afterGaps, initial);
  await menu('snapShots');
  await openTimingDetails(browser);
  await acceptReview(browser, status, until);
  const final = (await status()).cues;
  assert.notDeepEqual(final, afterGaps);
  const expected = final.filter(
    (c, i) => c.startMs !== initial[i].startMs || c.endMs !== initial[i].endMs,
  );
  const result = await compared();
  assert.deepEqual(
    result.rows.map((c) => [
      c.kind,
      c.revised[0].cue_id,
      c.revised[0].start_ms,
      c.revised[0].end_ms,
    ]),
    expected.map((c) => ['timing', c.id, c.startMs, c.endMs]),
  );
  await browser.execute(() =>
    [...document.querySelectorAll('button')]
      .find((b) => b.textContent.trim().startsWith('compared with'))
      ?.click(),
  );
  await until(
    'combined Changes rows',
    async () =>
      (await browser.execute(
        () =>
          [
            ...document.querySelectorAll(
              'section[aria-label="Changes"] article button',
            ),
          ].filter(
            (b) => b.getAttribute('aria-label') === 'Select Timing change',
          ).length,
      )) === expected.length,
  );
  await browser.saveScreenshot(join(root, 'extracted-timing.png'));
  await record(
    'Extracted generated MKV track, Save As, Start Review, Fix Gaps and Snap to Scene Changes; exact timing rows match both edits',
  );
  for (const remaining of [1, 0]) {
    await click('Undo');
    await until(
      'undo combined timing change',
      async () => (await compared()).matched === remaining,
    );
  }
  await menu('shiftCues');
  const offset = await browser.$('[aria-label="Shift offset in milliseconds"]');
  await until('shift controls', () => offset.isExisting());
  await setReviewScope(browser, 'all');
  await offset.setValue('400');
  await until('shift proposal for the three scene cues', () =>
    browser
      .$('dialog[open][aria-labelledby="shift-title"] .apply')
      .getText()
      .then((t) => t === 'Apply 3 changes'),
  );
  await acceptReview(browser, status, until);
  await until('shifted scene forms one block', async () => {
    const r = await compared();
    return r.matched === 3 && r.blocks?.[0]?.block.delta_ms === 400;
  });
  await browser.execute(() =>
    [...document.querySelectorAll('button')]
      .find((b) => b.textContent.trim().startsWith('compared with'))
      ?.click(),
  );
  await until('block control', () =>
    browser.$('button=Revert Block').isExisting(),
  );
  await click('Revert Block');
  await until(
    'scene shift reverted',
    async () => (await compared()).matched === 0,
  );
  await click('Undo');
  await until(
    'Undo restores complete shifted scene',
    async () => (await compared()).blocks?.[0]?.block.delta_ms === 400,
  );
  await record(
    'Shifted three scene cues by +400 ms in Shift / Align Cues, reverted block, restored it with one Undo',
  );
  async function openPair(pair) {
    await menu('compareFiles');
    await until('discard previous review', () =>
      browser.$('dialog[open]').$('button=Discard changes').isExisting(),
    );
    await click('Discard changes');
    await until(
      'opened ' + pair,
      async () =>
        (await status()).review?.path === join(root, pair + '-original.srt'),
    );
    await compared();
  }
  await openPair('chorus');
  await until('expand surviving chorus', () =>
    panel.$('button=Expand').isExisting(),
  );
  await (await panel.$('button=Expand')).click();
  await until(
    'expanded chorus rows',
    async () => (await panel.$$('article')).length === 9,
  );
  const chorus = await browser.execute(() =>
    Array.from(
      document.querySelectorAll('section[aria-label="Changes"] article'),
      (row) => ({
        kind: row.querySelector('[data-kind]')?.textContent,
        times: row.querySelector('footer')?.innerText ?? '',
        original: row.querySelector('.orig')?.innerText,
      }),
    ),
  );
  assert.deepEqual(chorus.filter((row) => row.kind === 'Removed').length, 1);
  assert.equal(
    chorus.filter(
      (row) =>
        row.kind === 'Timing' && row.times.match(/\+0\.300 s/g)?.length === 2,
    ).length,
    8,
  );
  const repeated = (await panel.$$('article'))[3];
  await (await repeated.$('[aria-label="Select Timing change"]')).click();
  await until('Original shows the confirmed chorus offset', () =>
    browser.execute(() =>
      document
        .querySelector('[aria-label="Original"]')
        ?.innerText.includes('+0.300 s'),
    ),
  );
  await browser.saveScreenshot(join(root, 'chorus.png'));
  await record(
    'Expanded repeated chorus: removal at 00:04.000, eight +0.300 s pairs, selected cue Original shows +0.300 s',
  );
  await openPair('ad-break');
  const adLabel = 'Shifted 4 cues by +30.000 s (00:00:38,000 – 00:00:45,500)';
  await until('revised ad-break span', () =>
    panel.$('button=' + adLabel).isExisting(),
  );
  assert.equal((await panel.$$('article')).length, 1);
  await (await panel.$('button=' + adLabel)).click();
  await browser.saveScreenshot(join(root, 'ad-break.png'));
  await click('Revert Block');
  await until(
    'ad break reverted',
    async () => (await compared()).statistics.changes === 0,
  );
  await until('no visible changes', () =>
    browser.execute(() =>
      document
        .querySelector('section[aria-label="Changes"]')
        ?.innerText.includes('No cue changes'),
    ),
  );
  await click('Undo');
  await until('restored +30 s block', () =>
    panel.$('button=' + adLabel).isExisting(),
  );
  await record(
    'One +30 s ad-break block on the revised timeline; Revert Block cleared all four changes and one Undo restored it',
  );
  await openPair('short-rewrite');
  await checkShortRewrite(panel);
}

async function scenesWorkflow() {
  await menu('compareFiles');
  await until(
    'attached original',
    async () => (await status()).review?.path === original,
  );
  const before = await compared();
  const panel = browser.$('section[aria-label="Changes"]');
  await (await panel.$('.overview summary')).click();
  await click('Load scene cuts…');
  await until(
    'scene cut',
    async () => (await compared()).sceneWindows?.[0]?.markers[0]?.ms === 1100,
  );
  await ready();
  await (await panel.$('article details summary')).click();
  const contains = (label) =>
    until(label, async () => (await panel.getText()).includes(label));
  await contains('00:00:01,100 · original only');
  await contains('In +150 ms');
  await click('Export Comparison Report…');
  await until('report disclosure', () =>
    browser.$('button=Export anyway').isExisting(),
  );
  await browser.$('dialog[open] input[maxlength]').setValue('Reviewer');
  await click('Export anyway');
  await until('cut in report', async () =>
    (await readFile(report, 'utf8').catch(() => '')).includes(
      'Cut 00:00:01.100 · original only',
    ),
  );
  await ready();
  await click('Replace scene cuts…');
  await contains('00:00:02,050 · revised only');
  await ready();
  await click('Detach scene cuts');
  await contains('No scene cuts in this interval');
  const after = await compared();
  assert.deepEqual(after.rows, before.rows);
  assert.deepEqual(after.statistics, before.statistics);
  await record(
    'Loaded UTF-16 scene cuts, exported the original-only cut, replaced and detached without changing review rows',
  );
}

async function contextWorkflow() {
  const panel = async () => {
    if (
      !(await browser
        .$('section[aria-label="Translation reference"]')
        .isExisting())
    )
      await menu('translationReference');
    await until('Translation Reference', () =>
      browser.$('section[aria-label="Translation reference"]').isExisting(),
    );
    await ready();
  };
  const show = async (label) => {
    if (!(await browser.$('section[aria-label="Changes"]').isExisting()))
      await browser.execute(() =>
        [...document.querySelectorAll('button')]
          .find((b) => b.textContent.trim().startsWith('compared with'))
          ?.click(),
      );
    await until('reference text ' + label, () =>
      browser.execute(
        (label) =>
          document
            .querySelector('section[aria-label="Changes"] article .reference')
            ?.textContent.includes(label),
        label,
      ),
    );
  };
  await menu('compareFiles');
  await until(
    'original ready',
    async () => (await status()).review?.path === original,
  );
  const before = await compared();
  await panel();
  await click('Attach reference…');
  await until(
    'attached source',
    async () => (await status()).translation?.reference?.path === third,
  );
  await ready();
  await show('bonjour');
  await menu('saveProject');
  await submitCreateProject(browser, project);
  await until(
    'project saved',
    async () => !(await status()).translation?.dirty,
  );
  const saved = await status();
  await menu('openProject');
  await until('both references reopened', async () => {
    const s = await status();
    return (
      s.generation !== saved.generation &&
      s.translation?.reference?.path === third &&
      s.review?.path === original
    );
  });
  await ready();
  await show('bonjour');
  await record(
    'Translation reference and comparison original coexist through project reopen',
  );
  await click('Export Comparison Report…');
  await until('report disclosure', () =>
    browser.$('button=Export anyway').isExisting(),
  );
  await browser.execute(() =>
    [...document.querySelectorAll('dialog[open] label')]
      .find((l) => l.textContent.includes('Include matching translation'))
      ?.querySelector('input')
      .click(),
  );
  await browser.$('dialog[open] input[maxlength]').setValue('Reviewer');
  await click('Export anyway');
  await until('context report', async () =>
    (await readFile(report, 'utf8').catch(() => '')).includes(
      'Secret &lt;b&gt;bonjour&lt;/b&gt;',
    ),
  );
  await ready();
  await panel();
  await click('Options');
  await click('Replace reference…');
  await until(
    'source replaced',
    async () => (await status()).translation?.reference?.path === copy,
  );
  await ready();
  await show('replacement');
  await panel();
  await click('Options');
  await click('Detach reference');
  await until('detached', async () => !(await status()).translation?.reference);
  const after = await compared();
  assert.deepEqual(after.statistics, before.statistics);
  assert.deepEqual(
    after.rows.map((row) => row.key),
    before.rows.map((row) => row.key),
  );
  assert.equal((await status()).review.path, original);
  await record(
    'Opt-in HTML escapes source text. Replacement and detachment leave row keys and counts intact',
  );
}

async function legacyWorkflow() {
  async function choose(side, codec, sample, cancel = false) {
    const selector =
      'dialog[open] select[aria-label="Check ' + side + ' encoding"]';
    await until(side + ' encoding choice', () =>
      browser.execute(
        (selector, codec) => {
          const input = document.querySelector(selector);
          if (!input) return false;
          input.value = codec;
          input.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        },
        selector,
        codec,
      ),
    );
    await until('preview ' + sample, () =>
      browser.execute(
        (text) =>
          document
            .querySelector('dialog[open] pre')
            ?.textContent.includes(text),
        sample,
      ),
    );
    await (
      await browser
        .$('dialog[open]')
        .$('button=' + (cancel ? 'Cancel' : 'Use this encoding'))
    ).click();
  }
  async function discardReview() {
    await until('discard previous review', () =>
      browser.$('dialog[open]').$('button=Discard changes').isExisting(),
    );
    await click('Discard changes');
  }
  await menu('openSubtitles');
  await until('legacy guess', async () => (await status()).path === corrected);
  assert.equal((await status()).cues[0].text, 'Café 10¤');
  await browser.$('.editorfooter .codec').click();
  const latin9 = browser.$('dialog[open] input[value="iso-8859-15"]');
  await latin9.waitForExist();
  await latin9.click();
  await browser.$('dialog[open] button.primary').click();
  await until(
    'corrected reading',
    async () => (await status()).cues[0].text === 'Café 10€',
  );
  for (const swap of [true, false]) {
    const generation = (await status()).generation;
    await menu('compareFiles');
    await until('choose comparison order', () =>
      browser.$('dialog[open]').$('button=Swap').isExisting(),
    );
    await click(swap ? 'Swap' : 'Keep');
    if (!swap) await discardReview();
    await until('confirmed encoding follows its file', async () => {
      const current = await status();
      return (
        current.generation !== generation &&
        current.path === (swap ? corrected : unicode) &&
        current.review?.path === (swap ? unicode : corrected)
      );
    });
    assert.equal((await status()).cues[0].text, 'Café 10€');
    assert.equal((await compared()).statistics.changes, 0);
  }
  assert.deepEqual(await readFile(corrected), legacyBytes(10, '\xa4'));
  await record(
    'Reopened Latin-9 matches UTF-8 after both Swap and Keep without another encoding prompt',
  );
  await menu('compareFiles');
  await choose('original', 'iso-8859-15', 'Café 10€');
  await choose('revised', 'windows-1252', 'Café 10€');
  await discardReview();
  await until(
    'attached original',
    async () => (await status()).review?.path === original,
  );
  assert.equal((await compared()).statistics.changes, 0);
  const before = await status();
  assert.equal(before.decoding.codec, 'windows-1252');
  await menu('saveProject');
  await submitCreateProject(browser, project);
  await until('saved project', async () => !(await status()).review?.dirty);
  await menu('openProject');
  await until('reopened legacy project', async () => {
    const current = await status();
    return (
      current.generation !== before.generation &&
      current.review?.path === original
    );
  });
  assert.equal((await compared()).statistics.changes, 0);
  const reopened = await status();
  assert.equal(reopened.decoding.codec, before.decoding.codec);
  await record(
    'Independent Latin-9 and Windows-1252 choices compare equal through project reopen',
  );
  await menu('compareOriginal');
  await choose('original', 'iso-8859-15', 'Café 20€', true);
  await ready();
  assert.deepEqual((await status()).review, reopened.review);
  await menu('compareOriginal');
  await choose('original', 'iso-8859-15', 'Café 20€');
  await until(
    'attached other original',
    async () => (await status()).review?.path === copy,
  );
  assert.deepEqual(
    (await compared()).rows.map((row) => row.kind),
    ['text'],
  );
  assert.deepEqual((await status()).cues, reopened.cues);
  assert.deepEqual(await readFile(original), legacyBytes(10, '\xa4'));
  assert.deepEqual(await readFile(revised), legacyBytes(10, '\x80'));
  await record(
    'Cancel preserves review. Compare with Original changes only the reference and finds one edit',
  );
}

async function detectionWorkflow() {
  await menu('compareFiles');
  await until(
    'both files opened',
    async () => (await status()).review?.path === original,
  );
  const panel = browser.$('section[aria-label="Changes"]');
  assert.equal((await compared()).statistics.changes, 1);
  await until(
    'original and revised SRT labels and reading allowance',
    async () => {
      const card = await panel.$('article');
      const ids = await card.$$('.identifier').map((label) => label.getText());
      return (
        ids.join(',') === '#42,#87' &&
        (await card.getText()).includes('Insufficient reading time')
      );
    },
  );
  await record(
    'Review shows original #42, revised #87 and insufficient reading time for a 400 ms rewrite',
  );
  if (values.clipboard) {
    await click('Copy change');
    await until(
      'clipboard acknowledgment',
      async () =>
        (await panel.$('.copy-change [role="status"]').getText()) === 'Copied',
    );
    assert.equal(
      execFileSync('xclip', ['-selection', 'clipboard', '-out'], {
        encoding: 'utf8',
        timeout: 5000,
      }),
      'Original\n#42  00:00:01.000 → 00:00:01.400\nHello\n\nRevised\n#87  00:00:01.150 → 00:00:01.550\nBye\n\nIn +150 ms · Out +150 ms',
    );
    await record(
      'Independent X11 clipboard reader received the exact plain-text change',
    );
  }
  await checkShortRewrite(panel);
  const before = await status();
  await (await panel.$('.overview summary')).click();
  await click('Use strict comparison');
  await until(
    'strict settings applied',
    async () => (await status()).review?.options?.tolerance_ms === 0,
  );
  const after = await status();
  assert.equal(after.revision, before.revision);
  assert.deepEqual(after.cues, before.cues);
  assert.deepEqual(after.review.options, {
    tolerance_ms: 0,
    ignore_tags: false,
    ignore_whitespace: false,
    ignore_line_breaks: false,
  });
  assert.deepEqual(
    (await compared()).rows.map((row) => row.kind),
    ['text_and_timing', 'text_and_timing'],
  );
  await (await panel.$('nav').$('button=Text and timing')).click();
  await (await panel.$('.scope summary')).click();
  await (
    await panel.$('.scope label:first-of-type input[placeholder]')
  ).setValue('00:00:03.000');
  await click('Apply range');
  await until(
    'one combined edit in range',
    async () =>
      (await panel.$$('article')).length === 1 &&
      (await panel.$('.scope summary').getText()).includes(
        'Matches for revert · 1',
      ),
  );
  await click('Revert 1 Change');
  await until(
    'range reverted',
    async () => (await compared()).statistics.changes === 1,
  );
  const partial = await status();
  assert.deepEqual(partial.cues[0], after.cues[0]);
  assert.equal(partial.cues[1].text, 'Hello world');
  await click('Undo');
  await until(
    'range undo',
    async () => (await compared()).statistics.changes === 2,
  );
  assert.deepEqual((await status()).cues, after.cues);
  await click('Reset filters');
  await until(
    'both rows visible',
    async () => (await panel.$$('article')).length === 2,
  );
  await record(
    'Combined-only range reverts just the second edit, Undo restores both cues and reset shows both rows',
  );
  await menu('saveProject');
  await submitCreateProject(browser, project);
  await until(
    'saved strict project',
    async () => !(await status()).review?.dirty,
  );
  const persisted = JSON.parse(await readFile(project, 'utf8'));
  assert.deepEqual(persisted.review.options, after.review.options);
  await menu('openProject');
  await until('reopened strict project', async () => {
    const current = await status();
    return (
      current.generation !== after.generation &&
      current.review?.path === original
    );
  });
  assert.deepEqual((await status()).review.options, after.review.options);
  assert.equal((await compared()).statistics.changes, 2);
  if (values.clipboard) {
    if (!(await panel.isExisting()))
      await browser.execute(() =>
        [...document.querySelectorAll('button')]
          .find((b) => b.textContent.trim().startsWith('compared with'))
          ?.click(),
      );
    await until('display controls', () =>
      browser.$('.display-options').isExisting(),
    );
    const baseline = await status();
    const rows = (await compared()).rows;
    await browser.execute(() => {
      const options = document.querySelector('.display-options');
      options.open = true;
      for (const field of Array.from(options.querySelectorAll('input')).slice(
        0,
        3,
      ))
        field.click();
    });
    await until('saved display', async () => {
      const display = (await invoke('preferences_get')).reviewDisplay;
      return display.inline && !display.highlight && !display.identifiers;
    });
    const updated = await status();
    assert.deepEqual(updated.cues, baseline.cues);
    assert.deepEqual(updated.review, baseline.review);
    assert.equal(updated.revision, baseline.revision);
    assert.equal(updated.canUndo, baseline.canUndo);
    assert.deepEqual((await compared()).rows, rows);
    await record(
      'Display toggles preserve all keys, metrics, review state, undo and cues',
    );
  }
  await record(
    'Strict review exposes a one-tick and doubled-space edit without changing cues and survives project reopen',
  );
}

async function checkShortRewrite(panel) {
  for (const filter of ['Text', 'Timing']) {
    await (await panel.$('nav').$('button=' + filter)).click();
    await until(filter + ' finds one rewritten cue', async () => {
      const rows = await panel.$$('article');
      return (
        rows.length === 1 &&
        (await rows[0].getText()).match(/\+0\.150 s/g)?.length === 2
      );
    });
  }
  await (await panel.$('article button.select')).click();
  await until('rewrite selected', () =>
    browser.execute(() =>
      document
        .querySelector('[aria-label="Original"]')
        ?.innerText.includes('Hello'),
    ),
  );
  await (await panel.$('article button.revert')).click();
  await until(
    'rewrite reverted',
    async () => (await compared()).statistics.changes === 0,
  );
  await click('Undo');
  await until(
    'rewrite restored',
    async () => (await compared()).rows[0]?.kind === 'text_and_timing',
  );
  await record(
    'Short rewrite found by Text and Timing, selected, reverted and restored by Undo',
  );
}

async function quit() {
  const exited = () => app.exitCode !== null || app.signalCode !== null;
  try {
    await menu('quit');
    await until(
      'quit decision or app exit',
      async () =>
        exited() ||
        browser.execute(() => !!document.querySelector('dialog[open]')),
    );
    if (!exited()) await click('Discard changes');
  } catch (error) {
    // A confirmed quit may close the embedded driver before its WebDriver
    // response reaches the test. Accept it only if the owned process exits.
    await until('quit after driver disconnected', exited, 3000).catch(() => {
      throw error;
    });
  }
  await until('owned app exited', exited);
  assert.equal(app.exitCode, 0);
}
