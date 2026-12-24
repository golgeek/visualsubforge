// Start at the editor commit and stop at publication of the new index. Both
// timestamps come from the WebView, independently of WebDriver polling.
import assert from 'node:assert/strict';
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { prepareSceneFixtures } from './scene-quality.mjs';

export async function qualityIndexBudget({
  lane,
  root,
  menu,
  status,
  invoke,
  until,
  record,
  restart,
}) {
  const failures = [];
  const scenes = lane === 'scenes';
  for (const variant of ['off', 'english', 'english-distinct']) {
    const english = variant !== 'off';
    const distinct = variant === 'english-distinct';
    const budgetMs = 100;
    const findings = english ? 50000 : 20000;
    const data = join(root, `index-${lane}-${variant}`);
    await mkdir(data);
    const path = join(
      data,
      scenes ? 'scene-large.vsfproject' : 'quality-10000.srt',
    );
    const browser = await restart(
      [{ kind: scenes ? 'project' : 'subtitles', path }],
      data,
    );
    const { current } = await invoke('quality_settings');
    const tools = {
      dictionary: 'en-US',
      spelling: true,
      typography: true,
      capitalization: true,
      dialogueMarkers: true,
    };
    if (scenes) {
      await prepareSceneFixtures(data, current);
      if (english) {
        const project = JSON.parse(await readFile(path, 'utf8'));
        project.options.quality.languageTools = tools;
        await writeFile(path, JSON.stringify(project));
      }
    } else {
      await copyFile(join(root, 'quality-10000.srt'), path);
      if (english) {
        const beforeSettings = await invoke('preferences_get');
        const preferences = structuredClone(beforeSettings);
        preferences.quality = {
          ...current.profile,
          id: 'budget-en-us',
          name: 'Budget English',
          languageTools: tools,
        };
        await invoke('preferences_save', {
          baseline: beforeSettings,
          draft: preferences,
          epoch: current.epoch,
        });
      }
    }
    if (distinct) {
      // Both original fixtures say “subtitle line”. Number that line in the cue
      // text so all 10k cache keys differ, preserving markup and language errors.
      const subtitles = scenes ? join(data, 'scene-large.srt') : path;
      const source = await readFile(subtitles, 'utf8');
      let index = 0;
      const numbered = source.replaceAll(
        'subtitle line',
        () => `subtitle ${String(index++).padStart(4, '0')}`,
      );
      assert.equal(index, 10000);
      await writeFile(subtitles, numbered);
    }
    await menu(scenes ? 'openProject' : 'openSubtitles');
    const doc = await until('10,000-cue fixture', async () => {
      const doc = await status();
      return doc.cues.length === 10000 && doc;
    });
    if (distinct)
      assert.equal(new Set(doc.cues.map((cue) => cue.text)).size, 10000);
    const waitForRevision = (revision) =>
      until('complete index for the exact accepted revision', async () =>
        browser.execute(
          (generation, revision, findings) => {
            const mark = performance
              .getEntriesByName('quality-index-complete')
              .at(-1);
            return (
              mark?.detail.generation === generation &&
              mark.detail.revision === revision &&
              mark.detail.cues === 10000 &&
              mark.detail.findings === findings
            );
          },
          doc.generation,
          revision,
          findings,
        ),
      );
    let revision = doc.revision;
    await waitForRevision(revision);
    const measureCommit = async () => {
      const began = await browser.execute(async (text) => {
        const editor = document.querySelector('[aria-label="Subtitle text"]');
        if (editor.value !== text)
          throw new Error('Expected original cue text before timed commit');
        editor.focus();
        editor.value += '!';
        editor.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise((resolve) => requestAnimationFrame(resolve));
        const start = performance.now();
        await window.__vsfEditorInput.commit();
        return start;
      }, doc.cues[0].text);
      await waitForRevision(++revision);
      const elapsedMs = await browser.execute(
        (start) =>
          performance.getEntriesByName('quality-index-complete').at(-1)
            .startTime - start,
        began,
      );
      await (await browser.$('button=Undo')).click();
      await waitForRevision(++revision);
      return elapsedMs;
    };
    const samples = [];
    for (let i = 0; i < 20; ++i) samples.push(await measureCommit());
    if (distinct || (!scenes && english)) {
      const { session } = await invoke('media_action', {
        action: { kind: 'status' },
        session: 0,
      });
      const phase = await browser.execute(
        async (session, generation, revision) => {
          const invoke = window.__TAURI__.core.invoke;
          const view = await invoke('quality_read', {
            request: {
              session,
              generation,
              revision,
              run: true,
              restart: true,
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
          await invoke('quality_cancel', { id: view.id });
          return view.phase;
        },
        session,
        doc.generation,
        revision,
      );
      assert.equal(phase, 'checking');
      await record({
        step: 'English commit to complete index after quality cancellation',
        lane,
        variant,
        elapsedMs: await measureCommit(),
        findings,
      });
    }
    assert.deepEqual((await status()).cues, doc.cues);
    const p95Ms = [...samples].sort((a, b) => a - b)[
      Math.ceil(samples.length * 0.95) - 1
    ];
    await record({
      step: 'commit to complete 10,000-cue issue index',
      lane,
      english,
      variant,
      findings,
      budgetMs,
      samples,
      p95Ms,
    });
    if (!(p95Ms <= budgetMs))
      failures.push(
        `${lane} (${variant}) commit to index p95 ${p95Ms} ms exceeds ${budgetMs} ms`,
      );
  }
  assert.equal(failures.length, 0, failures.join('\n'));
}
