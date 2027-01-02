import { hookList, hookSample } from './hook-sample';
import ActionBrowser from '../../../src/lib/workspace/ActionBrowser.svelte';
import {
  interfaceText,
  setSystemLanguages,
  startInterface,
} from '../../../src/lib/i18n/interface.svelte';
import { gesturePacks, testGestures } from './gestures';
import { pluginTrigger } from '../../../src/lib/authoring/plugin-trigger';
import { testLive } from './live.svelte';
import { visualCheckpoint } from '../visual-checkpoint';
import { mount, unmount, tick } from 'svelte';
import { PluginList } from '../../../src/lib/authoring/plugin-batch.svelte';
import PluginDialog from '../../../src/lib/authoring/PluginDialog.svelte';
import { DocumentSession } from '../../../src/lib/document/document-session.svelte';
import {
  emptyStatus,
  pluginAccept,
  type DocumentSnapshot,
  type PluginInput,
  type PluginChoice,
  type PluginReview,
} from '../../../src/lib/client';
import {
  styledDocument,
  pluginReview,
  preferences,
} from '../ipc-contract-samples';
import { lifecycle } from './lifecycle';
const host = document.querySelector<HTMLElement>('#test')!;
const heading = document.querySelector<HTMLElement>('#result')!;
const output = document.querySelector<HTMLElement>('#checks')!;
function assert(v: unknown, m: string) {
  if (!v) throw new Error(m);
}
function passed(message: string) {
  const li = document.createElement('li');
  li.textContent = `PASS: ${message}`;
  output.append(li);
}
function button(label: string) {
  const b = [...host.querySelectorAll('button')].find(
    (b) => b.textContent?.trim() === label,
  );
  if (!b) throw new Error(`Missing ${label}`);
  return b;
}
async function until(check: () => boolean) {
  await tick();
  const deadline = performance.now() + 6000;
  while (!check()) {
    assert(performance.now() < deadline, `Timed out: ${host.textContent}`);
    await new Promise((r) => setTimeout(r, 20));
  }
  await tick();
  await visualCheckpoint();
}
const params = new URLSearchParams(location.search);
const folderPreview = params.has('vssFolder');
const language = folderPreview && params.get('language');
let saved: PluginChoice[] = [];
let automatic: unknown[] = [];
let pendingSave: Promise<void> | null = null;
const imported = {
  trust: {
    root: language
      ? '/Subtitles/Équipe/Contrôle de qualité/jsplugin'
      : folderPreview
        ? '/Subtitles/jsplugin'
        : '/fixtures/Règles VSS',
    entry: 'duration.js',
    fingerprint: 'a'.repeat(64),
  },
  path: '/fixtures/Règles VSS/duration.js',
  enabled: true,
  name: 'Duration',
  description: 'Checks duration.',
  parameters: [['ParamDuration', '1000', 'ms']],
  cps: '',
  rs: '',
  filter: '0',
  shortcuts: {},
  gestures: null,
  settings: [],
} satisfies PluginChoice;
let inspected: PluginChoice[] = [imported];
let pickerPath = '/fixtures/plugin/manifest.json';
const changesPreview = language && params.has('changes');
let failedRefreshes = 0;
const singlePreview = language && params.has('single');
let delayPage = !!singlePreview;
const batchPreview = language && params.has('batch');
let batchMode = !!batchPreview;
let generalMode = false;
const requests: { id: number; input: PluginInput; path: string }[] = [];
let doc: DocumentSnapshot = structuredClone(styledDocument);
let input: PluginInput | null = null;
let view: PluginReview = structuredClone(pluginReview);
let cancelled = false,
  pickerCancel = true,
  accepted = 0,
  starts = 0;
const full = '😀<b>Été</b>';
let failNextPreview = false;
const bytes = new TextEncoder().encode(full);
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    invoke: async (
      command: string,
      args: {
        kind?: string;
        items?: PluginChoice[];
        path?: string;
        limit?: number;
        input?: PluginInput;
        findingsOffset?: number;
        changesOffset?: number;
        offset?: number;
      },
    ) => {
      if (language && command === host.dataset.fault)
        throw new Error('VSF • 東京 / <b>réglages</b>');
      if (command === 'plugin_accept' && changesPreview) {
        if (host.dataset.refusal)
          throw {
            kind: host.dataset.refusal,
            detail: 'Été • 東京 / <b>manifest.json</b>',
          };
        await new Promise<void>((resolve) =>
          host.addEventListener('finish-accept', () => resolve(), {
            once: true,
          }),
        );
        failedRefreshes = 2;
        throw new Error('Lost reply');
      }
      if (command === 'automatic_choices') return structuredClone(automatic);
      if (command === 'automatic_choices_save') {
        automatic = structuredClone(args.items!);
        host.dataset.automatic = JSON.stringify(automatic);
        return null;
      }
      if (command === 'plugin_choices') return structuredClone(saved);
      if (command === 'plugin_choices_save') {
        if (pendingSave) await pendingSave;
        saved = structuredClone(args.items!);
        if (language)
          host.dataset.saved = saved.map((item) => item.trust.entry).join(',');
        return null;
      }
      if (command === 'plugin_manifest' && language) {
        assert(
          args.path === pickerPath || batchPreview,
          'Unexpected inspection path',
        );
        return {
          name: '<img src=x onerror=alert(1)>',
          id: 'local.checker',
          api: 'vsf-1',
          editorialLanguages: host.dataset.unknown ? [] : ['es-419', 'fr-CA'],
          requires: ['rules', 'scene-data'],
          settings: { ['A'.repeat(128)]: '"<b>literal</b>"', enabled: 'false' },
          fingerprint: (host.dataset.unknown ? 'b' : 'a').repeat(64),
        };
      }
      if (command === 'plugin_inspect' && language) {
        const scenario = host.dataset.scenario;
        const oversized = scenario === 'large';
        const entries =
          scenario === 'limit'
            ? Array.from({ length: 33 }, (_, i) => 'checker' + i + '.js')
            : [
                'duration.js',
                'general/general_plugin.js',
                'vérification_des_sous_titres_et_des_intervalles.js',
                ...(oversized ? [] : ['legacy.js']),
              ];
        return {
          entries: entries.map((entry) => ({
            ...structuredClone(imported),
            path: imported.trust.root + '/' + entry,
            trust: { ...imported.trust, entry },
            name: entry === 'duration.js' ? 'Duration' : entry,
          })),
          dependencies: ['common/common.js', 'action_étendue.js'],
          windows1252: scenario ? [] : ['legacy.js'],
          unavailable: [oversized ? 'large.js' : 'broken.js'],
          oversized,
          utf8Only: Object.fromEntries(
            entries
              .filter((entry) => entry !== 'legacy.js')
              .map((entry) => [entry, 'b'.repeat(64)]),
          ),
        };
      }
      if (command === 'plugin_inspect')
        return {
          entries: folderPreview
            ? [
                'duration.js',
                'general/general_plugin.js',
                'line.js',
                'speed.js',
              ].map((entry) => ({
                ...structuredClone(imported),
                path: imported.trust.root + '/' + entry,
                trust: { ...imported.trust, entry },
                name:
                  entry === 'general/general_plugin.js'
                    ? 'General actions'
                    : entry[0]!.toUpperCase() + entry.slice(1, -3),
                ...(entry === 'duration.js'
                  ? {}
                  : { parameters: [], description: '' }),
              }))
            : structuredClone(inspected),
          dependencies: ['common/common.js'],
          windows1252:
            folderPreview || inspected.length > 1 ? [] : ['common/common.js'],
          unavailable:
            folderPreview || inspected.length > 1 ? [] : ['broken.js'],
          oversized: false,
          utf8Only: { 'duration.js': 'b'.repeat(64) },
        };
      if (command === 'choose_file') {
        if (args.kind === 'pluginFolder') return imported.trust.root;
        assert(args.kind === 'plugin', 'Wrong chooser');
        return pickerCancel ? null : pickerPath;
      }
      if (command === 'plugin_start') {
        starts++;
        if (language) host.dataset.starts = String(starts);
        input = structuredClone(args.input!);
        if (language) {
          host.dataset.pin = input.expectedFingerprint ?? '';
          host.dataset.action = String(input.settings.Action ?? '');
          if (params.has('delayed') && input.settings.Action)
            await new Promise<void>((resolve) =>
              host.addEventListener('finish-preview', () => resolve(), {
                once: true,
              }),
            );
        }
        cancelled = false;
        if (batchMode) {
          const path = args.path!;
          if (batchPreview && starts === 1 && !params.has('inspect'))
            await new Promise<void>((resolve) =>
              host.addEventListener('finish-check', () => resolve(), {
                once: true,
              }),
            );
          if (params.has('inspect'))
            host.dataset.predecessor = String(input.previousCheck);
          requests.push({ id: starts, input, path });
          const changed =
            !!host.dataset.changed &&
            path.includes('vss-speed') &&
            input.expectedFingerprint === 'a'.repeat(64);
          const failed = path.includes('broken') || changed;
          view = {
            ...pluginReview,
            id: starts,
            path,
            mode: input.mode,
            phase: failed ? 'failed' : 'reviewing',
            approximateTextWidth: path.includes('vss-'),
            name: path.split('/')[2]!,
            problem: changed ? { kind: 'packageChanged' } : null,
            error: failed ? 'Missing script' : null,
            findingsTotal: failed ? 0 : batchPreview ? doc.cues.length : 10000,
            findings: [],
            changesTotal: 0,
            rows: [],
          };
          return starts;
        }
        view = {
          ...structuredClone(pluginReview),
          fingerprint: input.expectedFingerprint ?? pluginReview.fingerprint,
          id: starts,
          mode: input.mode,
          phase: 'reviewing',
          approximateTextWidth: generalMode,
          general: generalMode
            ? {
                status: '<b>Selected</b>',
                columns: [
                  ['Duration', '1234'],
                  ['Pixels', '454'],
                  ['Balance', '90%'],
                ],
                widths: [80, 80, 80],
                grid: [],
                cueIndex: 1,
                actions: {
                  Trim: 'Trim lines',
                  OnSplitSubtitle: hookSample.general.actions.OnSplitSubtitle,
                  OnRangeStopDblClick:
                    hookSample.general.actions.OnRangeStopDblClick,
                },
                suggestions: { Trim: 'Shift+Ctrl+U' },
              }
            : null,
          settings: { flag: true, name: 'Été', number: 3.5 },
          logs: ['<b>literal log</b>'],
          findingsTotal: 51,
          findings: Array.from({ length: 51 }, (_, i) => ({
            cueId: String(i + 1),
            message: '<b>literal finding</b>',
          })),
          changesTotal: input.mode === 'fix' ? 2 : 0,
          rows: input.mode === 'fix' ? structuredClone(pluginReview.rows) : [],
        };
        if (params.has('manifest') && host.dataset.changed) {
          view = {
            ...view,
            phase: 'failed',
            fingerprint: null,
            problem: { kind: 'packageChanged' },
            error: 'changed package',
            findingsTotal: 0,
            findings: [],
          };
        }
        if (changesPreview && input.mode === 'fix') {
          view.approximateTextWidth = true;
          view.changesTotal = starts === 1 ? 51 : 0;
          view.rows = Array.from({ length: view.changesTotal }, (_, i) => ({
            ...structuredClone(pluginReview.rows[i % 2]!),
            cueIndex: i,
            cueId: String(i + 1),
          }));
          view.findings = [];
          view.findingsTotal = 0;
        }
        if (singlePreview) {
          view.approximateTextWidth = true;
          view.settings['extra_setting_'.repeat(5)] = 'Été';
          if (params.has('failures')) {
            const issue = (
              [
                'cursorUnavailable',
                'rsTargetUnavailable',
                'scenesUnavailable',
                'runnerFailed',
                'invalidReply',
              ] as const
            )[starts - 5];
            const timeout =
              !issue &&
              (starts === 1 || (input.mode === 'fix' && !input.retryPreview));
            view = {
              ...view,
              phase: 'failed',
              name: null,
              canFix: false,
              problem: issue
                ? { kind: issue }
                : timeout
                  ? {
                      kind: 'timeout',
                      name: 'Contrôle <b>東京</b>',
                      seconds: 1,
                    }
                  : {
                      kind: input.retryPreview
                        ? 'retryChanged'
                        : 'packageChanged',
                    },
              error:
                issue === 'runnerFailed'
                  ? 'VSF • 東京 / vsf.exe'
                  : 'Worker diagnostic',
              canRetryPreview: timeout && input.mode === 'fix',
              rows: [],
              changesTotal: 0,
              findings: [],
              findingsTotal: 0,
            };
            if (starts === 10) {
              view.problem = null;
              view.error = 'VSF • 東京 / vsf.exe';
            }
            return starts;
          }
          if (input.mode === 'fix' && !input.retryPreview)
            failNextPreview = true;
          if (input.mode === 'check' && starts > 1) {
            view.findings = [];
            view.findingsTotal = 0;
            view.scopeCount = view.selectionCount = 1;
            view.sceneCoverage = 'noMedia';
          }
        }
        if (language && params.has('hooks'))
          view.general = structuredClone(hookSample.general);
        if (failNextPreview) {
          failNextPreview = false;
          view = {
            ...view,
            phase: 'failed',
            error:
              'Rule timed out during preview execution. No changes were applied.',
            canRetryPreview: true,
            changesTotal: 0,
            rows: [],
          };
          return starts;
        }
        if (view.rows.length) {
          view.rows[0]!.before.text = {
            text: '😀',
            totalBytes: bytes.length,
            truncated: true,
          };
          if (changesPreview) {
            view.rows[1]!.after.text = structuredClone(
              view.rows[0]!.before.text,
            );
          }
          view.rows[1]!.outsideScope = true;
          view.rows[1]!.warning = { part: null, markup: 'changed' };
          if (changesPreview) {
            view.rows[2]!.warning = { part: 'first', markup: null };
            view.rows[3]!.warning = { part: 'second', markup: 'placement' };
            view.rows[4]!.warning = { part: null, markup: 'tooLarge' };
          }
        }
        return starts;
      }
      if (command === 'plugin_view' && params.has('catalog'))
        return (await import('./localized-actions')).capturedReview;
      if (command === 'plugin_view' && batchMode) {
        if (cancelled && args.limit === 1)
          return { ...view, phase: 'cancelled' };
        const offset = args.findingsOffset!;
        assert(
          args.limit === 200 && offset % 200 === 0,
          'Unbounded or out-of-order page',
        );
        return {
          ...view,
          findingsOffset: offset,
          findings: view.error
            ? []
            : Array.from(
                { length: Math.min(200, view.findingsTotal - offset) },
                (_, i) => ({
                  cueId: String(offset + i + 1),
                  message: '<b>literal</b> ' + (offset + i + 1),
                }),
              ),
        };
      }
      if (
        command === 'plugin_view' &&
        delayPage &&
        args.findingsOffset === 50
      ) {
        delayPage = false;
        await new Promise<void>((resolve) =>
          host.addEventListener('finish-page', () => resolve(), { once: true }),
        );
      }
      if (command === 'plugin_view')
        return {
          ...structuredClone(view),
          phase: cancelled ? 'cancelled' : view.phase,
          findingsOffset: args.findingsOffset ?? 0,
          changesOffset: args.changesOffset ?? 0,
          rows: view.rows.slice(
            args.changesOffset ?? 0,
            (args.changesOffset ?? 0) + 50,
          ),
          findings: view.findings.slice(
            args.findingsOffset ?? 0,
            (args.findingsOffset ?? 0) + 50,
          ),
        };
      if (command === 'plugin_cancel') {
        cancelled = true;
        return;
      }
      if (command === 'plugin_text') {
        const offset = args.offset ?? 0;
        const end = offset === 0 ? 4 : bytes.length;
        return {
          offset,
          nextOffset: end,
          totalBytes: bytes.length,
          text: new TextDecoder().decode(bytes.slice(offset, end)),
        };
      }
      throw new Error(`Unexpected IPC ${command}`);
    },
  },
});
const subtitles = new DocumentSession({
  chooseFile: async () => null,
  resyncAccept: async () => doc,
  timingFixAccept: async () => doc,
  documentAction: async (action) => {
    if (action.kind === 'status' && failedRefreshes > 0) {
      failedRefreshes--;
      throw new Error('Offline');
    }
    if (action.kind === 'edit' || action.kind === 'editStyled') {
      doc = {
        ...doc,
        revision: doc.revision + 1,
        cues: doc.cues.map((cue) =>
          cue.id === action.cueId ? { ...cue, text: action.text } : cue,
        ),
      };
    }
    return structuredClone(doc);
  },
  pluginAccept: async (_id, current) => {
    assert(
      JSON.stringify(current) === JSON.stringify(input),
      'Acceptance changed invocation',
    );
    if (changesPreview) return pluginAccept(_id, current);
    doc = { ...doc, revision: doc.revision + 1, dirty: true, canUndo: true };
    return structuredClone(doc);
  },
});
let app: ReturnType<typeof mount> | null = null;
async function run() {
  try {
    if (batchPreview || changesPreview)
      doc.cues = Array.from({ length: 101 }, (_, i) => ({
        ...doc.cues[0]!,
        id: i + 1,
      }));
    await subtitles.command({ kind: 'status' });
    let list = new PluginList();
    if (language) {
      await Promise.all([
        import('@fontsource-variable/inter/wght.css'),
        import('../../../src/lib/ui/tokens.css'),
        import('../../../src/lib/ui/base.css'),
      ]);
      if (params.has('loadFailure')) {
        host.dataset.fault = 'plugin_choices';
        await list.reload();
      }
      setSystemLanguages(params.getAll('systemLanguage'));
      startInterface(params.has('automatic') ? null : language);
      heading.hidden = output.hidden = true;
      host.dataset.starts = '0';
      host.dataset.saved = '';
    }
    let preview = null;
    if (batchPreview) {
      for (const name of ['vss-speed', 'broken', 'duration'])
        list.choose('/fixtures/' + name + '/manifest.json', true);
      list.active = 0;
      if (params.has('inspect'))
        list.register(list.current, {
          ...pluginReview,
          fingerprint: 'a'.repeat(64),
          general: null,
        });
    } else if (params.has('manifest')) {
      await list.reload();
      list.choose(pickerPath, false);
      host.addEventListener('save-grants', async () => {
        await list.saved();
        host.dataset.saved = 'done';
      });
    } else if (singlePreview || changesPreview) {
      list.choose(pickerPath, false);
    } else if (language && params.has('hooks')) {
      list = hookList();
      const stale = params.get('staleSelection');
      if (stale) {
        const editor = document.createElement('textarea');
        editor.value = subtitles.text + (stale === 'text' ? ' previous' : '');
        editor.setSelectionRange(0, 2);
        subtitles.pluginSelection.enter(editor, editor);
        subtitles.pluginSelection.capture(subtitles, editor);
        if (stale === 'group') subtitles.selectAll();
      }
      if (params.has('palette')) {
        app = mount(ActionBrowser, {
          target: host,
          props: {
            mode: 'commands',
            cues: [],
            ...(params.has('catalog')
              ? { shortcuts: preferences.shortcuts }
              : {}),
            pluginActions: params.has('catalog')
              ? await (
                  await import('./localized-actions')
                ).localizedActions(language, host)
              : list.actions,
            onaction: async () => {},
            onclose: async () => {},
            oncue: async () => {},
            onplugin: async (item) => {
              host.dataset.action = item.id;
            },
            context: {
              ready: true,
              busy: false,
              document: true,
              media: false,
              available: true,
              cue: true,
              cues: true,
              draft: false,
              styled: false,
              webvtt: false,
              undo: false,
              redo: false,
              range: false,
              scenesRunning: false,
              scenesPending: false,
              previousScene: false,
              nextScene: false,
              problems: false,
              previousProblem: false,
              nextProblem: false,
              operations: {},
            },
          },
        });
        return;
      }
      if (params.has('compact')) {
        const id = 'OnRangeStartDblClick';
        list.useHandler(
          id,
          list.actions.find((item) => item.id === id),
        );
        subtitles.text += ' draft';
        preview = pluginTrigger(list.handler(id)!, subtitles, () => ({
          session: emptyStatus.session,
          playhead: null,
          quality: 'profile/scene',
        }));
      }
    } else if (language && params.has('assign')) {
      const packs = await gesturePacks(imported);
      list = packs.list;
      subtitles.text += ' draft';
      // Observe the labels after Svelte handles the change at the mount point.
      window.addEventListener('change', async () => {
        await tick();
        host.dataset.start = list.handlerLabel(packs.start) ?? '';
        host.dataset.end = list.handlerLabel(packs.end) ?? '';
      });
    } else if (folderPreview && !params.has('loadFailure')) await list.reload();
    app = mount(PluginDialog, {
      target: host,
      props: {
        list,
        preview,
        subtitles,
        media: {
          status: emptyStatus,
          pausedCursorMs: params.has('paused') ? 61000 : null,
        },
        context: () => 'profile/scene',
        onclose: () => {},
        oncue: (id) => subtitles.inspectCue(id),
        onaccepted: () => {
          accepted++;
        },
      },
    });
    if (folderPreview) return;
    await tick();
    assert(button('Run checker').disabled, 'Running without a package enabled');
    const cps = host.querySelector<HTMLInputElement>(
      '[aria-label="Plugin CPS target"]',
    )!;
    cps.value = '20';
    cps.dispatchEvent(new Event('input', { bubbles: true }));
    button('Choose plugin…').click();
    await until(() => !button('Choose plugin…').disabled);
    assert(
      button('Run checker').disabled,
      'Cancelled chooser selected a package',
    );
    pickerCancel = false;
    button('Choose plugin…').click();
    await until(() => !button('Run checker').disabled);
    subtitles.text += ' draft';
    await tick();
    assert(
      button('Run checker').disabled && button('Preview plugin fixes').disabled,
      'Draft was silently included',
    );
    button('Discard cue draft').click();
    await tick();
    button('Run checker').click();
    await until(() => !!host.querySelector('[aria-label="Plugin findings"]'));
    assert(
      !host.textContent!.includes('Accept plugin changes') &&
        !host.querySelector('b'),
      'Checker mutated or injected markup',
    );
    assert(
      (input as PluginInput | null)?.cpsTarget === 20,
      'Initial CPS target lost after cancelled and completed choosers',
    );
    assert(host.textContent!.includes('1–50 of 51'), 'Findings were not paged');
    button('Next findings').click();
    await until(() => host.textContent!.includes('51–51 of 51'));
    assert(button('Next findings').disabled, 'Last findings page did not stop');
    passed(
      'Package chooser, draft protection, read-only checking, escaped findings and pagination work',
    );
    const details = host.querySelector(
      'fieldset details',
    ) as HTMLDetailsElement;
    details.open = true;
    await tick();
    button('Edit effective settings').click();
    await tick();
    assert(
      host.querySelector('[aria-label="Setting 1 type"]'),
      'Effective settings cannot be edited',
    );
    failNextPreview = true;
    button('Preview plugin fixes').click();
    const retry = 'Retry this preview with a 3 s limit';
    await until(() => host.textContent!.includes(retry));
    const failed = starts;
    assert(
      !host.textContent!.includes('Accept plugin changes') &&
        host.textContent!.includes('No changes were applied'),
      'Timed-out preview retained actionable edits or omitted recovery guidance',
    );
    button(retry).click();
    await until(() => starts > failed);
    assert(
      (input as PluginInput | null)?.retryPreview === failed,
      'Retry did not name the timed-out preview',
    );
    await until(
      () =>
        host.textContent!.includes('Accept plugin changes') &&
        !button('Accept plugin changes').disabled,
    );
    assert(
      host.textContent!.includes('Outside selected scope') &&
        host.textContent!.includes('across all pages'),
      'Neighbor mutation was hidden',
    );
    assert(
      host.textContent!.includes('{\\i1}Été'),
      'Raw ASS tags missing from review',
    );
    button('Read full before text for cue 1').click();
    await until(() => !!host.querySelector('[aria-label="Full plugin text"]'));
    assert(
      !button('Next text chunk').disabled,
      'Full-text continuation missing',
    );
    button('Next text chunk').click();
    await until(() => button('Next text chunk').disabled);
    assert(
      host
        .querySelector('[aria-label="Full plugin text"]')!
        .textContent!.includes('<b>Été</b>') && !host.querySelector('b'),
      'Full text was lost or interpreted as markup',
    );
    button('First text chunk').click();
    await until(() => !button('Next text chunk').disabled);
    passed(
      'Fix review exposes raw tags, neighbor changes, typed settings and complete bounded Unicode text',
    );
    button('Accept plugin changes').click();
    await until(() => accepted === 1);
    assert(
      subtitles.snapshot.canUndo &&
        !host.textContent!.includes('Accept plugin changes'),
      'Accepted snapshot or review retirement missing',
    );
    passed('Accepted fixes flow through DocumentSession and retire the review');
    details.open = false;
    const editor = document.createElement('textarea');
    editor.value = subtitles.text;
    editor.setSelectionRange(1, 3, 'backward');
    const launcher = document.createElement('button');
    launcher.dataset.pluginLauncher = '';
    const waveform = document.createElement('canvas');
    const selection = subtitles.pluginSelection;
    selection.enter(editor, editor);
    selection.enter(waveform, editor);
    selection.capture(subtitles, editor);
    selection.applied(subtitles);
    editor.setSelectionRange(0, 0);
    selection.restore(subtitles, editor);
    assert(
      selection.read(subtitles) === null && editor.selectionEnd === 0,
      'Waveform inherited an inactive editor highlight or restored the editor',
    );
    editor.setSelectionRange(1, 3, 'backward');
    selection.enter(editor, editor);
    selection.enter(launcher, editor);
    selection.capture(subtitles, editor);
    selection.enter(null);
    await subtitles.pluginSelection.fromPalette(async () => {
      editor.setSelectionRange(0, 0);
      subtitles.pluginSelection.capture(subtitles, editor);
    });
    generalMode = true;
    button('Run checker').click();
    await until(
      () => !!host.querySelector('[aria-label="VSS selection tools"]'),
    );
    assert(
      !host.querySelector('b') &&
        host.textContent!.includes('1234') &&
        host.textContent!.includes('Pixel widths are estimates.') &&
        host
          .querySelectorAll('.values dd')[1]
          ?.textContent?.trim()
          .startsWith('≈') &&
        host
          .querySelectorAll('.values dd')[2]
          ?.textContent?.trim()
          .startsWith('≈') &&
        button('Preview action').disabled,
      'Selection details or action activation incorrect',
    );
    const handlers =
      host.querySelectorAll<HTMLSelectElement>('.handlers select');
    assert(
      handlers.length === 2 && !list.handler('OnSplitSubtitle'),
      'VSS replaced a native gesture automatically',
    );
    const split = handlers[0]!;
    split.value = '0';
    split.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    assert(
      list.handler('OnSplitSubtitle')?.plugin === list.current &&
        !list.handler('OnRangeStopDblClick'),
      'Wrong gesture changed',
    );
    split.value = '-1';
    split.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    assert(!list.handler('OnSplitSubtitle'), 'Native split was not restored');
    passed('Timing handlers are independent and require an explicit choice');
    const action = host.querySelector<HTMLSelectElement>(
      '[aria-label="VSS action"]',
    )!;
    action.value = 'Trim';
    action.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    button('Preview action').click();
    await until(() => host.textContent!.includes('Preview · Trim lines'));
    assert(
      (input as PluginInput | null)?.settings.Action === 'Trim' &&
        host.textContent!.includes('Check line breaks against the video') &&
        (input as PluginInput | null)?.textSelection?.join() === '1,3' &&
        !button('Accept plugin changes').disabled,
      'Action did not enter preview',
    );
    button('Accept plugin changes').click();
    await until(() => accepted === 2);
    subtitles.pluginSelection.restore(subtitles, editor);
    assert(
      editor.selectionStart === 1 &&
        editor.selectionEnd === 3 &&
        editor.selectionDirection === 'backward',
      'Lost editor range after action',
    );
    subtitles.selectAll();
    assert(
      subtitles.pluginSelection.read(subtitles) === 'selectionSingle',
      'Highlighted action widened to a group',
    );
    subtitles.select(subtitles.selected);
    subtitles.text += ' stale';
    assert(
      subtitles.pluginSelection.read(subtitles) === 'selectionChanged',
      'Stale text selection reused',
    );
    subtitles.revert();
    subtitles.pluginSelection.capture(subtitles);
    passed(
      'Reversed editor selection survives command discovery, preview and acceptance, stale and ambiguous highlights fail closed',
    );
    const command = list.actions[0]!;
    assert(
      command.label === 'Trim lines' &&
        !command.key &&
        command.suggestion === 'Shift+Ctrl+U',
      'Suggestion installed without approval',
    );
    await unmount(app);
    const beforePreview = starts;
    const waiting = {
      session: emptyStatus.session,
      playhead: 100,
      quality: 'profile/scene',
    };
    const prepare = () =>
      pluginTrigger(command, subtitles, () => ({ ...waiting }));
    const mountPreview = () =>
      mount(PluginDialog, {
        target: host,
        props: {
          list,
          subtitles,
          preview: prepare(),
          media: { status: emptyStatus, pausedCursorMs: waiting.playhead },
          context: () => waiting.quality,
          onclose: () => {},
          oncue: () => {},
          onaccepted: () => {},
        },
      });
    list.feedbackRunning = true;
    app = mountPreview();
    await tick();
    waiting.playhead++;
    list.feedbackRunning = false;
    await until(() => host.textContent!.includes('timing context changed'));
    assert(starts === beforePreview, 'Ran delayed action at a new cursor');
    await unmount(app);
    const request = prepare();
    waiting.quality = 'other';
    assert(!request.current(), 'Action followed changed scene data');
    waiting.quality = 'profile/scene';
    waiting.session++;
    assert(!request.current(), 'Action followed a new video');
    waiting.session--;
    assert(request.current(), 'Valid action was rejected');
    subtitles.text += ' edit';
    app = mountPreview();
    await tick();
    button('Apply draft and preview').click();
    waiting.playhead++;
    await until(() => host.textContent!.includes('timing context changed'));
    assert(
      starts === beforePreview &&
        !subtitles.dirty &&
        !request.current() &&
        request.current(true) === false,
      'Applied draft bypassed timing check',
    );
    waiting.playhead--;
    assert(
      request.current(true) && !request.current(),
      'Draft adoption was not distinguished from a stale document',
    );
    await unmount(app);
    passed(
      'Delayed previews keep their original playhead, media and scene context across live checks and draft application',
    );
    app = mountPreview();
    await tick();
    const bounds = host.querySelector('dialog')!.getBoundingClientRect();
    await until(() => !button('Apply all changes').disabled);
    const ready = host.querySelector('dialog')!.getBoundingClientRect();
    assert(
      bounds.top === ready.top && bounds.height === ready.height,
      'Preview moved while loading',
    );
    assert(
      starts === beforePreview + 1 &&
        (input as PluginInput | null)?.expectedFingerprint ===
          pluginReview.fingerprint &&
        !host.querySelector('[aria-label="VSS action"]') &&
        !button('Apply all changes').disabled,
      'Direct action reran discovery or skipped version pin',
    );
    await unmount(app);
    list.current.enabled = false;
    assert(!list.actions.length, 'Disabled action remained visible');
    list.forgetActions(list.current);
    list.current.enabled = true;
    assert(
      !list.actions.length && !new PluginList().actions.length,
      'Re-enabling or opening another window revived a stale action',
    );
    passed(
      'Direct VSS preview pins code and keeps registrations local to the enabled package',
    );
    app = mount(PluginDialog, {
      target: host,
      props: {
        list,
        subtitles,
        media: { status: emptyStatus, pausedCursorMs: null },
        context: () => 'profile/scene',
        onclose: () => {},
        oncue: (id) => subtitles.inspectCue(id),
        onaccepted: () => {},
      },
    });
    await tick();
    list.choose('/fixtures/other/manifest.json', true);
    list.active = 0;
    await tick();
    button('Run checker').click();
    await until(() => !!host.querySelector('[aria-label="VSS action"]'));
    const enabledBox = host.querySelector<HTMLInputElement>(
      '.checker input[type="checkbox"]',
    )!;
    enabledBox.click();
    await tick();
    assert(
      !list.actions.length && !list.current.enabled,
      'Unticked manifest kept its registered actions',
    );
    const manual = host.querySelector<HTMLSelectElement>(
      '[aria-label="VSS action"]',
    )!;
    manual.value = 'Trim';
    manual.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
    button('Preview action').click();
    await until(() => host.textContent!.includes('Preview · Trim lines'));
    assert(
      (input as PluginInput | null)?.expectedFingerprint ===
        pluginReview.fingerprint &&
        !button('Accept plugin changes').disabled &&
        !list.actions.length,
      'Manual preview lost the reviewed code identity after checkbox change',
    );
    enabledBox.click();
    list.remove(1);
    await tick();
    passed(
      'Manual action previews remain pinned after removing the manifest from enabled checks',
    );
    generalMode = false;
    batchMode = true;
    doc = {
      ...doc,
      cues: Array.from({ length: 10000 }, (_, i) => ({
        ...doc.cues[0]!,
        id: i + 1,
      })),
    };
    await subtitles.command({ kind: 'status' });
    for (const name of [
      'broken',
      'vss-one',
      'disabled',
      'vss-two',
      'vss-two',
    ]) {
      pickerPath = '/fixtures/' + name + '/manifest.json';
      button('Add checker…').click();
      await until(() => !button('Add checker…').disabled);
    }
    function click(label: string) {
      host
        .querySelector<HTMLButtonElement>('[aria-label="' + label + '"]')!
        .click();
    }
    click('Enable /fixtures/disabled/manifest.json');
    click('Move /fixtures/vss-one/manifest.json up');
    await tick();
    assert(
      requests.length === 0 && host.querySelectorAll('.checker').length === 5,
      'Choosing packages executed scripts or added duplicates',
    );
    const runEnabled = button('Run enabled (4)');
    const top = runEnabled.getBoundingClientRect().top;
    runEnabled.click();
    await until(() => requests.length > 0);
    assert(
      runEnabled.disabled && !button('Cancel checks').disabled,
      'Batch did not reserve controls',
    );
    await new Promise((resolve) => requestAnimationFrame(resolve));
    assert(
      runEnabled.disabled && runEnabled.getBoundingClientRect().top === top,
      'Worker pages blocked rendering or moved actions',
    );
    await until(() => host.textContent!.includes('Findings (30000)'));
    assert(
      host.textContent!.includes('Pixel widths are estimates.'),
      'Batch hid width uncertainty',
    );
    assert(
      runEnabled.getBoundingClientRect().top === top,
      'Completion moved actions',
    );
    assert(
      requests.map((r) => r.path.split('/')[2]).join(',') ===
        'plugin,vss-one,broken,vss-two',
      'Order, disabled package or failure handling',
    );
    assert(
      requests.every(
        ({ input }, index) =>
          input.mode === 'check' &&
          !Object.hasOwn(input.settings, 'Action') &&
          input.previousCheck === (requests[index - 1]?.id ?? null),
      ),
      'Non-checking run or broken worker chain',
    );
    assert(
      requests[0]!.input.cpsTarget === 20 &&
        requests[1]!.input.cpsTarget === null &&
        requests[0]!.input.settings.name === 'Été' &&
        !Object.keys(requests[1]!.input.settings).length,
      'Settings leaked between plugins',
    );
    const results = host.querySelector('[aria-label="Combined findings"]')!;
    assert(
      results.querySelectorAll('li').length === 50 &&
        !results.querySelector('b') &&
        results.textContent?.includes('Incomplete results') &&
        results.textContent.includes('broken/manifest.json') &&
        results.textContent.includes('Missing script'),
      'Failed package missing or list unbounded',
    );
    const filter = results.querySelector('select')!;
    filter.selectedIndex = 4;
    filter.dispatchEvent(new Event('change'));
    await tick();
    assert(
      results.querySelector('li')!.textContent!.includes('vss-two') &&
        results.textContent!.includes('1–50 of 10000'),
      'Checker filter or attribution missing',
    );
    button('Next findings').click();
    await tick();
    button('Cue 51').click();
    await tick();
    assert(
      subtitles.selected === 51 &&
        !host.querySelector('[aria-label="Combined findings"]'),
      'Selecting a result did not navigate or retire stale evidence',
    );
    passed(
      '10,000 cues, 3 checks, disabled and failed packages, per-plugin overrides, bounded rendering, filtering and cue navigation',
    );
    for (const item of list.items.filter((item) => item.enabled)) {
      click('Remove ' + item.path);
      await tick();
    }
    const last = list.current;
    assert(
      list.items.length === 1 && !last.enabled,
      'Expected one disabled checker',
    );
    const toggle = host.querySelector<HTMLInputElement>('.checker input')!;
    toggle.focus();
    click('Enable ' + last.path);
    await tick();
    assert(
      last.enabled && document.activeElement === toggle,
      'Cannot re-enable the last manual package without losing focus',
    );
    passed(
      'A sole disabled manifest can be re-enabled after removing the other packages',
    );
    await unmount(app);
    app = null;
    await testLive(
      subtitles,
      async () => {
        doc = { ...doc, revision: doc.revision + 1 };
        await subtitles.command({ kind: 'status' });
      },
      until,
    );
    passed(
      'Live feedback coalesces navigation and retires stale, failed and disabled work',
    );
    const folderList = new PluginList();
    await folderList.reload();
    app = mount(PluginDialog, {
      target: host,
      props: {
        list: folderList,
        subtitles,
        media: { status: emptyStatus, pausedCursorMs: null },
        context: () => 'profile/scene',
        onclose: () => {},
        oncue: () => {},
        onaccepted: () => {},
      },
    });
    await tick();
    const before = starts;
    button('Import VSS folder…').click();
    await until(() => !!host.querySelector('.review'));
    button('Cancel import').click();
    await tick();
    assert(
      !saved.length && !folderList.current.path && starts === before,
      'Cancelled import trusted or ran a script',
    );
    button('Import VSS folder…').click();
    await until(() => !!host.querySelector('.review'));
    const legacy = host.querySelector<HTMLInputElement>(
      '.review > label input',
    );
    assert(
      legacy &&
        !legacy.checked &&
        legacy.parentElement?.textContent?.includes('common/common.js') &&
        host
          .querySelector('.review [role="alert"]')
          ?.textContent?.includes('broken.js'),
      'Folder review did not identify fallback and skipped paths',
    );
    legacy!.click();
    await tick();
    button('Trust and import').click();
    await until(
      () =>
        !!saved.length &&
        !!host.querySelector('.checker') &&
        !button('Override').matches(':disabled'),
    );
    assert(
      starts === before &&
        folderList.current.trust?.fingerprint === imported.trust.fingerprint,
      'Import ran scripts or lost the fingerprint',
    );
    for (const changed of [false, true]) {
      if (changed) imported.trust.fingerprint = 'c'.repeat(64);
      button('Refresh').click();
      await until(() => !!host.querySelector('.review'));
      assert(
        host.querySelector<HTMLInputElement>('.review > label input')
          ?.checked === !changed,
        'Legacy decoding selection did not match previous trust',
      );
      button('Cancel import').click();
      await tick();
    }
    imported.trust.fingerprint = 'a'.repeat(64);
    button('Override').click();
    await tick();
    assert(
      folderList.current.settings[0]?.value === '1000',
      'Missing script default',
    );
    button('Reset').click();
    await tick();
    assert(!folderList.current.settings.length, 'Reset retained override');
    folderList.current.rs = '2';
    folderList.current.enabled = false;
    await folderList.saved();
    const restart = new PluginList();
    await restart.reload();
    assert(
      !restart.current.enabled && restart.current.rs === '2',
      'Lost saved settings after restart',
    );
    folderList.current.enabled = true;
    await folderList.saved();
    folderList.choose(pickerPath, true);
    batchMode = false;
    await tick();
    button('Preview plugin fixes').click();
    await until(() => host.textContent!.includes('Accept plugin changes'));
    const accept = button('Accept plugin changes');
    let finishSave!: () => void;
    pendingSave = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    click('Enable ' + imported.path);
    folderList.persist();
    await tick();
    assert(
      accept.disabled && button('Run enabled (1)').disabled,
      'A manual package could bypass a pending trust update',
    );
    finishSave();
    await folderList.saved();
    await tick();
    assert(!accept.disabled, 'Manual preview stayed blocked after saving');
    batchMode = true;
    button('Run enabled (1)').click();
    await until(() => !!host.querySelector('[aria-label="Combined findings"]'));
    // Restore the exact batch inputs while the first toggle is still saving.
    pendingSave = new Promise<void>((resolve) => {
      finishSave = resolve;
    });
    click('Enable ' + imported.path);
    folderList.persist();
    click('Enable ' + imported.path);
    await tick();
    assert(button('Cue 1').disabled, 'Finding could hide a pending update');
    finishSave();
    await folderList.saved();
    await tick();
    assert(!button('Cue 1').disabled, 'Finding stayed blocked after saving');
    pendingSave = null;
    folderList.remove(1);
    await tick();
    passed('Mixed-list previews and findings wait for trust updates');
    folderList.current.parameters = [
      ['ParamExpression', String.raw`"\\btexte\\b"`, 'regular expression'],
    ];
    await tick();
    button('Override').click();
    await tick();
    assert(
      folderList.current.settings[0]?.value === String.raw`\btexte\b`,
      'An escaped default changed when overridden',
    );
    let rejectSave!: (error: Error) => void;
    pendingSave = new Promise<void>((_, reject) => {
      rejectSave = reject;
    });
    button('Forget folder').click();
    await tick();
    assert(
      button('Close plugins').disabled,
      'Pending trust update could be hidden',
    );
    rejectSave(new Error('Previous permissions still apply'));
    await until(() =>
      host.textContent!.includes(interfaceText().t('plugins:notSaved')),
    );
    assert(
      !button('Close plugins').disabled &&
        saved.length === 1 &&
        host.querySelector('[role="alert"]')?.getAttribute('title') ===
          'Previous permissions still apply',
      'Failed removal hid the previous grant or trapped the dialog',
    );
    pendingSave = null;
    button('Reload saved choices').click();
    await until(
      () =>
        !!host.querySelector('.checker') && !button('Forget folder').disabled,
    );
    button('Forget folder').click();
    await tick();
    await folderList.saved();
    assert(!saved.length && !folderList.current.path, 'Forget kept trust');
    passed('VSS review, cancel, trust, defaults, reset, restart and forget');
    folderList.choose(pickerPath, true);
    inspected = Array.from({ length: 32 }, (_, i) => {
      const entry = 'checker' + i + '.js';
      return {
        ...structuredClone(imported),
        trust: { ...imported.trust, entry },
        path: imported.trust.root + '/' + entry,
      };
    });
    button('Import VSS folder…').click();
    await until(() => !!host.querySelector('.review'));
    assert(
      button('Trust and import').disabled &&
        host.textContent!.includes('Uncheck 1 to import.'),
      'Review failed to count the existing manifest',
    );
    host.querySelector<HTMLInputElement>('.entries input')!.click();
    await tick();
    button('Trust and import').click();
    await until(
      () => saved.length === 31 && !button('Run enabled (32)').disabled,
    );
    assert(
      folderList.full && button('Add checker…').disabled,
      'Overfilled mixed list',
    );
    const signature = folderList.signature;
    let refused = false;
    try {
      folderList.importFolder(inspected, imported.trust.root);
    } catch (e) {
      refused = String(e).includes('32');
    }
    await folderList.saved();
    assert(
      refused && saved.length === 31 && signature === folderList.signature,
      'Oversized refresh replaced the previous choices',
    );
    requests.length = 0;
    button('Run enabled (32)').click();
    await until(() => requests.length > 0);
    assert(host.textContent!.includes('of 32'), 'Missing full-list progress');
    button('Cancel checks').click();
    await until(() => host.textContent!.includes('Checks cancelled.'));
    assert(
      cancelled && requests.length < 32,
      'Cancellation did not stop the batch',
    );
    requests.length = 0;
    button('Run enabled (32)').click();
    await until(() => host.textContent!.includes('Findings (50000)'));
    assert(
      requests.length === 32 &&
        host.textContent!.includes('Only the first 50000 findings fit.') &&
        host.querySelectorAll('[aria-label="Combined findings"] li').length ===
          50,
      'Full list skipped checkers or lost its findings bound',
    );
    passed(
      '32 mixed packages on 10,000 cues, rejected refresh, cancellation and bounded results',
    );
    await unmount(app);
    app = null;
    const mixed = new PluginList();
    const second = {
      ...imported,
      path: '/fixtures/Règles VSS/speed.js',
      trust: { ...imported.trust, entry: 'speed.js' },
    };
    mixed.importFolder([imported, second]);
    mixed.choose('/fixtures/checker/manifest.json', true);
    mixed.earlier(1);
    mixed.earlier(2);
    mixed.active = 0;
    mixed.current.cps = '22';
    mixed.importFolder([imported, second], imported.trust.root);
    assert(
      mixed.current.trust?.entry === 'speed.js' &&
        mixed.current.cps === '22' &&
        !mixed.items[1]?.trust,
      'Refresh changed checker order or settings',
    );
    await lifecycle(passed);
    saved = []; // Fresh private configuration for the gesture workflow.
    await testGestures(imported, host);
    passed(
      'Direct edge opt-in, restart, duplicate packs, cancellation, stale input and lost reply',
    );
    heading.textContent = `PASS: all ${output.querySelectorAll('li').length} plugin checks`;
  } catch (e) {
    heading.textContent = `FAIL: ${String(e)}`;
    console.error(e);
  } finally {
    if (!folderPreview) {
      if (app) await unmount(app);
      subtitles.dispose();
    }
  }
}
void run();
