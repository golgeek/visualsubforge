import { recoverDocument } from './recovery-driver.mjs';
import { previewAcknowledged } from './preview-acknowledgement.mjs';
import { submitCreateProject } from './create-project.mjs';
import { commitCue, discardCue } from './editor-input.mjs';
// Real WebView/Rust/files and native preview. Supplied chooser results/DOM input
// do not establish actual OS picker or physical keyboard/device acceptance.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  access,
  readFile,
  readdir,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
const run = promisify(execFile);
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex');
async function absent(path) {
  try {
    await access(path);
    return false;
  } catch (error) {
    if (error.code === 'ENOENT') return true;
    throw error;
  }
}

export async function translationWorkflow({
  restart,
  root,
  evidence,
  menu,
  invoke,
  status,
  until,
  record,
  binary,
}) {
  const report = {
    status: 'running',
    binary,
    binarySha256: hash(await readFile(binary)),
    scope:
      'Actual WebView/Rust/files, native target preview acknowledgments, four-format copy/edit/history/project/recovery and mixed-format reference attachment. File choices and DOM input are supplied; OS picker/native-window observations are separate.',
    cases: [],
    captures: [],
  };
  const save = () =>
    writeFile(
      join(evidence, 'translation.json'),
      JSON.stringify(report, null, 2) + '\n',
    );
  const video = join(root, 'translation-video.mkv');
  await run(
    process.env.VSF_FFMPEG ?? 'ffmpeg',
    [
      '-v',
      'error',
      '-nostdin',
      '-f',
      'lavfi',
      '-i',
      'color=c=black:s=640x360:r=24:d=10',
      '-c:v',
      'libx264',
      '-preset',
      'ultrafast',
      '-threads',
      '1',
      video,
    ],
    { timeout: 30000 },
  );
  let browser;
  const media = () =>
    invoke('media_action', { action: { kind: 'status' }, session: 0 });
  const documentIs = (label, probe) =>
    until(label, async () => {
      const doc = await status();
      return probe(doc) && doc;
    });
  const ready = async () => {
    await browser.execute(
      () =>
        new Promise((r) =>
          requestAnimationFrame(() => requestAnimationFrame(r)),
        ),
    );
    return until('translation workspace ready', () =>
      browser.execute(
        () =>
          document.querySelector('main')?.getAttribute('aria-busy') ===
            'false' && !document.querySelector('dialog[open]'),
      ),
    );
  };
  const click = (label) =>
    until(`enabled ${label}`, () =>
      browser.execute((label) => {
        const button = [
          ...document.querySelectorAll('button:not(dialog:not([open]) button)'),
        ].find((b) => b.textContent.trim() === label && !b.disabled);
        if (!button) return false;
        button.click();
        return true;
      }, label),
    );
  const input = (label, value) =>
    browser.execute(
      (label, value) => {
        const element = document.querySelector(`[aria-label="${label}"]`);
        if (!element) throw new Error(`Missing ${label}`);
        element.value = value;
        element.dispatchEvent(new Event('input', { bubbles: true }));
      },
      label,
      value,
    );
  const editorText = () =>
    browser.execute(
      () => document.querySelector('[aria-label="Subtitle text"]').value,
    );
  const panelText = () =>
    browser.execute(
      () =>
        document.querySelector('[aria-label="Translation reference"]')
          ?.textContent ?? '',
    );
  const footer = () =>
    browser.$('footer [role="status"]').then((e) => e.getText());
  const panel = async () => {
    if (await browser.$('[aria-label="Translation reference"]').isExisting())
      return;
    await menu('translationReference');
    await until('reference panel', () =>
      browser.$('[aria-label="Translation reference"]').isExisting(),
    );
  };
  const direction = { source: 'zh-Hant-TW', target: 'fr-CA' };
  const applyLanguages = async ({ source, target }) => {
    await panel();
    await click('Options');
    await until('subtitle languages', () =>
      browser.$('[aria-label="Source language"]').isExisting(),
    );
    await input('Source language', source);
    await input('Target language', target);
    await click('Apply languages');
    await documentIs(
      'accepted translation languages',
      (d) =>
        d.translation?.languages.source === source &&
        d.translation.languages.target === target,
    );
    await ready();
    await click('Options');
  };
  const offset = async (value) => {
    await panel();
    if (
      !(await browser
        .$('[aria-label="Reference offset in milliseconds"]')
        .isExisting())
    )
      await click('Options');
    await input('Reference offset in milliseconds', String(value));
    await click('Apply offset');
    const doc = await documentIs(
      'accepted reference offset',
      (d) => d.translation?.reference?.offsetMs === value,
    );
    await ready();
    return doc;
  };
  const browse = async () => {
    await panel();
    await browser.execute(() => {
      const select = document.querySelector('[aria-label="Reference view"]');
      select.selectedIndex = 1;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await until('reference browse rows', () =>
      browser
        .$('[aria-label="Reference cues"] button:first-child')
        .isExisting(),
    );
    await (
      await browser.$('[aria-label="Reference cues"] button:first-child')
    ).click();
    await until('raw/reading reference view', () =>
      browser.$('[aria-label="Selected reference cue"]').isExisting(),
    );
  };
  const preview = async () => {
    const doc = await status();
    const { session } = await media();
    await invoke('media_action', {
      action: { kind: 'seek', seconds: doc.cues[0].startMs / 1000 + 0.1 },
      session,
    });
    return until('native translation target preview', async () => {
      const m = await media();
      assert.equal(m.error, null);
      assert.equal(m.subtitlePreviewError, null);
      return previewAcknowledged(m, session, doc) && m.paused && m;
    });
  };
  const capture = async (label) => {
    await browser.saveScreenshot(join(evidence, `${label}-webview.png`));
    const item = { label, document: await status(), media: await media() };
    report.captures.push(item);
    await save();
    const labels = process.env.VSF_TRANSLATION_CAPTURE_LABELS?.split(',');
    if (
      process.env.VSF_TRANSLATION_CAPTURE === '1' &&
      (!labels || labels.includes(label))
    ) {
      await writeFile(
        join(evidence, 'capture-request.json'),
        JSON.stringify(item, null, 2),
      );
      console.log(
        `Native translation capture ready: ${label}; evidence: ${evidence}`,
      );
      await until(
        `native observation ${label}`,
        async () => {
          try {
            return (
              JSON.parse(
                await readFile(join(evidence, 'capture-ack.json'), 'utf8'),
              ).label === label
            );
          } catch (error) {
            if (error.code === 'ENOENT') return false;
            throw error;
          }
        },
        60000,
      );
    }
  };
  try {
    for (const format of ['srt', 'ass', 'ssa', 'vtt']) {
      const source = join(root, `原文-${format}.${format}`),
        target = join(root, `target-${format}.${format}`),
        project = join(root, `translation-${format}.vsfproject`),
        relocated = join(root, `relocated-${format}.${format}`),
        recovered = join(root, `recovered-${format}.${format}`),
        recoveredProject = join(root, `recovered-${format}.vsfproject`);
      const original =
        format === 'srt'
          ? '1\n00:00:01,000 --> 00:00:03,000\n{\\an8}<i>世界</i> <img src=x onerror=alert(1)>\n\n2\n00:00:01,000 --> 00:00:04,000\nOverlapping source\n\n'
          : await readFile(
              resolve(`tests/fixtures/subtitles/styles.${format}`),
              'utf8',
            );
      await writeFile(source, original);
      const special = format === 'srt';
      browser = await restart([
        { kind: 'media', path: video },
        { kind: 'subtitles', path: source },
        { kind: 'saveSubtitles', path: source },
        {
          kind: 'saveSubtitles',
          path: join(root, 'missing-parent', `target.${format}`),
        },
        { kind: 'saveSubtitles', path: target },
        { kind: 'project', path: project },
        ...(special
          ? [
              { kind: 'project', path: project },
              { kind: 'project', path: project },
              { kind: 'project', path: project },
              { kind: 'subtitles', path: relocated },
              { kind: 'saveSubtitles', path: source },
            ]
          : []),
      ]);
      await menu('openMedia');
      await until(
        'native translation media',
        async () => (await media()).loaded,
      );
      await until('frontend media readiness', () =>
        browser.$('button[aria-label="Play"]').isEnabled(),
      );
      await ready();
      await panel();
      await click('Start target copy…');
      const copied = await documentIs(
        'independent source copy',
        (d) =>
          d.loaded &&
          d.requiresSaveAs &&
          d.translation?.reference?.path === source,
      );
      await ready();
      assert.equal(copied.path, null);
      assert.equal(copied.format?.name ?? 'srt', format);
      assert.equal(copied.translation.reference.sha256, hash(original));
      assert.ok(copied.cues.length >= 2);
      const first = copied.cues[0],
        firstText = first.text;
      await menu('saveAs');
      await until('reference overwrite refused', async () =>
        /reference|source|original/i.test(await footer()),
      );
      await ready();
      assert.equal(await readFile(source, 'utf8'), original);
      await menu('saveAs');
      await until('invalid target destination refused', async () =>
        /directory|No such|cannot/i.test(await footer()),
      );
      await ready();
      assert.equal((await status()).requiresSaveAs, true);
      await menu('saveAs');
      await documentIs(
        'separate target saved',
        (d) => d.path === target && !d.requiresSaveAs,
      );
      await ready();
      assert.equal(await readFile(target, 'utf8'), original);
      const translatedText = `Translated ${firstText}`;
      // Keep a real incomplete timing draft through both context changes.
      // A complete edit can commit automatically after a 700 ms pause.
      const start = await browser.$('[aria-label="Cue start"]').getValue();
      await input('Cue start', '00:00:');
      await input('Subtitle text', translatedText);
      const beforeOffset = await status();
      if (special) await applyLanguages(direction);
      await offset(-1500);
      assert.equal(await editorText(), translatedText);
      assert.deepEqual((await status()).cues, beforeOffset.cues);
      assert.equal((await status()).revision, beforeOffset.revision);
      await browse();
      assert.equal(
        await browser
          .$('[aria-label="Selected reference cue"] img')
          .isExisting(),
        false,
      );
      assert.ok(
        (
          await browser.$('[aria-label="Selected reference cue"]').getText()
        ).includes(firstText),
      );
      assert.equal(await editorText(), translatedText);
      assert.equal(
        await browser.$('[aria-label="Cue start"]').getValue(),
        '00:00:',
      );
      await input('Cue start', start);
      await commitCue(browser);
      const edited = await documentIs(
        'translation edit accepted',
        (d) => d.cues[0].text === translatedText && d.canUndo,
      );
      await ready();
      await click('Undo');
      await documentIs(
        'translation Undo',
        (d) => d.revision === edited.revision + 1,
      );
      await ready();
      assert.deepEqual((await status()).cues, copied.cues);
      assert.equal((await status()).translation.reference.offsetMs, -1500);
      await click('Redo');
      await documentIs(
        'translation Redo',
        (d) => d.cues[0].text === translatedText,
      );
      await ready();
      await menu('save');
      await submitCreateProject(browser, project);
      await documentIs('translated target saved', (d) => !d.dirty);
      await ready();
      const translated = original.replace(firstText, translatedText);
      assert.equal(await readFile(target, 'utf8'), translated);
      assert.equal(await readFile(source, 'utf8'), original);
      await until(
        'translation project saved',
        async () => !(await absent(project)),
      );
      await ready();
      const data = JSON.parse(await readFile(project, 'utf8'));
      assert.equal(data.version, special ? 10 : 2);
      assert.deepEqual(
        data.translation.languages,
        special ? direction : undefined,
      );
      assert.equal(data.translation.reference.sha256, hash(original));
      assert.equal(data.translation.reference.offsetMs, -1500);
      assert.equal(
        data.translation.copiedFrom.path,
        `原文-${format}.${format}`,
      );
      assert.equal((await status()).translation.dirty, false);
      const generation = (await status()).generation;
      await menu('openProject');
      await documentIs(
        'translation project restored',
        (d) =>
          d.generation > generation &&
          d.translation?.reference?.sha256 === hash(original),
      );
      await ready();
      assert.equal((await status()).cues[0].text, translatedText);
      assert.equal((await status()).translation.reference.offsetMs, -1500);
      if (special)
        assert.deepEqual((await status()).translation.languages, direction);
      const observed = await preview();
      await browse();
      await capture(`translation-${format}-restored`);
      let capturedReference = original,
        referencePath = source;
      if (special) {
        const changed = original.replace(
          firstText,
          `Changed reference ${firstText}`,
        );
        await writeFile(source, changed);
        await input('Cue start', '00:00:');
        await input(
          'Subtitle text',
          'Protect draft across reference preflight',
        );
        const before = await status(),
          session = (await media()).session;
        await menu('openProject');
        await until('changed reference prompt', () =>
          browser
            .$('dialog[aria-labelledby="project-reference-title"][open]')
            .isExisting(),
        );
        await click('Cancel Open');
        await ready();
        assert.deepEqual(await status(), before);
        assert.equal(
          await browser.$('[aria-label="Cue start"]').getValue(),
          '00:00:',
        );
        assert.equal(
          await editorText(),
          'Protect draft across reference preflight',
        );
        assert.equal((await media()).session, session);
        await discardCue(browser);
        await menu('openProject');
        await until('explicit reference reload', () =>
          browser.$('button=Reload Changed Reference').isExisting(),
        );
        await click('Reload Changed Reference');
        await documentIs(
          'changed reference adopted explicitly',
          (d) => d.translation?.reference?.sha256 === hash(changed),
        );
        await ready();
        assert.equal((await status()).translation.dirty, true);
        assert.deepEqual((await status()).translation.languages, {
          ...direction,
          source: null,
        });
        await applyLanguages(direction);
        await menu('saveProject');
        await documentIs(
          'reloaded identity persisted',
          (d) => !d.translation.dirty,
        );
        await ready();
        await writeFile(relocated, changed);
        await unlink(source);
        await menu('openProject');
        await until('missing reference prompt', () =>
          browser
            .$('dialog[aria-labelledby="project-reference-title"][open]')
            .isExisting(),
        );
        await click('Choose Reference…');
        await documentIs(
          'missing reference relocated explicitly',
          (d) => d.translation?.reference?.path === relocated,
        );
        await ready();
        assert.equal((await status()).translation.dirty, true);
        assert.deepEqual((await status()).translation.languages, direction);
        await menu('saveProject');
        await documentIs('relocation persisted', (d) => !d.translation.dirty);
        await ready();
        await menu('saveAs');
        await until('deleted copied origin protected', async () =>
          /reference|source|original/i.test(await footer()),
        );
        await ready();
        assert.equal(await absent(source), true);
        await writeFile(source, original);
        capturedReference = changed;
        referencePath = relocated;
      }
      // Recovery must keep an exact captured reference even if it disappears.
      const current = await status();
      await (await browser.$(`[data-cue-id="${current.cues[0].id}"]`)).click();
      await until(
        'first target cue selected',
        async () => (await editorText()) === translatedText,
      );
      const recoveryText = `Recovered ${firstText}`;
      await input('Subtitle text', recoveryText);
      await commitCue(browser);
      await documentIs(
        'recovery target edit',
        (d) => d.cues[0].text === recoveryText,
      );
      await ready();
      const recovery = await offset(-3000);
      await until('reference-aware recovery checkpoint', async () => {
        for (const entry of await readdir(join(root, 'recovery-v1'), {
          withFileTypes: true,
        })) {
          if (!entry.isDirectory()) continue;
          try {
            const stored = JSON.parse(
              await readFile(
                join(root, 'recovery-v1', entry.name, 'snapshot.json'),
                'utf8',
              ),
            );
            if (
              stored.source_path === target &&
              stored.generation === recovery.generation &&
              stored.revision === recovery.revision &&
              stored.accepted_srt ===
                original.replace(firstText, recoveryText) &&
              (!special ||
                (stored.version === 11 &&
                  stored.translation?.languages?.source === direction.source &&
                  stored.translation.languages.target === direction.target)) &&
              stored.translation?.reference?.offset_ms === -3000 &&
              stored.translation.reference.text === capturedReference
            )
              return true;
          } catch (error) {
            if (error.code !== 'ENOENT') throw error;
          }
        }
        return false;
      });
      await unlink(referencePath);
      const external = original.replace(
        firstText,
        `External target ${firstText}`,
      );
      await writeFile(target, external);
      browser = await restart([
        { kind: 'saveSubtitles', path: source },
        { kind: 'saveSubtitles', path: target },
        { kind: 'saveSubtitles', path: recovered },
      ]);
      await recoverDocument(browser, until, target);
      const restored = await documentIs(
        'captured translation recovered',
        (d) =>
          d.requiresSaveAs &&
          d.cues[0]?.text === recoveryText &&
          d.translation?.reference?.sha256 === hash(capturedReference),
      );
      await ready();
      assert.equal(restored.canUndo, false);
      assert.deepEqual(restored.cues, recovery.cues);
      assert.equal(restored.translation.reference.offsetMs, -3000);
      if (special) assert.deepEqual(restored.translation.languages, direction);
      assert.equal(await absent(referencePath), true);
      await browse();
      assert.ok((await panelText()).includes('Reading text'));
      await menu('saveAs');
      await until('recovered copy origin protected', async () =>
        /reference|source|original/i.test(await footer()),
      );
      await ready();
      await menu('saveAs');
      await until('recovered external target preserved', async () =>
        /changed on disk/i.test(await footer()),
      );
      await ready();
      assert.equal(await readFile(target, 'utf8'), external);
      await menu('saveAs');
      await documentIs(
        'recovered separate target saved',
        (d) => d.path === recovered && !d.requiresSaveAs && !d.dirty,
      );
      await ready();
      assert.equal(
        await readFile(recovered, 'utf8'),
        original.replace(firstText, recoveryText),
      );
      await writeFile(referencePath, capturedReference);
      await menu('saveProject');
      await submitCreateProject(browser, recoveredProject);
      await until(
        'subtitle-only recovered project saved',
        async () => !(await absent(recoveredProject)),
      );
      await ready();
      const recoveredData = JSON.parse(
        await readFile(recoveredProject, 'utf8'),
      );
      assert.equal(recoveredData.mediaPath, null);
      assert.equal(
        recoveredData.translation.reference.sha256,
        hash(capturedReference),
      );
      assert.equal((await status()).translation.dirty, false);
      await writeFile(source, original);
      report.cases.push({
        format,
        sourceSha256: hash(original),
        copiedWithoutLoss: true,
        historyAndDraftPreserved: true,
        protectedSourceAndFailedSave: true,
        project: data,
        recoveredProject: recoveredData,
        changedAndRelocatedReference: special,
        missingReferenceRecovery: true,
        preview: observed,
      });
      await save();
      await record({
        step: `translation ${format} copy/history/project/source protection/recovery`,
      });
    }
    // Existing ASS target and a WebVTT reference remain distinct formats and histories.
    const memory = join(root, 'Série.vsftm');
    const moved = join(root, 'restored.vsftm');
    const memoryControls = async () => {
      await panel();
      await browser.execute(() => {
        document
          .querySelector('.translation .memory > button[aria-expanded="false"]')
          ?.click();
      });
    };
    const mixed = join(root, 'mixed-target.ass'),
      mixedProject = join(root, 'mixed.vsfproject');
    const ass = await readFile(join(root, '原文-ass.ass'), 'utf8'),
      reference = join(root, '原文-vtt.vtt');
    await writeFile(mixed, ass);
    browser = await restart([
      { kind: 'subtitles', path: mixed },
      { kind: 'subtitles', path: reference },
      { kind: 'createTranslationMemory', path: memory },
    ]);
    await menu('openSubtitles');
    const before = await documentIs(
      'mixed target opened',
      (d) => d.path === mixed,
    );
    await ready();
    await panel();
    await input('Cue start', '00:00:');
    await input('Subtitle text', 'Unapplied mixed-format translation');
    await click('Attach reference…');
    await documentIs(
      'mixed reference attached',
      (d) => d.translation?.reference?.format === 'vtt',
    );
    await ready();
    await applyLanguages({
      source: direction.target,
      target: direction.source,
    });
    await offset(125);
    await click('Options');
    await memoryControls();
    await click('Create memory…');
    await documentIs(
      'new memory attached',
      (d) => d.translation?.memoryPath === memory,
    );
    await ready();
    const bytes = await readFile(memory, 'utf8');
    const header = JSON.parse(bytes);
    assert.equal(header.records, 0);
    assert.equal(header.format, 'vsfTranslationMemory');
    await click('Options');
    assert.equal(
      await browser.$('[aria-label="Cue start"]').getValue(),
      '00:00:',
    );
    assert.equal(await editorText(), 'Unapplied mixed-format translation');
    assert.deepEqual((await status()).cues, before.cues);
    assert.deepEqual((await status()).format, before.format);
    assert.equal((await status()).revision, before.revision);
    await discardCue(browser);
    await menu('saveProject');
    await submitCreateProject(browser, mixedProject);
    await until(
      'mixed project saved',
      async () => !(await absent(mixedProject)),
    );
    await ready();
    assert.equal(await readFile(mixed, 'utf8'), ass);
    await browse();
    await capture('translation-mixed-reference');
    report.mixed = {
      target: 'ass',
      reference: 'vtt',
      preservedDraftAndFormat: true,
      project: JSON.parse(await readFile(mixedProject, 'utf8')),
    };
    assert.deepEqual(report.mixed.project.translation.languages, {
      source: direction.target,
      target: direction.source,
    });
    assert.equal(report.mixed.project.translation.reference.offsetMs, 125);
    assert.equal(report.mixed.project.version, 11);
    const link = { path: 'Série.vsftm', memoryId: header.publication.memoryId };
    assert.deepEqual(report.mixed.project.translation.memory, link);

    // Reuse the same file with a second target and no reference.
    const episode = join(root, 'second.srt');
    const second = join(root, 'second.vsfproject');
    const original = '1\n00:00:00,000 --> 00:00:01,000\nBonjour\n\n';
    await writeFile(episode, original);
    browser = await restart([
      { kind: 'subtitles', path: mixed },
      { kind: 'createTranslationMemory', path: memory },
      { kind: 'subtitles', path: episode },
      { kind: 'translationMemory', path: memory },
    ]);
    // Leave a refusal undismissed, then switch targets in the same window.
    await menu('openSubtitles');
    await documentIs('first target without project', (d) => d.path === mixed);
    await ready();
    await memoryControls();
    await click('Create memory…');
    await until('occupied memory name refused', async () =>
      (await panelText()).includes('Memory not created'),
    );
    await ready();
    assert.equal(await readFile(memory, 'utf8'), bytes);
    await menu('openSubtitles');
    await documentIs('second target', (d) => d.path === episode);
    await ready();
    await memoryControls();
    assert.equal(
      await browser.$('.translation [role="alert"]').isExisting(),
      false,
    );
    await click('Attach memory…');
    await documentIs(
      'existing memory attached',
      (d) => d.translation?.memoryPath === memory,
    );
    await ready();
    await menu('saveProject');
    await submitCreateProject(browser, second);
    await documentIs('second link saved', (d) => !d.translation?.dirty);
    await ready();
    const saved = JSON.parse(await readFile(second, 'utf8'));
    assert.deepEqual(saved.translation.memory, link);
    assert.equal(saved.translation.reference, null);
    await rename(memory, moved);
    for (const project of [mixedProject, second]) {
      browser = await restart([
        { kind: 'project', path: project },
        { kind: 'translationMemory', path: moved },
      ]);
      await menu('openProject');
      const offline = await documentIs(
        'offline memory link',
        (d) => d.translation?.memoryPath === memory,
      );
      await ready();
      assert.equal(await absent(memory), true);
      await panel();
      if (offline.translation.reference) await click('Options');
      await memoryControls();
      await click('Locate memory…');
      const relocated = await documentIs(
        'memory relocated',
        (d) => d.translation?.memoryPath === moved,
      );
      await ready();
      assert.deepEqual(relocated.cues, offline.cues);
      assert.deepEqual(
        relocated.translation.languages,
        offline.translation.languages,
      );
      if (project === mixedProject)
        assert.equal(relocated.translation.reference.offsetMs, 125);
      else {
        await click('Detach memory');
        await documentIs('memory detached', (d) => !d.translation?.memoryPath);
        await ready();
      }
      await menu('saveProject');
      await documentIs('link update saved', (d) => !d.translation?.dirty);
      await ready();
      const updated = JSON.parse(await readFile(project, 'utf8'));
      assert.deepEqual(
        updated.translation?.memory,
        project === mixedProject
          ? { ...link, path: 'restored.vsftm' }
          : undefined,
      );
      assert.equal(await readFile(moved, 'utf8'), bytes);
    }
    assert.equal(await readFile(mixed, 'utf8'), ass);
    assert.equal(await readFile(episode, 'utf8'), original);
    await record({
      step: 'translation memory creation, two projects, offline restart, relocation and detach',
    });
    report.status = 'passed';
    await save();
    await record({
      step: 'mixed ASS target/WebVTT reference and subtitle-only project',
    });
  } catch (error) {
    report.status = 'failed';
    report.error = String(error.stack ?? error);
    await save();
    throw error;
  }
}
