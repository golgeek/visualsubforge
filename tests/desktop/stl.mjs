import assert from 'node:assert/strict';
import { Buffer } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { createTranslator } from '../../src/lib/i18n/language.ts';
import { preferences } from '../frontend/ipc-contract-samples.ts';
import { submitCreateProject } from './create-project.mjs';

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');
const conversion = 'dialog[open][aria-labelledby="conversion-dialog-title"]';
const edited = 'Café du matin.';

export async function stlWorkflow({
  root,
  launch,
  menu,
  documentIs,
  samePath,
  until,
  record,
}) {
  const source = join(root, 'master.stl');
  const project = join(root, 'studio.vsfproject');
  const working = join(root, 'studio.srt');
  const output = join(root, 'reviewed.stl');
  const master = syntheticMaster();
  await writeFile(source, master, { flag: 'wx' });
  // WebKit can follow macOS rather than the shell's LANG. Seed only this
  // run's isolated profile when a specific UI language was requested.
  const requested = process.env.VSF_STL_UI_LANGUAGE;
  if (requested) {
    assert.match(requested, /^(en|fr)$/);
    const initial = structuredClone(preferences);
    initial.automaticUpdates = false;
    initial.appearance.uiLanguage = requested;
    await writeFile(join(root, 'settings-v1.json'), JSON.stringify(initial), {
      flag: 'wx',
    });
  }
  const browser = await launch([
    { kind: 'subtitles', path: source },
    { kind: 'project', path: project },
    { kind: 'exportStl', path: output },
  ]);
  const language = await browser.execute(() => document.documentElement.lang);
  if (requested) assert.equal(language, requested);
  const { t } = createTranslator(language);
  const ready = () =>
    until('idle workspace without dialogs', () =>
      browser.execute(
        () =>
          !!document.querySelector('main[aria-busy="false"]') &&
          !document.querySelector('dialog[open]'),
      ),
    );
  const click = (key, scope = conversion) =>
    until(t(key), () =>
      browser.execute(
        (scope, label) => {
          const selector = `${scope} :is(button:enabled, summary)`;
          const control = [...document.querySelectorAll(selector)].find(
            (node) => node.textContent.trim() === label,
          );
          if (!control) return false;
          control.click();
          return true;
        },
        scope,
        t(key),
      ),
    );
  async function programme(revision) {
    await ready();
    await menu('convertSubtitles');
    await click('conversion:programme');
    assert.match(
      await browser.$(`${conversion} .master`).getText(),
      /master\.stl/,
    );
    const field = (name) => browser.$(`${conversion} input[name="${name}"]`);
    assert.equal(await field('originalTitle').getValue(), 'Mire VSF');
    assert.equal(await field('country').getValue(), 'FRA');
    assert.equal(await field('revisionNumber').getValue(), revision);
    return field('revisionNumber');
  }

  await menu('openSubtitles');
  const opened = await documentIs('imported STL', (doc) => doc.loaded);
  assert.equal(opened.path, null);
  assert.equal(opened.stlSource.name, basename(source));
  assert.equal(opened.cues.length, 2);
  assert.equal(opened.cues[0].text, 'Bonjour.');
  await ready();
  // Wait for the accepted edit, not animation frames: a hidden WebView can
  // suspend painting while the editor and the project remain fully usable.
  await browser.$('.editor textarea').setValue(edited);
  await menu('apply');
  await documentIs(
    'accepted STL edit',
    (doc) => doc.cues[0]?.text === edited && doc.dirty,
  );
  // Only the project can restore this change: the master still says 01 and
  // the working SRT has no revision field.
  const revision = await programme('01');
  await revision.setValue('02');
  await click('conversion:cancel');
  await ready();
  await record({ step: 'edited imported STL text and revision', language });

  await menu('save');
  await submitCreateProject(browser, project);
  await ready();
  const saved = await readFile(project);
  const data = JSON.parse(saved);
  const srt = await readFile(working);
  assert.equal(data.version, 12);
  assert.equal(data.subtitlePath, basename(working));
  assert.ok(srt.toString().includes(edited));
  assert.equal(data.stl.sha256, sha256(srt));
  assert.equal(data.stl.settings.revisionNumber, '02');
  assert.deepEqual(data.stl.master, {
    name: basename(source),
    sha256: sha256(master),
    records: [1, 2],
  });
  assert.deepEqual(await readFile(source), master);
  await menu('closeSubtitles');
  await click('project:closeWithout', 'dialog.project-reference[open]');
  await documentIs('closed STL workspace', (doc) => !doc.loaded);
  await ready();
  await record({ step: 'saved and closed STL project', project, working });

  await menu('openProject');
  const restored = await documentIs(
    'restored STL master link',
    (doc) => samePath(doc.path, working) && doc.stlSource,
  );
  assert.notEqual(restored.generation, opened.generation);
  assert.equal(restored.dirty, false);
  assert.equal(restored.stlSource.name, basename(source));
  assert.equal(restored.cues[0].text, edited);
  await ready();
  assert.equal(await browser.$('.editor textarea').getValue(), edited);
  await programme('02');
  await click('conversion:review');
  const text = (selector) =>
    browser.execute(
      (selector) => document.querySelector(selector)?.textContent,
      `${conversion} ${selector}`,
    );
  const proof = await until('STL delivery proof', () =>
    text('.screen[role="img"]'),
  );
  assert.equal(proof, edited);
  assert.equal(await text('section strong'), t('conversion:passed'));
  await assert.rejects(readFile(output), { code: 'ENOENT' });
  await record({
    step: 'reopened project and reviewed edited teletext before publication',
    proof,
    revision: data.stl.settings.revisionNumber,
  });

  await click('conversion:choose');
  await until('STL export receipt', async () =>
    samePath(await text('.path'), output),
  );
  await click('conversion:cancel');
  await ready();
  const bytes = await readFile(output);
  checkExport(bytes, master);
  assert.deepEqual(await readFile(source), master);
  assert.deepEqual(await readFile(working), srt);
  assert.deepEqual(await readFile(project), saved);
  await record({
    step: 'verified STL header, both TTI blocks and unchanged source files',
    output,
    outputSha256: sha256(bytes),
    sourceSha256: sha256(master),
  });
  if (process.env.VSF_STL_SCF_ROOT !== undefined) {
    const result = JSON.parse(
      execFileSync(
        'python3',
        [
          '-IBS',
          join(import.meta.dirname, 'stl-scf.py'),
          process.env.VSF_STL_SCF_ROOT,
          output,
        ],
        { encoding: 'utf8', timeout: 35_000 },
      ),
    );
    assert.equal(result.outputSha256, sha256(bytes));
    await record({
      step: 'IRT SCF decoded and validated reviewed STL',
      ...result,
    });
  }
}

function checkExport(bytes, master) {
  const expected = Buffer.from(master);
  expected.write('02', 236); // RN; all other GSI bytes must survive.
  const field = 1024 + 16;
  expected.fill(0x8f, field, 1024 + 128);
  // CCT 00 encodes é as an acute accent followed by e, not UTF-8.
  expected.write('\r\v\vCaf\xc2e du matin.\n\n', field, 'latin1');
  assert.deepEqual(bytes, expected);
}

// Hand-built independently of the editor and CLI. One complete TTI per cue.
function syntheticMaster() {
  const gsi = Buffer.alloc(1024, 0x20);
  gsi.write('850STL25.011000F'); // CPN, DFC, DSC, CCT, LC
  gsi.write('Mire VSF', 16);
  gsi.write('Essai', 48);
  gsi.write('260101260101', 224); // CD, RD
  gsi.write('01', 236); // RN
  gsi.write('000020000200140231', 238); // TNB, TNS, TNG, MNC, MNR, TCS
  gsi.write('0100000001000104', 256); // TCP, TCF
  gsi.write('11', 272); // TND, DSN
  gsi.write('FRA', 274); // CO
  function tti(number, times, row, align, text) {
    const block = Buffer.alloc(128, 0x8f);
    block.set([0, number, 0, 0xff, 0, ...times, row, align, 0]);
    block.write(text, 16, 'latin1');
    return block;
  }
  return Buffer.concat([
    gsi,
    tti(1, [1, 0, 1, 4, 1, 0, 3, 0], 18, 1, '\r\v\vBonjour.\n\n'),
    // Explicit white is redundant in the SRT but must survive in the STL.
    tti(2, [1, 0, 4, 0, 1, 0, 6, 0], 22, 2, '\r\x07\v\vAu revoir.\n\n'),
  ]);
}
