// Real WebView/Rust/helper/files and native preview. Chooser results and DOM
// input are supplied. OS picker, physical input and full-scale gates are separate.
import { recoverDocument } from './recovery-driver.mjs';
import { createTranslator } from '../../src/lib/i18n/language.ts';
import { previewAcknowledged } from './preview-acknowledgement.mjs';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { commitCue } from './editor-input.mjs';
import { observePluginChildren } from './plugin-processes.mjs';
const run = promisify(execFile);
const hash = (value) => createHash('sha256').update(value).digest('hex');

export async function pluginWorkflow({
  restart,
  root,
  evidence,
  menu,
  invoke,
  status,
  until,
  record,
  binary,
  getPid,
  samePath,
  withNativePreview = true,
}) {
  const runner = join(
    dirname(binary),
    `vsf${process.platform === 'win32' ? '.exe' : ''}`,
  );
  const report = {
    status: 'running',
    withNativePreview,
    binary,
    binarySha256: hash(await readFile(binary)),
    runner,
    runnerSha256: hash(await readFile(runner)),
    scope:
      'Real native WebView, Rust owner and installed sibling CLI helper, four formats and both APIs; exact bytes, history, failed saves and recovery. Supplied file choices/DOM events; physical GPU/audio and OS picker acceptance remain separate.',
    cases: [],
    controls: [],
    captures: [],
  };
  const save = () =>
    writeFile(
      join(
        evidence,
        withNativePreview ? 'plugins.json' : 'plugins-editor.json',
      ),
      JSON.stringify(report, null, 2) + '\n',
    );
  const video = join(root, 'plugin-video.mkv');
  if (withNativePreview)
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
  const documentIs = (label, predicate) =>
    until(label, async () => {
      const d = await status();
      return predicate(d) && d;
    });
  const ready = async () => {
    await browser.execute(
      () =>
        new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        ),
    );
    return until('plugin workspace ready', () =>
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
        const b = [...document.querySelectorAll('button')].find(
          (b) =>
            b.textContent.trim() === label &&
            !b.disabled &&
            !b.closest('dialog:not([open])'),
        );
        if (!b) return false;
        b.click();
        return true;
      }, label),
    );
  const input = (label, value) =>
    browser.execute(
      (label, value) => {
        const e = document.querySelector(`[aria-label="${label}"]`);
        if (!e || e.disabled) throw new Error(`Input unavailable: ${label}`);
        e.value = value;
        e.dispatchEvent(new Event('input', { bubbles: true }));
      },
      label,
      value,
    );
  const dialogText = () =>
    browser.execute(
      () =>
        document.querySelector('#plugin-title')?.closest('dialog')
          ?.textContent ?? '',
    );
  const footer = () =>
    browser.$('footer [role="status"]').then((e) => e.getText());
  const open = async (draft = null) => {
    await ready();
    if (draft !== null) {
      // Hold an in-progress edit through native menu delivery. Even a single
      // WebDriver or IPC round trip can exceed the editor's idle commit delay.
      await browser.execute((draft) => {
        const editor = document.querySelector('[aria-label="Subtitle text"]');
        if (!editor || editor.disabled || editor.readOnly)
          throw new Error('Cue editor unavailable');
        editor.focus();
        editor.dispatchEvent(
          new CompositionEvent('compositionstart', { bubbles: true }),
        );
        editor.value = draft;
        editor.dispatchEvent(
          new InputEvent('input', { bubbles: true, isComposing: true }),
        );
      }, draft);
    }
    await menu('plugins');
    await until('plugin dialog', () => browser.$('#plugin-title').isExisting());
    // Explicit test preference; profile portability is covered by owner tests.
    await browser.execute((draft) => {
      if (draft !== null) {
        const editor = document.querySelector('[aria-label="Subtitle text"]');
        editor.dispatchEvent(
          new CompositionEvent('compositionend', {
            bubbles: true,
            data: draft,
          }),
        );
      }
      document.querySelector('fieldset details').open = true;
    }, draft);
    await input('Plugin CPS target', '20');
  };
  const preview = async () => {
    await click('Preview plugin fixes');
    await until('plugin fix review', async () => {
      if (await browser.$('[data-plugin-phase="failed"]').isExisting())
        assert.fail(await dialogText());
      return (
        (await browser.$('button=Accept plugin changes').isExisting()) &&
        (await browser.$('button=Accept plugin changes').isEnabled())
      );
    });
  };
  const nativePreview = async () => {
    const d = await status();
    const { session } = await media();
    await invoke('media_action', {
      action: { kind: 'seek', seconds: d.cues[0].startMs / 1000 + 0.2 },
      session,
    });
    return until('accepted native plugin preview', async () => {
      const m = await media();
      assert.equal(m.error, null);
      assert.equal(m.subtitlePreviewError, null);
      return previewAcknowledged(m, session, d) && m.paused && m;
    });
  };
  const capture = async (label) => {
    await browser.saveScreenshot(join(evidence, `${label}-webview.png`));
    const item = { label, document: await status(), media: await media() };
    report.captures.push(item);
    await save();
    if (
      process.env.VSF_PLUGIN_CAPTURE === '1' &&
      (!process.env.VSF_PLUGIN_CAPTURE_LABELS ||
        process.env.VSF_PLUGIN_CAPTURE_LABELS.split(',').includes(label))
    ) {
      await writeFile(
        join(evidence, 'capture-request.json'),
        JSON.stringify(item, null, 2),
      );
      console.log(
        `Native plugin capture ready: ${label}; evidence: ${evidence}`,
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
          } catch (e) {
            if (e.code === 'ENOENT') return false;
            throw e;
          }
        },
        60000,
      );
    }
  };
  const waitForCheckpoint = (label, matches) =>
    until(label, async () => {
      for (const entry of await readdir(join(root, 'recovery-v1'), {
        withFileTypes: true,
      })) {
        if (!entry.isDirectory()) continue;
        try {
          const bytes = await readFile(
            join(root, 'recovery-v1', entry.name, 'snapshot.json'),
            'utf8',
          );
          if (matches(JSON.parse(bytes))) return true;
        } catch (error) {
          if (error.code !== 'ENOENT') throw error;
        }
      }
      return false;
    });
  try {
    if (!withNativePreview) {
      const file = join(root, 'selection.srt');
      const dir = join(root, 'selection');
      const manifest = join(dir, 'manifest.json');
      const original = '😀 Léa, attends ici.';
      await mkdir(dir);
      await writeFile(
        file,
        `1\n00:00:01,000 --> 00:00:02,000\n${original}\n\n2\n00:00:03,000 --> 00:00:04,000\nNeighbor\n`,
      );
      await writeFile(
        manifest,
        JSON.stringify({
          version: 1,
          id: 'test.selection',
          name: 'Selection',
          api: 'vss-1',
          entry: 'main.js',
          requires: ['vss-general'],
        }),
      );
      await writeFile(
        join(dir, 'main.js'),
        `globalThis.columns=[];
        LoadScript("column_*.js");
        VSSPlugin={
          GetExtraColumnsCount(){return columns.length},
          GetColumnTitle(i){return columns[i-6][0]},
          GetColumnText(i,c){return columns[i-6][1]+c.Index}
        };
        Upper={onExecute(){
          var c=VSSCore.GetFirstSelected(),i=VSSCore.GetTextSelectionStart(),n=VSSCore.GetTextSelectionLength();
          c.Text=c.Text.slice(0,i)+c.Text.slice(i,i+n).toUpperCase()+c.Text.slice(i+n);
        }};
        VSSCore.RegisterJavascriptAction('Upper','Uppercase','');`,
      );
      await writeFile(
        join(dir, 'column_speed.js'),
        "columns.push(['Speed','S'])",
      );
      await writeFile(
        join(dir, 'column_rating.js'),
        "columns.push(['Rating','R'])",
      );
      browser = await restart([
        { kind: 'subtitles', path: file },
        { kind: 'plugin', path: manifest },
      ]);
      await menu('openSubtitles');
      const before = await documentIs(
        'selection source',
        (d) => d.loaded && d.cues[0]?.text === original,
      );
      await ready();
      await browser.execute(() => {
        const e = document.querySelector('[aria-label="Subtitle text"]');
        e.focus();
        const i = e.value.indexOf('attends');
        e.setSelectionRange(i, i + 7, 'backward');
      });
      await open();
      await click('Choose plugin…');
      await click('Run checker');
      await until('registered selection action', () =>
        browser.execute(() => {
          const picker = document.querySelector('[aria-label="VSS action"]');
          if (!picker) return false;
          picker.value = 'Upper';
          picker.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        }),
      );
      assert.deepEqual(
        await browser.execute(() =>
          [
            ...document.querySelectorAll(
              '.general .values dt, .general .values dd',
            ),
          ].map((e) => e.textContent.trim()),
        ),
        ['Rating', 'R1', 'Speed', 'S1'],
      );
      await click('Preview action');
      await until('selection preview', async () =>
        (await dialogText()).includes('ATTENDS'),
      );
      assert.deepEqual(await status(), before);
      await click('Accept plugin changes');
      const changed = await documentIs(
        'highlighted word accepted',
        (d) => d.cues[0].text === original.replace('attends', 'ATTENDS'),
      );
      assert.deepEqual(changed.cues[1], before.cues[1]);
      const selectedWord = () =>
        browser.execute(() => {
          const e = document.querySelector('[aria-label="Subtitle text"]');
          return (
            document.activeElement === e &&
            e.value.slice(e.selectionStart, e.selectionEnd)
          );
        });
      await ready();
      await until(
        'selected replacement',
        async () => (await selectedWord()) === 'ATTENDS',
      );
      await click('Undo');
      const undone = await documentIs(
        'highlighted word restored',
        (d) => d.cues[0].text === original,
      );
      assert.deepEqual(undone.cues, before.cues);
      await until(
        'selection restored after Undo',
        async () => (await selectedWord()) === 'attends',
      );
      // Launch the registered command from the focused editor. The palette
      // temporarily owns focus, but the original selection remains the target.
      await browser.execute(() => {
        document.activeElement.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'k',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
      });
      await until('registered action in palette', () =>
        browser.execute(() => {
          const field = document.querySelector(
            'input[aria-controls="action-results"]',
          );
          if (!field || document.activeElement !== field) return false;
          field.value = 'Uppercase';
          field.dispatchEvent(new Event('input', { bubbles: true }));
          return true;
        }),
      );
      await until('registered action selected by name', () =>
        browser.execute(() => {
          const field = document.activeElement;
          const item = document.getElementById(
            field.getAttribute('aria-activedescendant'),
          );
          if (
            !item?.id.startsWith('palette-plugin-') ||
            !item.textContent.includes('Uppercase')
          )
            return false;
          field.dispatchEvent(
            new KeyboardEvent('keydown', {
              key: 'Enter',
              bubbles: true,
              cancelable: true,
            }),
          );
          return true;
        }),
      );
      await until('compact selection preview', async () => {
        const text = await dialogText();
        return text.includes('Apply all changes') && text.includes('ATTENDS');
      });
      await browser.saveScreenshot(join(evidence, 'vss-command-preview.png'));
      await click('Cancel');
      await ready();
      await until(
        'selection restored after Cancel',
        async () => (await selectedWord()) === 'attends',
      );
      assert.deepEqual(await status(), undone);
      await record({
        step: 'VSS palette search, highlighted preview and Cancel',
      });
      await record({ step: 'VSS selected text preview, acceptance and Undo' });
      await open();
      await click('Run checker');
      await until('enable live columns', () =>
        browser.execute(() => {
          const live = document.querySelector(
            '[aria-label="Live feedback for this document"]',
          );
          if (!live || live.disabled) return false;
          if (!live.checked) live.click();
          return true;
        }),
      );
      await click('Close plugins');
      await ready();
      await click('Columns ▾');
      await until('show both external columns', () =>
        browser.execute(() => {
          const boxes = document.querySelectorAll(
            'input[aria-label^="Show VSS "]',
          );
          if (boxes.length !== 2) return false;
          for (const box of boxes) if (!box.checked) box.click();
          return true;
        }),
      );
      await click('Done');
      await ready();
      await until('external values in visible rows', () =>
        browser.execute(
          () =>
            [...document.querySelectorAll('.cue-row .plugin-value')]
              .map((e) => e.textContent.trim())
              .join(',') === 'R1,S1,R2,S2',
        ),
      );
      await browser.saveScreenshot(join(evidence, 'vss-external-columns.png'));
    }
    // Leave a second, genuinely recoverable document with the same basename
    // as the first plugin output. Only the full source path distinguishes them.
    const other = join(root, 'other', 'accepted-vsf-1-srt.srt');
    await mkdir(dirname(other));
    await writeFile(
      other,
      '1\n00:00:00,000 --> 00:00:01,000\nSecond document\n',
    );
    browser = await restart([{ kind: 'subtitles', path: other }]);
    await menu('openSubtitles');
    await documentIs('second recovery source', (d) => samePath(d.path, other));
    await ready();
    await input('Subtitle text', 'Independent recovery checkpoint');
    await commitCue(browser);
    await waitForCheckpoint(
      'second document checkpoint written',
      (stored) =>
        samePath(stored.source_path, other) &&
        stored.accepted_srt.includes('Independent recovery checkpoint'),
    );
    for (const api of ['vsf-1', 'vss-1'])
      for (const format of ['srt', 'ass', 'ssa', 'vtt']) {
        const label = `${api}-${format}`,
          source = join(root, `原文 ${label}.${format}`),
          output = join(root, `accepted-${label}.${format}`),
          recovered = join(root, `recovered-${label}.${format}`);
        let original =
          format === 'srt'
            ? '\uFEFF7\r\n00:00:01,000 --> 00:00:03,000\r\n{\\an8}{\\i1}Été 世界{\\i0}\r\n\r\n9\r\n00:00:03,120 --> 00:00:04,000\r\nSecond <i>😀</i>\r\n\r\n'
            : await readFile(
                resolve(`tests/fixtures/subtitles/styles.${format}`),
                'utf8',
              );
        if (format === 'ass' || format === 'ssa')
          original = original.replace('Red title\n', '{\\i1}Red title{\\i0}\n');
        await writeFile(source, original, { flag: 'wx' });
        const directory = join(root, `plugin 包 ${label}`),
          manifest = join(directory, 'manifest.json'),
          script = join(directory, 'main.js');
        await mkdir(directory);
        const setting = api === 'vsf-1' ? 'suffix' : 'ParamSuffix';
        const definition = {
          version: 1,
          id: `test.${label}`,
          name: `Native append ${label}`,
          api,
          entry: 'main.js',
          requires: ['rules', 'fixes'],
          settings: { [setting]: '!' },
        };
        const code =
          api === 'vsf-1'
            ? `globalThis.VSFPlugin={check(c,h){return c.text.endsWith(h.settings.suffix)?'':'Append marker';},fix(c,h){h.update(c.id,{text:c.text+h.settings.suffix});}};`
            : `globalThis.VSSPlugin={Name:'Native VSS append',ParamSuffix:{Value:'!'},HasError(c){return c.Text.endsWith(this.ParamSuffix.Value)?'':'Append marker';},FixError(c){c.Text+=this.ParamSuffix.Value;}};`;
        await writeFile(manifest, JSON.stringify(definition));
        await writeFile(script, code);
        browser = await restart([
          ...(withNativePreview ? [{ kind: 'media', path: video }] : []),
          { kind: 'subtitles', path: source },
          { kind: 'plugin', path: null },
          { kind: 'plugin', path: manifest },
          { kind: 'saveSubtitles', path: null },
          {
            kind: 'saveSubtitles',
            path: join(root, 'missing-parent', `invalid.${format}`),
          },
          { kind: 'saveSubtitles', path: output },
          { kind: 'subtitles', path: output },
          { kind: 'plugin', path: manifest },
        ]);
        if (withNativePreview) {
          await menu('openMedia');
          await until(
            'native plugin media',
            async () => (await media()).loaded,
          );
          await until('completed scene context and paused cursor', async () => {
            const m = await media();
            return (
              m.paused &&
              !m.seeking &&
              m.positionSeconds !== null &&
              (await footer()).includes('0 scene changes')
            );
          });
        } else {
          assert.equal((await media()).loaded, false);
        }
        await ready();
        await menu('openSubtitles');
        const initial = await documentIs(
          'plugin source',
          (d) => d.loaded && d.cues.length === 2,
        );
        const draft = 'Protected plugin draft';
        await open(draft);
        await click('Choose plugin…');
        await until('cancelled chooser completed', () =>
          browser.$('button=Choose plugin…').isEnabled(),
        );
        assert.equal(await browser.$('button=Run checker').isEnabled(), false);
        await click('Choose plugin…');
        await until('chosen plugin', async () =>
          (await dialogText()).includes(manifest),
        );
        assert.equal(await browser.$('button=Run checker').isEnabled(), false);
        assert.equal(
          await browser.$('[aria-label="Subtitle text"]').getValue(),
          draft,
        );
        assert.deepEqual(await status(), initial);
        await click('Discard cue draft');
        await click('Run checker');
        await until('plugin checker complete', () =>
          browser.$('[data-plugin-phase="reviewing"]').isExisting(),
        );
        assert.ok((await dialogText()).includes('Findings (2)'));
        assert.deepEqual(await status(), initial);
        if (api === 'vsf-1' && format === 'srt') {
          // Actual loop helper observed live before UI cancellation. Only this
          // owned app's child PIDs are inspected; no unrelated process is signalled.
          await writeFile(
            script,
            'globalThis.VSFPlugin={check(){while(true){}},fix(){}};',
          );
          const observer = await observePluginChildren(getPid());
          try {
            await click('Run checker');
            const pids = await until('live plugin helper', async () => {
              const p = await observer.sample();
              return p.length && p;
            });
            assert.equal(pids.length, 1);
            await click('Cancel plugin');
            await until('cancelled plugin', () =>
              browser.$('[data-plugin-phase="cancelled"]').isExisting(),
            );
            await until(
              'plugin helper reaped',
              async () => (await observer.sample()).length === 0,
            );
            report.controls.push({
              name: 'live-loop UI cancellation and reaping',
              pids,
            });
          } finally {
            await observer.close();
          }
          assert.deepEqual(await status(), initial);
          await writeFile(
            script,
            "globalThis.VSFPlugin={check(){return 'control';},fix(){throw new Error('native rollback control');}};",
          );
          await click('Preview plugin fixes');
          await until('exception rollback report', async () =>
            (await dialogText()).includes('native rollback control'),
          );
          assert.deepEqual(await status(), initial);
          await writeFile(script, code);
          await preview();
          await writeFile(script, `${code}\n// changed after review\n`);
          await click('Accept plugin changes');
          await until(
            'changed package refused',
            async () =>
              (await dialogText()).includes(
                createTranslator('en').t('plugins:acceptChanged'),
              ) && (await browser.$('button=Preview plugin fixes').isEnabled()),
          );
          assert.deepEqual(await status(), initial);
          report.controls.push({
            name: 'exception rollback and package revalidation preserve exact state',
          });
        }
        await preview();
        assert.equal(await readFile(source, 'utf8'), original);
        assert.equal(
          (await browser.$$('dialog[open] article')).length,
          initial.cues.length,
        );
        await capture(`plugin-${label}-review`);
        await click('Accept plugin changes');
        const accepted = await documentIs(
          'atomic plugin acceptance',
          (d) =>
            d.revision === initial.revision + 1 &&
            d.cues.every((c) => c.text.endsWith('!')),
        );
        await ready();
        assert.equal(accepted.canUndo, true);
        assert.deepEqual(accepted.format, initial.format);
        assert.deepEqual(
          accepted.cues.map((c) => ({ ...c, text: c.text.slice(0, -1) })),
          initial.cues,
        );
        const native = withNativePreview ? await nativePreview() : null;
        await capture(`plugin-${label}-accepted`);
        await click('Undo');
        await documentIs(
          'one plugin Undo',
          (d) => JSON.stringify(d.cues) === JSON.stringify(initial.cues),
        );
        await ready();
        await click('Redo');
        await documentIs(
          'one plugin Redo',
          (d) => JSON.stringify(d.cues) === JSON.stringify(accepted.cues),
        );
        await ready();
        const beforeSave = await status();
        await menu('saveAs');
        await ready();
        assert.deepEqual(await status(), beforeSave);
        await menu('saveAs');
        await until('failed plugin save', async () =>
          /directory|No such|cannot/i.test(await footer()),
        );
        await ready();
        assert.deepEqual(await status(), beforeSave);
        let expected = original;
        for (const cue of initial.cues) {
          const raw = cue.text.replaceAll(
            '\n',
            original.includes('\r\n') ? '\r\n' : '\n',
          );
          assert.equal(
            expected.split(raw).length,
            2,
            'Fixture cue text must occur exactly once',
          );
          expected = expected.replace(raw, `${raw}!`);
        }
        await menu('saveAs');
        await documentIs(
          'plugin output saved',
          (d) => samePath(d.path, output) && !d.dirty,
        );
        await ready();
        assert.equal(await readFile(output, 'utf8'), expected);
        assert.equal(await readFile(source, 'utf8'), original);
        await menu('openSubtitles');
        await documentIs(
          'plugin output reopened',
          (d) =>
            samePath(d.path, output) && d.generation !== initial.generation,
        );
        await ready();
        assert.deepEqual((await status()).cues, accepted.cues);
        assert.deepEqual((await status()).format, initial.format);
        definition.settings[setting] = '?';
        await writeFile(manifest, JSON.stringify(definition));
        await open();
        await click('Choose plugin…');
        await until('recovery package selected', async () =>
          (await dialogText()).includes(manifest),
        );
        await preview();
        await click('Accept plugin changes');
        const checkpoint = await documentIs('plugin recovery edit', (d) =>
          d.cues.every((c) => c.text.endsWith('!?')),
        );
        await ready();
        for (const cue of accepted.cues) {
          const raw = cue.text.replaceAll(
            '\n',
            expected.includes('\r\n') ? '\r\n' : '\n',
          );
          expected = expected.replace(raw, `${raw}?`);
        }
        await waitForCheckpoint(
          'durable plugin checkpoint',
          (stored) =>
            samePath(stored.source_path, output) &&
            stored.generation === checkpoint.generation &&
            stored.revision === checkpoint.revision &&
            stored.accepted_srt === expected,
        );
        browser = await restart([{ kind: 'saveSubtitles', path: recovered }]);
        const recoverable = (await invoke('recovery_status')).entries;
        for (const path of [other, checkpoint.path]) {
          assert.ok(
            recoverable.some(
              (entry) => samePath(entry.sourcePath, path) && !entry.error,
            ),
          );
        }
        await recoverDocument(browser, until, checkpoint.path);
        const restored = await documentIs(
          'plugin document recovered',
          (d) => d.requiresSaveAs && d.cues.every((c) => c.text.endsWith('!?')),
        );
        await ready();
        assert.equal(restored.canUndo, false);
        assert.deepEqual(restored.cues, checkpoint.cues);
        assert.deepEqual(restored.format, initial.format);
        await menu('saveAs');
        await documentIs(
          'recovered plugin saved',
          (d) => samePath(d.path, recovered) && !d.dirty,
        );
        await ready();
        assert.equal(await readFile(recovered, 'utf8'), expected);
        assert.equal(await readFile(source, 'utf8'), original);
        report.cases.push({
          api,
          format,
          sourceSha256: hash(original),
          recoveredSha256: hash(expected),
          sourcePreserved: true,
          exactBytes: true,
          oneUndoRedo: true,
          failedSavePreserved: true,
          recovery: true,
          native: native
            ? {
                videoOutputConfigured: native.videoOutputConfigured,
                hardwareDecoder: native.hardwareDecoder,
                renderedFrames: native.renderedFrames,
                generation: native.previewDocumentGeneration,
                revision: native.previewDocumentRevision,
              }
            : null,
        });
        await save();
        await record({
          step: `plugin ${label}: ${withNativePreview ? 'native preview and ' : 'subtitle-only '}check/fix/history/save/reopen/recovery`,
          bytes: Buffer.byteLength(expected),
        });
      }
    if (!withNativePreview) {
      // Isolate grants, language settings and recovery from the format matrix.
      const profile = join(root, 'mixed-review');
      const manifest = join(profile, 'manifest.json');
      const file = join(profile, 'mixed.srt');
      await mkdir(profile);
      await writeFile(
        manifest,
        JSON.stringify({
          version: 1,
          id: 'test.quotes',
          name: 'Quote pairs',
          api: 'vsf-1',
          entry: 'main.js',
          requires: ['rules', 'fixes'],
        }),
      );
      await writeFile(
        join(profile, 'main.js'),
        `VSFPlugin={
        check(c){return /[“”]/.test(c.text)?'Curly quotes':''},
        fix(c,h){h.update(c.id,{text:c.text.replace(/[“”]/g,'"')})}
      }`,
      );
      const original = `1
00:00:00,000 --> 00:00:02,000
One

2
00:00:03,000 --> 00:00:03,300
Two

3
00:00:05,000 --> 00:00:08,500
This line is too long to fit on a single line of text.

4
00:00:09,000 --> 00:00:10,500
“Ready?”

5
00:00:11,000 --> 00:00:12,500
“Go”

6
00:00:13,000 --> 00:00:15,000
Zzyyxx

7
00:00:16,000 --> 00:00:18,100
Seven

8
00:00:18,000 --> 00:00:20,000
Eight
`;
      const inline = join(profile, 'inline.srt');
      const conflict = join(profile, 'conflict.srt');
      const multiple = join(profile, 'multiple.srt');
      await writeFile(file, original);
      await writeFile(inline, original);
      await writeFile(
        conflict,
        original.replace('This line is', 'This “line” is'),
      );
      await writeFile(
        multiple,
        original
          .replace(
            '“Ready?”',
            'This line is too long to fit on a single line of text.',
          )
          .replaceAll('This line is', 'This “line” is'),
      );
      const waitForBatch = (label) =>
        until(label, () =>
          browser.execute(
            (label) =>
              document
                .querySelector('.review-dock .apply-all:enabled')
                ?.textContent.trim() === label,
            label,
          ),
        );
      const hit = (selector) =>
        until(selector, () =>
          browser.execute((selector) => {
            const control = document.querySelector(
              '.review-dock ' + selector + ':enabled',
            );
            if (!control) return false;
            control.click();
            return true;
          }, selector),
        );
      const openSource = async (path) => {
        await ready();
        await menu('openSubtitles');
        const opened = await documentIs('open ' + path, (d) =>
          samePath(d.path, path),
        );
        await ready();
        return opened;
      };
      // The default profile can shorten the same endpoint for both speed
      // and spacing. Excluding the small gap trim must also exclude the larger trim.
      const gap = join(profile, 'gap.srt');
      await writeFile(
        gap,
        '1\n00:00:01,000 --> 00:00:03,700\nNo.\n\n2\n00:00:03,750 --> 00:00:05,550\nNo.\n',
      );
      browser = await restart([{ kind: 'subtitles', path: gap }], profile);
      const pair = await openSource(gap);
      await menu('fixGaps');
      await waitForBatch('Apply filtered (1)');
      await hit('.finding .primary');
      await until('30 ms gap trim', () =>
        browser.execute(() =>
          document
            .querySelector('.review-dock .proposal')
            ?.textContent.includes('00:00:03.670'),
        ),
      );
      await hit('.finding input:checked');
      await click('Reset filters');
      await click('Apply All (1)');
      const trimmed = await documentIs(
        'apply remaining speed fix',
        (d) => d.revision === pair.revision + 1,
      );
      assert.deepEqual(trimmed.cues[0], pair.cues[0]);
      assert.equal(trimmed.cues[1].endMs, 4850);
      await click('Undo');
      await documentIs('gap pair restored', (d) => !d.dirty);
      await ready();
      await record({
        step: 'Gap exclusion survived the larger combined speed proposal',
      });
      const baseline = await invoke('preferences_get');
      const draft = structuredClone(baseline);
      const { epoch } = (await invoke('quality_settings')).current;
      draft.quality.id = 'mixed-review';
      draft.quality.name = 'Mixed review';
      draft.quality.limitations = [];
      draft.quality.languageTools = {
        dictionary: 'en-US',
        spelling: true,
        typography: false,
        capitalization: false,
        dialogueMarkers: false,
      };
      draft.quality.rules.speed.enabled = false;
      draft.quality.timing.sceneBeforeMs =
        draft.quality.timing.sceneAfterMs = 0;
      draft.timing = { ...draft.timing, ...draft.quality.timing };
      await invoke('preferences_save', { baseline, draft, epoch });
      browser = await restart(
        [
          { kind: 'subtitles', path: file },
          { kind: 'plugin', path: manifest },
          { kind: 'subtitles', path: inline },
          { kind: 'subtitles', path: conflict },
          { kind: 'subtitles', path: multiple },
        ],
        profile,
      );
      await ready();
      await menu('openSubtitles');
      const before = await documentIs(
        'mixed source',
        (d) => d.loaded && d.cues.length === 8,
      );
      await open();
      await click('Choose plugin…');
      await click('Run checker');
      for (const [index, key] of [
        'automatic',
        'suggest',
        'include',
      ].entries()) {
        await until('enable ' + key, () =>
          browser.execute((index) => {
            const e = document.querySelectorAll(
              'dialog[open] .automatic input',
            )[index];
            if (!e || e.disabled) return false;
            if (!e.checked) e.click();
            return true;
          }, index),
        );
        await until('persist ' + key, async () => {
          const [grant] = await invoke('automatic_choices');
          return !!grant && (index === 0 || grant[key]);
        });
      }
      await click('Close plugins');
      await ready();
      if (!(await browser.$('.review-dock .apply-all').isExisting()))
        await menu('problems');
      const rows = () =>
        browser.execute(() =>
          Array.from(
            document.querySelectorAll('.review-dock .finding'),
            (row) => row.textContent,
          ),
        );
      await until(
        'six mixed findings',
        async () => (await rows()).length === 6,
      );
      assert.deepEqual((await status()).cues, before.cues);
      await click('Apply All (4)');
      const accepted = await documentIs(
        'single mixed edit',
        (d) => d.revision === before.revision + 1,
      );
      assert.equal(accepted.cues[3].text, '"Ready?"');
      assert.equal(accepted.cues[4].text, '"Go"');
      assert.ok(accepted.cues[2].text.includes('\n'));
      assert.equal(accepted.cues[5].text, 'Zzyyxx');
      assert.ok(accepted.cues[6].endMs <= accepted.cues[7].startMs);
      assert.notEqual(accepted.cues[1].endMs, before.cues[1].endMs);
      await until('manual spelling only', async () => {
        const remaining = await rows();
        return remaining.length === 1 && remaining[0].includes('Spelling');
      });
      await click('Undo');
      const undone = await documentIs('undo mixed edit', (d) => d.canRedo);
      assert.deepEqual(undone.cues, before.cues);
      assert.equal(undone.canUndo, false);
      await click('Redo');
      const redone = await documentIs(
        'redo mixed edit',
        (d) => !d.canRedo && d.canUndo,
      );
      assert.deepEqual(redone.cues, accepted.cues);
      await ready();
      await menu('save');
      await click('Save subtitles only');
      await documentIs('mixed batch saved', (d) => !d.dirty);
      await ready();
      const saved = await readFile(file, 'utf8');
      for (const cue of accepted.cues)
        assert.ok(saved.replaceAll('\r\n', '\n').includes(cue.text));
      report.controls.push({
        name: 'Issues & Fixes mixed batch',
        findings: 6,
        proposals: 4,
        remaining: 1,
        oneUndoRedo: true,
      });
      await record({
        step: 'Integrated checker and native fixes, one Undo and Redo',
      });

      // Apply one fix in isolation, then finish the file in a single batch.
      const fresh = await openSource(inline);
      await hit('.finding[data-index="1"] input:checked');
      await hit('.finding[data-index="2"] .primary');
      await click('Apply & next');
      const single = await documentIs(
        'inline reflow',
        (d) => d.revision === fresh.revision + 1,
      );
      assert.deepEqual(single.cues[2], accepted.cues[2]);
      assert.deepEqual(single.cues[1], fresh.cues[1]);
      await click('Apply All (2)');
      const rest = await documentIs(
        'batch without excluded duration',
        (d) => d.revision === single.revision + 1,
      );
      assert.deepEqual(rest.cues, accepted.cues.with(1, fresh.cues[1]));
      await click('Undo');
      const rollback = await documentIs(
        'undo remaining fixes',
        (d) => d.revision === rest.revision + 1,
      );
      assert.deepEqual(rollback.cues, single.cues);
      await ready();
      await click('Undo');
      await documentIs('undo inline fix', (d) => !d.dirty);
      await record({
        step: 'Unticked duration survived Apply & next and Apply All',
      });

      // The checker writes three cues as a unit. One text overlap requires a
      // choice, but must not prevent correcting the other two quote pairs.
      const competing = await openSource(conflict);
      await waitForBatch('Apply All (2)');
      const reflow = '.finding input[aria-label="Include Cue 3 · Line length"]';
      await hit(reflow + ':not(:checked)');
      await waitForBatch('Apply All (3)');
      await hit('.finding[data-index="3"] input:not(:checked)');
      assert.equal(
        await browser.execute(
          (selector) => document.querySelector(selector).checked,
          reflow,
        ),
        false,
      );
      await click('Apply All (3)');
      const quoted = await documentIs(
        'checker chosen over reflow',
        (d) => d.revision === competing.revision + 1,
      );
      assert.equal(
        quoted.cues[2].text,
        competing.cues[2].text.replace(/[“”]/g, '"'),
      );
      assert.deepEqual(quoted.cues.slice(3, 5), accepted.cues.slice(3, 5));
      await click('Undo');
      const restored = await documentIs(
        'undo competing selection',
        (d) => !d.dirty,
      );
      assert.deepEqual(restored.cues, competing.cues);
      await ready();
      await record({
        step: 'Explicit checker choice preserved every linked edit and excluded reflow',
      });

      // Displacing a reflow is temporary. An explicit timing rejection is not.
      const long = await openSource(multiple);
      await waitForBatch('Apply All (2)');
      await hit('.finding[data-index="1"] input:checked');
      await waitForBatch('Apply All (1)');
      await hit('.finding[data-index="4"] input:not(:checked)');
      await click('Apply All (2)');
      const straight = await documentIs(
        'checker chosen over two reflows',
        (d) => d.revision === long.revision + 1,
      );
      assert.deepEqual(straight.cues[1], long.cues[1]);
      for (const i of [2, 3, 4])
        assert.equal(
          straight.cues[i].text,
          long.cues[i].text.replace(/[“”]/g, '"'),
        );
      await waitForBatch('Apply All (2)');
      await browser.saveScreenshot(join(evidence, 'eligible-reflows.png'));
      await click('Apply All (2)');
      const wrapped = await documentIs(
        'apply both newly eligible reflows',
        (d) => d.revision === straight.revision + 1,
      );
      assert.deepEqual(wrapped.cues[1], long.cues[1]);
      for (const i of [2, 3]) {
        assert.ok(wrapped.cues[i].text.includes('\n'));
        assert.equal(
          wrapped.cues[i].text.replace('\n', ' '),
          straight.cues[i].text,
        );
      }
      await click('Undo');
      const unwrapped = await documentIs('undo both reflows', (d) => d.canRedo);
      assert.deepEqual(unwrapped.cues, straight.cues);
      await ready();
      await click('Undo');
      const curly = await documentIs('undo quotes', (d) => !d.dirty);
      assert.deepEqual(curly.cues, long.cues);
      await ready();
      await record({
        step: 'Both reflows returned after applying quotes, preserving the rejected duration',
      });
    }
    report.status = 'passed';
    await save();
  } catch (error) {
    report.status = 'failed';
    report.error = String(error.stack ?? error);
    report.dialog = browser ? await dialogText().catch(() => '') : '';
    await save();
    throw error;
  }
}
