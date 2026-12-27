import { chooseCommand } from './commands.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';

// On a freshly opened document the cue table publishes a numeric count only
// after it has indexed all findings, including their related cues.
export async function waitForIssueIndex(browser, until, affectedCues) {
  await until('complete issue index for the opened document', async () => {
    const failure = await browser.$('.check-error');
    if (await failure.isExisting()) throw new Error(await failure.getText());
    return browser.$(`button=${affectedCues} cues with issues`).isExisting();
  });
}

// Real component/IPC/file/CLI parity; no mocked quality reports or media needed.
export async function qualityChecking({
  browser,
  invoke,
  status,
  until,
  root,
  evidence,
  record,
  source,
  cli,
}) {
  const before = await status();
  const context = (await invoke('quality_settings')).current;
  const metrics = await browser.$('input[aria-label="Cue metrics"]');
  const initiallyVisible = await metrics.isSelected();
  if (!initiallyVisible) await metrics.click();
  const accepted = await browser.$('[aria-label="Accepted cue metrics"]');
  await until('accepted cue metrics', () => accepted.isExisting());
  await chooseCommand(browser, 'problems');
  const request = {
    session: 0,
    generation: before.generation,
    revision: before.revision,
    run: true,
    restart: false,
    offset: 0,
    limit: 200,
    metricsOffset: 0,
    metricsLimit: 200,
    selected: before.cues[0].id,
    rule: null,
    severity: null,
    draft: null,
  };
  const report = await until('real quality report', async () => {
    const value = await invoke('quality_read', { request });
    return value.phase === 'ready' && value;
  });
  const profilePath = join(root, 'active-quality.vsfpreset');
  await invoke('quality_profile_save', {
    path: profilePath,
    profile: context.profile,
  });
  const result = await new Promise((resolve, reject) => {
    execFile(
      cli,
      ['check', '--subtitles', source, '--profile', profilePath, '--json'],
      { timeout: 20_000, maxBuffer: 16 * 1024 * 1024 },
      (error, stdout, stderr) => {
        if (error && ![1, 3].includes(error.code)) reject(error);
        else
          resolve({
            code: error?.code ?? 0,
            report: JSON.parse(stdout),
            stderr,
          });
      },
    );
  });
  assert.equal(result.code, 3); // The selected SW-derived profile declares partial coverage.
  assert.equal(result.report.profileHash, report.profileHash);
  assert.deepEqual(result.report.profile, report.profile);
  assert.deepEqual(
    result.report.metrics,
    report.metrics.map((row) => row.data),
  );
  // Only the webview receives structured thresholds for localized display.
  const thresholds = [
    { kind: 'minimumRs', value: 5 },
    { kind: 'minimumMs', value: 167 },
  ];
  assert.equal(report.findings.length, thresholds.length);
  assert.deepEqual(
    result.report.findings,
    report.findings.map(({ expectation, ...finding }, index) => {
      assert.deepEqual(expectation, thresholds[index]);
      return finding;
    }),
  );
  assert.equal(result.report.affectedCues, report.affectedCues);
  assert.equal(result.report.complete, false);
  assert.match(
    await accepted.getText(),
    new RegExp(
      `CPS ${report.selected.data.cps.value.toFixed(1).replace('.', '\\.')}`,
    ),
  );
  assert.deepEqual(await status(), before);
  await writeFile(
    join(evidence, 'quality-cli-parity.json'),
    JSON.stringify({ cli: result, desktop: report }, null, 2),
  );

  const editor = await browser.$('[aria-label="Subtitle text"]');
  const text = '{\\i1}Draft tags\\N';
  await editor.setValue(text);
  const draft = await browser.$('[aria-label="Draft cue metrics"]');
  await until('labeled draft metrics', () => draft.isExisting());
  assert.match(await draft.getText(), /12 characters/);
  assert.deepEqual(await status(), before);
  const next = await browser.$('button=Next cue · F4');
  await until('problem navigation ready', () => next.isEnabled());
  const target = before.cues.find((cue) => String(cue.id) === report.nextCue);
  assert.ok(
    target && target.id !== before.cues[0].id,
    'Fixture needs a different next cue',
  );
  await next.click();
  await until(
    'problem navigation committed pending text',
    async () => (await status()).revision === before.revision + 1,
  );
  assert.equal((await status()).cues[0].text, text);
  await until(
    'same click selected the next problem cue',
    async () =>
      (await editor.getValue()) === target.text &&
      (await browser
        .$(`[data-cue-id="${target.id}"]`)
        .getAttribute('aria-pressed')) === 'true',
  );
  await (await browser.$('button=Undo')).click();
  await until(
    'quality edit restored',
    async () => (await status()).revision === before.revision + 2,
  );
  assert.deepEqual((await status()).cues, before.cues);
  assert.equal((await status()).dirty, before.dirty);
  await until(
    'settled selected metrics and findings',
    async () => (await next.isEnabled()) && (await accepted.isExisting()),
  );
  const layout = await browser.execute(() => ({
    controlsRight: document
      .querySelector('.cue-followbar')
      .getBoundingClientRect().right,
    tableRight: document.querySelector('.cue-table').getBoundingClientRect()
      .right,
    listHeight: document.querySelector('.cue-list').getBoundingClientRect()
      .height,
    editorHeight: document
      .querySelector('[aria-label="Subtitle text"]')
      .getBoundingClientRect().height,
  }));
  assert.ok(
    layout.controlsRight <= layout.tableRight + 1,
    'Metrics/review clipped cue controls',
  );
  assert.ok(layout.listHeight >= 64, 'Problems squeezed out the cue list');
  assert.ok(layout.editorHeight >= 34, 'Metrics squeezed out the text editor');
  await browser.execute(() => {
    document.querySelector(
      '[aria-label="Subtitle issues and fixes"] .findings',
    ).scrollTop = 0;
  });
  await browser.saveScreenshot(join(evidence, 'quality-problems.png'));
  await browser.execute(() => {
    const panel = document.querySelector(
      '[aria-label="Subtitle issues and fixes"] .findings',
    );
    panel.scrollTop = panel.scrollHeight;
  });
  await browser.saveScreenshot(join(evidence, 'quality-findings.png'));
  await (await browser.$('[aria-label="Close review panel"]')).click();
  if (!initiallyVisible) await metrics.click();
  await (await browser.$$('.cue-row'))[0].click();
  await until(
    'original cue selected',
    async () => (await editor.getValue()) === before.cues[0].text,
  );
  await record({
    step: 'real quality metrics/Problems/commit and navigate and executable CLI parity',
    findings: report.findingsCount,
    affectedCues: report.affectedCues,
    profileHash: report.profileHash,
    contentRestored: true,
    layout,
  });
}
