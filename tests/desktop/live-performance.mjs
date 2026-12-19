// Optional real desktop comparison. No external script is bundled with VSF.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, dirname, sep } from 'node:path';
import {
  makeClip,
  openClip,
  scrollDuringPlayback,
  splitAtCursor,
} from './live-playback.mjs';
import { sampleMemory } from './plugin-performance.mjs';

const revision = '4a1a08de95dc3580844dadd7d5fbcc26db8ffdbf';
const hash = (data) => createHash('sha256').update(data).digest('hex');
export async function stagePack(target) {
  const root = process.env.VSF_PUBLIC_JSPLUGIN;
  if (!root)
    throw new Error(
      'Set VSF_PUBLIC_JSPLUGIN to the pinned jsplugin directory.',
    );
  const digest = createHash('sha256');
  const files = (await readdir(root, { recursive: true }))
    .filter((name) => name.endsWith('.js'))
    .map((name) => name.split(sep).join('/'))
    .sort();
  for (const name of files) {
    const bytes = await readFile(join(root, name));
    digest
      .update(name + '\0')
      .update(bytes)
      .update('\0');
    await mkdir(dirname(join(target, name)), { recursive: true });
    await writeFile(join(target, name), bytes, { flag: 'wx' });
  }
  assert.equal(
    digest.digest('hex'),
    '28417df3fb399e92cb7d839a9f9d174ad2bfd4dfacbd44c27f7fa0326630afff',
    'Public pack changed. Use the pinned revision without newline conversion.',
  );
  return revision;
}

function subtitleFile() {
  const stamp = (ms) =>
    new Date(ms).toISOString().slice(11, 23).replace('.', ',');
  return Array.from({ length: 10000 }, (_, i) => {
    const start = 1000 + i * 2100;
    return `${i + 1}\n${stamp(start)} --> ${stamp(start + 1550 + (i % 5) * 60)}\n${i % 2 ? 'Je suis là.' : 'Léa, attends-moi !'} ${i + 1}\n\n`;
  }).join('');
}
function summary(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return {
    median:
      (sorted[Math.floor((sorted.length - 1) / 2)] +
        sorted[Math.floor(sorted.length / 2)]) /
      2,
    p95: sorted[Math.ceil(sorted.length * 0.95) - 1],
    max: sorted.at(-1),
    values,
  };
}

export async function livePerformance({
  launch,
  status,
  root,
  evidence,
  binary,
  menu,
  record,
  until,
  getPid,
  invoke,
}) {
  const pack = join(root, 'Règles VSS');
  await stagePack(pack);
  const source = join(root, 'dialogue.srt');
  const contents = subtitleFile();
  await writeFile(source, contents, { flag: 'wx' });
  const clip =
    process.env.VSF_LIVE_PLAYBACK === '1' ? await makeClip(root) : null;
  const browser = await launch([
    ...(clip ? [{ kind: 'media', path: clip }] : []),
    { kind: 'subtitles', path: source },
    { kind: 'pluginFolder', path: pack },
  ]);
  const report = {
    revision,
    binarySha256: hash(await readFile(binary)),
    runnerSha256: hash(
      await readFile(
        join(dirname(binary), process.platform === 'win32' ? 'vsf.exe' : 'vsf'),
      ),
    ),
    sourceSha256: hash(contents),
    clipSha256: clip ? hash(await readFile(clip)) : null,
    trials: [],
  };
  const save = () =>
    writeFile(
      join(evidence, 'live-performance.json'),
      JSON.stringify(report, null, 2) + '\n',
    );
  const click = (label) =>
    until(label, () =>
      browser.execute((label) => {
        const button = [...document.querySelectorAll('button')].find(
          (b) =>
            !b.disabled &&
            b.textContent.trim() === label &&
            b.getClientRects().length,
        );
        if (!button) return false;
        button.click();
        return true;
      }, label),
    );
  const ready = () =>
    until('workspace ready', () =>
      browser.execute(
        () =>
          !document.querySelector('dialog[open]') &&
          document.querySelector('main')?.getAttribute('aria-busy') === 'false',
      ),
    );
  const settled = (columns) =>
    until('live feedback', () =>
      browser.execute((columns) => {
        const live = document.querySelector(
          '[aria-label="Live plugin feedback"]',
        );
        const status = live?.querySelector('span')?.textContent.trim();
        if (live?.querySelectorAll('button').length === 2)
          throw new Error(status);
        const cells = [
          ...document.querySelectorAll('.cue-row.selected .plugin-value'),
        ].map((e) => e.textContent.trim());
        if (
          !status ||
          status === '…' ||
          cells.length !== columns ||
          cells.includes('…')
        )
          return null;
        return { status, cells };
      }, columns),
    );

  const playTrial = clip
    ? await openClip({ browser, invoke, menu, until, ready })
    : null;
  await menu('openSubtitles');
  await until('10k loaded', () =>
    browser.execute(
      () =>
        document.querySelector('[aria-label="Subtitle text"]')?.value ===
        'Léa, attends-moi ! 1',
    ),
  );
  await ready();
  await menu('plugins');
  await click('Import VSS folder…');
  await click('Trust and import');
  await until('general entry', () =>
    browser.execute(() => {
      const entries = document.querySelectorAll(
        '.checker button[aria-pressed]',
      );
      if (entries.length !== 16) return false;
      const entry = [...entries].find((b) =>
        b.title.includes('general_plugin.js'),
      );
      if (!entry || entry.disabled) return false;
      entry.click();
      return true;
    }),
  );
  await browser.execute(() => {
    document
      .querySelector('[aria-label="Plugin RS target index"]')
      .closest('details').open = true;
    const input = document.querySelector(
      '[aria-label="Plugin RS target index"]',
    );
    input.value = '0';
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('Run checker');
  report.manual = await until('inspect public pack', () =>
    browser.execute(() => {
      const err = document.querySelector('dialog [role="alert"]');
      if (err) throw new Error(err.textContent);
      const status = document
        .querySelector('.general .status-text')
        ?.textContent.trim();
      if (!status) return null;
      return {
        status,
        cells: [...document.querySelectorAll('.general dd')].map((c) =>
          c.textContent.trim().replace(/^≈\s*/, ''),
        ),
      };
    }),
  );
  assert.equal(report.manual.cells.length, 8);
  await click('Close plugins');
  await ready();
  await save();
  const trial = async (mode, columns) => {
    const memory = await sampleMemory(getPid());
    const result = { mode };
    try {
      const timing = await browser.execute(async () => {
        const editor = document.querySelector('[aria-label="Subtitle text"]');
        const row = () => document.querySelector('.cue-row.selected');
        const frame = () =>
          new Promise((resolve) => requestAnimationFrame(resolve));
        const measurements = { navigation: [], typing: [], jumps: [] };
        const key = async (key, number, series) => {
          const current = row();
          if (!current) throw new Error('Missing selected cue');
          current.focus({ preventScroll: true });
          const start = performance.now();
          current.dispatchEvent(
            new KeyboardEvent('keydown', {
              key,
              bubbles: true,
              cancelable: true,
            }),
          );
          do {
            await frame();
            if (performance.now() - start > 1500)
              throw new Error(
                'Navigation stalled at ' + number + ': ' + editor.value,
              );
          } while (
            !editor.value.endsWith(' ' + number) ||
            !row() ||
            row() === current
          );
          series.push(performance.now() - start);
        };
        for (let i = 2; i <= 25; ++i)
          await key('ArrowDown', i, measurements.navigation);
        await key('End', 10000, measurements.jumps);
        await key('Home', 1, measurements.jumps);
        editor.focus();
        const original = editor.value;
        for (let i = 1; i <= 20; ++i) {
          const start = performance.now();
          editor.value = original + 'é'.repeat(i);
          editor.dispatchEvent(new Event('input', { bubbles: true }));
          await frame();
          if (
            document.activeElement !== editor ||
            editor.value !== original + 'é'.repeat(i)
          )
            throw new Error('Typing lost focus or text');
          measurements.typing.push(performance.now() - start);
        }
        editor.value = original;
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        await frame();
        return measurements;
      });
      result.navigationMs = summary(timing.navigation);
      result.typingMs = summary(timing.typing);
      result.endHomeMs = timing.jumps;
      await until('original cue committed', () =>
        browser.execute(
          () =>
            document.querySelector('[aria-label="Subtitle text"]')?.value ===
              'Léa, attends-moi ! 1' &&
            /(Saved|Unsaved changes)$/.test(
              document
                .querySelector('.editorfooter .edit-status')
                ?.textContent.trim(),
            ),
        ),
      );
      await ready();
      if (mode !== 'off') {
        const data = await settled(columns);
        assert.equal(data.status, report.manual.status);
        if (columns) assert.deepEqual(data.cells, report.manual.cells);
        result.live = data;
      }
      if (playTrial)
        result.playback = await playTrial({
          mode,
          columns,
          settled,
          manual: report.manual,
          click,
        });
    } finally {
      await memory.stop();
      result.memory = memory.report;
      report.trials.push(result);
      await save();
    }
    await record({ step: 'Live benchmark ' + mode });
  };
  await trial('off', 0);
  await menu('plugins');
  await click('Run checker');
  await until('enable live', () =>
    browser.execute(() => {
      const input = document.querySelector(
        '[aria-label="Live feedback for this document"]',
      );
      if (!input || input.disabled) return false;
      input.click();
      return true;
    }),
  );
  await click('Close plugins');
  await ready();
  // WebView storage can retain column choices between benchmark runs even
  // when the application data directory is new. Set both layouts via the UI.
  const showColumns = async (visible) => {
    await click('Columns ▾');
    await until('select columns', () =>
      browser.execute((visible) => {
        const columns = document.querySelectorAll(
          'input[aria-label^="Show VSS "]',
        );
        if (columns.length !== 8) return false;
        for (const box of columns) if (box.checked !== visible) box.click();
        return true;
      }, visible),
    );
    await click('Done');
    await ready();
    await settled(visible ? 8 : 0);
  };
  await showColumns(false);
  await trial('status', 0);
  await showColumns(true);
  await trial('columns', 8);
  for (const theme of ['dark', 'light']) {
    await menu(theme === 'dark' ? 'themeDark' : 'themeLight');
    await until(theme, () =>
      browser.execute(
        (theme) => document.documentElement.dataset.theme === theme,
        theme,
      ),
    );
    await ready();
    await settled(8);
    // Dataset changes precede the color transitions on buttons and rows.
    await browser.execute(async () => {
      await document.fonts.ready;
      await new Promise((resolve) => requestAnimationFrame(resolve));
      await Promise.allSettled(
        document
          .getAnimations()
          .filter((animation) => animation instanceof CSSTransition)
          .map((animation) => animation.finished),
      );
    });
    await browser.saveScreenshot(join(evidence, 'live-' + theme + '.png'));
  }
  // A stale first-cue result could otherwise survive the round trip above.
  const select = async (index, text) => {
    const stable = await browser.execute(async (index) => {
      const values = () =>
        [...document.querySelectorAll('.cue-row')]
          .slice(0, 2)
          .flatMap((row) =>
            [...row.querySelectorAll('.plugin-value')].map((cell) =>
              cell.textContent.trim(),
            ),
          );
      const before = values();
      document.querySelectorAll('.cue-row')[index].click();
      await new Promise((resolve) => requestAnimationFrame(resolve));
      return { before, after: values() };
    }, index);
    assert.equal(stable.before.length, 16);
    assert.ok(!stable.before.includes('…'));
    assert.deepEqual(
      stable.after,
      stable.before,
      'Navigation blanked or changed cached VSS values',
    );
    await until('select cue ' + text, () =>
      browser.execute(
        (text) =>
          document.querySelector('[aria-label="Subtitle text"]')?.value ===
          text,
        text,
      ),
    );
    return settled(8);
  };
  report.second = await select(1, 'Je suis là. 2');
  assert.match(report.second.status, /CPS:\s+8\.1\s/);
  assert.equal(report.second.cells[2], '8.1');
  assert.deepEqual(await select(0, 'Léa, attends-moi ! 1'), report.manual);
  await save();
  if (
    await browser.execute(() =>
      document
        .querySelector('.editorfooter .edit-status')
        .textContent.includes('Unsaved changes'),
    )
  ) {
    await menu('save');
    await until('save restored cue', () =>
      browser.execute(() =>
        document
          .querySelector('.editorfooter .edit-status')
          .textContent.trim()
          .endsWith('Saved'),
      ),
    );
  }
  if (clip) {
    report.scroll = await scrollDuringPlayback({
      browser,
      invoke,
      menu,
      until,
      ready,
    });
    await save();
    report.split = await splitAtCursor({
      invoke,
      browser,
      status,
      until,
      ready,
      click,
      evidence,
    });
    await save();
  }
}
