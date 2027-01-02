import { english } from '../../../src/lib/i18n/language';
import { emptyQuality, fixtureIssueIndex } from '../empty-quality';
import { visualCheckpoint } from '../visual-checkpoint';
import { chooseCommand } from '../command-discovery';
import { mount, unmount, tick } from 'svelte';
import App from '../../../src/App.svelte';
import {
  emptyDocument,
  emptyStatus,
  defaultPreferences,
  type DocumentSnapshot,
  type DocumentAction,
  type TextView,
  type TextOperation,
  type TextTarget,
  type TextFormat,
  type QualityView,
  type IssuePlanView,
  type LanguageWordChange,
} from '../../../src/lib/client';
import {
  styledDocument,
  textView as sample,
  qualityView as qualitySample,
} from '../ipc-contract-samples';
import { lifecycle } from './lifecycle';
const host = document.querySelector<HTMLElement>('#test')!;
const heading = document.querySelector('#result')!;
const output = document.querySelector('#checks')!;
const original: DocumentSnapshot = {
  ...emptyDocument,
  loaded: true,
  generation: sample.key.generation,
  revision: sample.key.revision,
  path: '/fixture.srt',
  cues: sample.rows.map((r, i) => ({
    id: r.cueId,
    startMs: i * 3000 + 1001,
    endMs: i * 3000 + 2999,
    text: r.before,
  })),
};
let doc = structuredClone(original),
  before = structuredClone(original);
let view: TextView = structuredClone(sample);
import { blank } from '../../../src/lib/authoring/stl-draft';
const lineColor = new URLSearchParams(location.search).get('lineColor');
if (lineColor) {
  if (lineColor === 'stl')
    doc.stlSource = {
      name: 'test.stl',
      settings: blank().settings,
      openAttributes: 0,
    };
  else if (lineColor === 'ass') doc = structuredClone(styledDocument);
  else if (lineColor === 'vtt')
    doc.format = { name: 'vtt', timeStepMs: 1, styles: [], scriptInfo: [] };
  doc.cues[0]!.text =
    new URLSearchParams(location.search).get('cue') ??
    (lineColor === 'ass' ? '😀\\NWorld' : '😀\nWorld');
  before = structuredClone(doc);
}
const tools = new URLSearchParams(location.search).get('tools');
const find = new URLSearchParams(location.search).get('find');
if (find === 'paging') {
  doc.cues = Array.from({ length: 102 }, (_, index) => ({
    id: index + 1,
    startMs: 2000 * index,
    endMs: 2000 * index + 1800,
    text: index === 0 ? 'été '.repeat(101).trim() : 'été',
  }));
}
const failurePhase = new URLSearchParams(location.search).get('acceptFailure');
let starts = 0,
  accepts = 0,
  edits = 0;
let failApply = false,
  failAccept = false;
let heldStart: Promise<number> | null = null;
const cancelled: number[] = [];
let languageEnabled = false,
  ignoredWord = false,
  rememberedWord = false,
  wordFailure = false;
let wordEpoch = 1;
let planId = 0;
function spellingFindings(): QualityView['findings'] {
  if (!languageEnabled) return [];
  const at = doc.cues[0]!.text.indexOf('helo');
  return at < 0 || ignoredWord || rememberedWord
    ? []
    : [
        {
          rule: 'spelling',
          cueId: String(doc.cues[0]!.id),
          cueIndex: 0,
          relatedCueId: null,
          severity: 'advisory',
          measured: null,
          expectation: {
            kind: 'language',
            value: { kind: 'spelling' },
          },
          expected: 'Review spelling',
          explanation: 'Fixture spelling finding',
          language: {
            start: at,
            end: at + 4,
            word: 'helo',
            replacement: null,
            manualReason: null,
          },
        },
      ];
}
function assert(value: unknown, message: string) {
  if (!value) throw new Error(message);
}
function passed(message: string) {
  const row = document.createElement('li');
  row.textContent = `PASS: ${message}`;
  output.append(row);
}
function button(text: string) {
  const b = [
    ...host.querySelectorAll<HTMLButtonElement>(
      'button:not(dialog:not([open]) button)',
    ),
  ].find((b) => b.textContent?.trim() === text);
  if (!b) throw new Error(`Missing ${text}`);
  return b;
}
async function until(check: () => boolean) {
  await tick();
  const end = performance.now() + 6000;
  while (!check()) {
    assert(performance.now() < end, 'Timed out: ' + host.textContent);
    await new Promise((r) => setTimeout(r, 20));
  }
  await tick();
  await visualCheckpoint();
}
async function actionable(label: string) {
  await until(() =>
    [
      ...host.querySelectorAll<HTMLButtonElement>(
        'button:not(dialog:not([open]) button)',
      ),
    ].some((b) => b.textContent?.trim() === label && !b.disabled),
  );
}
function input(label: string, value: string) {
  const e = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(
    `[aria-label="${label}"]`,
  )!;
  e.value = value;
  e.dispatchEvent(new Event('input', { bubbles: true }));
}
async function open() {
  await until(
    () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
  );
  await chooseCommand(host, 'textTools');
  await until(() => !!host.querySelector('dialog[open]'));
}
async function mode(value: string) {
  const select = host.querySelector<HTMLSelectElement>('dialog select')!;
  select.value = value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
  await tick();
}
Object.defineProperty(window, 'isTauri', { configurable: true, value: true });
Object.defineProperty(window, '__TAURI_EVENT_PLUGIN_INTERNALS__', {
  configurable: true,
  value: { unregisterListener: () => {} },
});
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    transformCallback: () => 1,
    unregisterCallback: () => {},
    invoke: async (
      command: string,
      args: {
        action?: DocumentAction;
        id?: number;
        offset?: number;
        cueIndex?: number;
        limit?: number;
        operation?: TextOperation;
        target?: TextTarget;
        style?: TextFormat;
        text?: string;
        start?: number;
        end?: number;
        epoch?: number;
        change?: LanguageWordChange;
      },
    ) => {
      switch (command) {
        case 'recent_list':
        case 'recent_capture':
        case 'recent_forget':
          return [];
        case 'plugin:event|listen':
          return 1;
        case 'plugin:event|unlisten':
        case 'update_menu':
          return;
        case 'preferences_get': {
          const preferences = structuredClone(defaultPreferences);
          const language = new URLSearchParams(location.search).get('language');
          if (language) preferences.appearance.uiLanguage = language;
          if (find === 'hidden' || find === 'small') {
            preferences.layout.custom = {
              version: 1,
              rows: [{ panels: ['editor'], weight: 100, split: 50 }],
            };
            if (find === 'small')
              preferences.layout.custom.rows.unshift({
                panels: ['cues', 'waveform'],
                weight: 0,
                split: 35,
              });
          }
          return preferences;
        }
        case 'recovery_status':
          return { entries: [], error: null };
        case 'media_action':
          return structuredClone(emptyStatus);
        case 'issue_begin':
          return ++planId;
        case 'issue_cancel':
          return;
        case 'issue_prepare':
          // Ambiguous spellings need a user decision. The planner and the
          // background check should agree after ignore, remember or undo.
          return {
            id: args.id!,
            findings: spellingFindings().map((native, i) => ({
              id: String(i),
              native,
              plugin: null,
            })),
            proposals: [],
            manual: [],
            failures: [],
          } satisfies IssuePlanView;
        case 'quality_read':
          if (find) return emptyQuality(args);
          if (!languageEnabled)
            throw new Error('Quality disabled in this fixture');
          {
            const findings = spellingFindings();
            return {
              ...structuredClone(qualitySample),
              issueIndex: fixtureIssueIndex(args, findings),
              selectedIssues: null,
              key: {
                loaded: true,
                generation: doc.generation,
                revision: doc.revision,
                epoch: wordEpoch,
              },
              id: wordEpoch + doc.revision + 100,
              phase: 'ready',
              profile: {
                ...defaultPreferences.quality,
                languageTools: {
                  dictionary: 'en-US',
                  spelling: true,
                  typography: false,
                  capitalization: false,
                  dialogueMarkers: false,
                },
              },
              findings,
              findingsCount: findings.length,
              affectedCues: findings.length,
              filteredCount: findings.length,
              filteredCues: findings.length,
              languageCoverage: {
                enabled: true,
                checkedWords: 2,
                skippedWords: 0,
                skippedCues: 0,
                personalized: ignoredWord || rememberedWord,
              },
            };
          }
        case 'quality_cancel':
          return;
        case 'language_words_change':
          if (host.dataset.wordFailure) {
            const kind = host.dataset.wordFailure;
            host.dataset.wordPending = 'yes';
            await new Promise<void>((resolve) =>
              host.addEventListener('release-word', () => resolve(), {
                once: true,
              }),
            );
            delete host.dataset.wordPending;
            return Promise.reject({ kind, detail: 'Dictionary • 東京' });
          }
          if (wordFailure)
            return Promise.reject({
              kind: 'storage',
              detail: 'Injected personal-word save failure',
            });
          assert(args.epoch === wordEpoch, 'Word update used a stale epoch');
          if (args.change?.kind === 'ignore') ignoredWord = true;
          if (args.change?.kind === 'remember') rememberedWord = true;
          if (args.change?.kind === 'clearIgnored') ignoredWord = false;
          wordEpoch++;
          return;
        case 'text_start': {
          starts++;
          const isFind = args.operation?.kind === 'find';
          view = {
            ...structuredClone(sample),
            id: starts,
            operation: args.operation!,
            changed: isFind ? 0 : sample.changed,
            key: {
              ...sample.key,
              generation: doc.generation,
              revision: doc.revision,
            },
            rows: sample.rows.map((r) => ({
              ...r,
              after: isFind ? null : r.after,
            })),
          };
          if (args.operation?.kind === 'find' && find) {
            const { query, caseSensitive } = args.operation;
            if (query === 'unavailable') throw new Error('Worker unavailable');
            const rows = doc.cues.flatMap((cue, cueIndex) => {
              const matches = [
                ...cue.text.matchAll(caseSensitive ? /été/g : /été/gi),
              ]
                .filter(() => query === 'été')
                .map(({ index }) => ({
                  start: index,
                  end: index + 3,
                  skipped: null,
                }));
              return matches.length
                ? [
                    {
                      cueIndex,
                      cueId: cue.id,
                      before: cue.text,
                      after: null,
                      skipped: null,
                      matches,
                      matchCount: matches.length,
                    },
                  ]
                : [];
            });
            view = {
              ...view,
              rows,
              total: rows.length,
              matches: rows.reduce((n, r) => n + r.matchCount, 0),
            };
            if (query === 'slow') {
              host.setAttribute('data-admission', String(view.id));
              const id = view.id;
              await new Promise((resolve) =>
                host.addEventListener('release-search', resolve, {
                  once: true,
                }),
              );
              return id;
            }
          }
          if (args.operation?.kind === 'languageSuggestions') {
            view = {
              ...view,
              changed: 0,
              total: 0,
              matches: 0,
              rows: [],
              suggestions: ['hello'],
            };
          } else if (args.operation?.kind === 'languageCorrection') {
            const op = args.operation;
            const cue = doc.cues[op.cueIndex]!;
            const after =
              cue.text.slice(0, op.start) +
              op.replacement +
              cue.text.slice(op.end);
            view = {
              ...view,
              changed: 1,
              total: 1,
              matches: 1,
              suggestions: [],
              rows: [
                {
                  cueId: cue.id,
                  cueIndex: op.cueIndex,
                  before: cue.text,
                  after,
                  skipped: null,
                  matches: [{ start: op.start, end: op.end, skipped: null }],
                  matchCount: 1,
                },
              ],
            };
          }
          if (host.hasAttribute('data-text-failure'))
            view = {
              ...view,
              phase: 'failed',
              error: 'Worker unavailable',
              rows: [],
            };
          if (tools === 'skips') {
            const row = view.rows[0]!;
            row.after = null;
            row.skipped = { kind: 'payload', value: 'webVtt' };
            row.matches[0]!.skipped = { kind: 'protectedRange' };
            row.matches[1]!.skipped = {
              kind: 'markup',
              value: 'complexOverrides',
            };
            view.changed = 1;
          }
          return heldStart ?? starts;
        }
        case 'text_view': {
          const limit = args.limit!;
          const offset =
            args.offset! < view.total
              ? args.offset!
              : Math.floor(Math.max(0, view.total - 1) / limit) * limit;
          const rows = view.rows
            .slice(offset, offset + limit)
            .map((r) => ({ ...r, matches: r.matches.slice(0, 100) }));
          if (view.phase !== 'failed' && host.hasAttribute('data-preparing'))
            return structuredClone({ ...view, phase: 'preparing', rows: [] });
          return structuredClone({ ...view, offset, rows });
        }
        case 'text_matches':
          if (host.hasAttribute('data-reject-page'))
            throw new Error('Missing page');
          return view.rows
            .find((row) => row.cueIndex === args.cueIndex)!
            .matches.slice(args.offset!, args.offset! + args.limit!);
        case 'choose_file':
          return '/other.srt';
        case 'text_cancel':
          if (host.hasAttribute('data-reject-cancel'))
            throw new Error('Cancel interrupted');
          cancelled.push(args.id!);
          host.setAttribute('data-cancelled', cancelled.join(','));
          return;
        case 'text_accept': {
          if (failurePhase) {
            host.setAttribute(
              'data-mutations',
              String(Number(host.getAttribute('data-mutations')) + 1),
            );
            await new Promise<void>((resolve) =>
              host.addEventListener('release-accept', () => resolve(), {
                once: true,
              }),
            );
            if (failurePhase === 'before')
              throw new Error('Interrupted text acceptance');
          }
          if (failAccept) throw new Error('Injected stale text preview');
          accepts++;
          before = structuredClone(doc);
          doc = {
            ...doc,
            revision: doc.revision + 1,
            dirty: true,
            canUndo: true,
            cues: doc.cues.map((c) => ({
              ...c,
              text: view.rows.find((r) => r.cueId === c.id)?.after ?? c.text,
            })),
          };
          if (failurePhase) throw new Error('Interrupted text acceptance');
          return structuredClone(doc);
        }
        case 'text_format':
          if (lineColor && typeof args.style === 'object') {
            host.dataset.format = JSON.stringify({
              style: args.style,
              start: args.start,
              end: args.end,
            });
            // Two fixture responses for the editor workflow. Rust tests cover the transform.
            const br = lineColor === 'ass' ? '\\N' : '\n';
            assert(args.text === `😀${br}World`, 'Expected accepted text');
            const open = '{\\1c&H00FFFF&}';
            return {
              text:
                args.start! <= '😀'.length
                  ? `${open}😀{\\1c}${br}World`
                  : `😀${br}${open}World{\\1c}`,
              start: args.start! + open.length,
              end: args.end! + open.length,
            };
          }
          return {
            text: `${args.text!.slice(0, args.start)}<b>${args.text!.slice(args.start, args.end)}</b>${args.text!.slice(args.end)}`,
            start: args.start! + 3,
            end: args.end! + 3,
          };
        case 'document_action': {
          const a = args.action!;
          if (a.kind === 'status' && host.hasAttribute('data-mutations')) {
            host.setAttribute('data-refreshed', String(doc.revision));
            if (host.hasAttribute('data-offline'))
              throw new Error('Status offline');
          }
          if (a.kind === 'open') {
            doc = {
              ...original,
              generation: doc.generation + 1,
              path: a.path,
              cues: [{ ...original.cues[0]!, text: 'Other file' }],
            };
          } else if (a.kind === 'edit' || a.kind === 'editStyled') {
            if (find === 'pending' && (!lineColor || edits === 0)) {
              host.setAttribute('data-edit-pending', 'true');
              await new Promise((resolve) =>
                host.addEventListener('release-edit', resolve, { once: true }),
              );
            }
            if (
              failApply ||
              host.hasAttribute('data-reject-draft') ||
              a.text === 'Reject this draft'
            )
              throw { kind: 'rejected', message: 'Injected draft failure' };
            edits++;
            doc = {
              ...doc,
              revision: doc.revision + 1,
              dirty: true,
              canUndo: true,
              cues: doc.cues.map((c) =>
                c.id === a.cueId
                  ? {
                      ...c,
                      text:
                        lineColor === 'ass'
                          ? a.text.replaceAll('\n', '\\N')
                          : a.text,
                    }
                  : c,
              ),
            };
          } else if (a.kind === 'undo')
            doc = { ...before, revision: doc.revision + 1, canRedo: true };
          else assert(a.kind === 'status', `Unexpected action ${a.kind}`);
          return structuredClone(doc);
        }
        default:
          throw new Error(`Unexpected IPC ${command}`);
      }
    },
  },
});
if (tools === 'spelling') {
  languageEnabled = true;
  doc.cues[0]!.text = '😀 <i>helo helo</i>';
}
const app = mount(App, { target: host });
async function run() {
  try {
    await until(() => host.querySelectorAll('.cue-row').length === 2);
    input('Subtitle text', 'Keep this draft');
    await tick();
    await open();
    input('Find text', 'été');
    await tick();
    assert(
      button('Find matches').disabled && starts === 0,
      'Search discarded draft',
    );
    button('Cancel text tools').click();
    await until(() => !host.querySelector('dialog[open]'));
    assert(
      host.querySelector<HTMLTextAreaElement>('[aria-label="Subtitle text"]')!
        .value === 'Keep this draft' && edits === 0,
      'Cancel lost draft',
    );
    passed('Search opening and cancellation preserve an unapplied draft');
    await open();
    failApply = true;
    button('Apply cue draft').click();
    await until(() => host.textContent!.includes('Injected draft failure'));
    assert(starts === 0 && edits === 0, 'Failed Apply started search');
    button('Discard cue draft').click();
    failApply = false;
    await tick();
    button('Find matches').click();
    await until(() =>
      host
        .textContent!.replace(/\s+/g, ' ')
        .includes('3 matches · 0 changed cues'),
    );
    assert(
      button('Accept text repairs').disabled && accepts === 0,
      'Find enabled mutation',
    );
    button('Go to match 2 in cue 1').click();
    await until(
      () =>
        !host.querySelector('dialog[open]') &&
        document.activeElement?.getAttribute('aria-label') === 'Subtitle text',
    );
    const editor = host.querySelector<HTMLTextAreaElement>(
      '[aria-label="Subtitle text"]',
    )!;
    assert(
      editor.value.slice(editor.selectionStart, editor.selectionEnd) === 'été',
      'Source selection not preserved',
    );
    passed(
      'Failed draft Apply blocks searching; explicit discard permits protected Unicode match navigation',
    );
    await open();
    await mode('replace');
    input('Replace with', 'summer');
    await tick();
    button('Preview text changes').click();
    await until(() => !button('Accept Replace All').disabled);
    assert(doc.revision === original.revision, 'Preview edited document');
    input('Replace with', 'winter');
    await tick();
    assert(
      button('Accept Replace All').disabled,
      'Changed input accepted old proposal',
    );
    input('Replace with', 'summer');
    await tick();
    // Poll may retire the old input capture; explicitly create a current preview.
    button('Preview text changes').click();
    await until(() => !button('Accept Replace All').disabled);
    failAccept = true;
    button('Accept Replace All').click();
    await until(
      () =>
        !!host.querySelector(
          'dialog [role=alert][title*="Injected stale text preview"]',
        ),
    );
    assert(
      accepts === 0 && doc.revision === original.revision,
      'Failed acceptance changed state',
    );
    failAccept = false;
    button('Preview text changes').click();
    await until(() => !button('Accept Replace All').disabled);
    button('Accept Replace All').click();
    await until(() => !host.querySelector('dialog[open]'));
    assert(
      accepts === 1 &&
        doc.cues[0]!.text === sample.rows[0]!.after &&
        doc.cues[1]!.text === sample.rows[1]!.after,
      'Batch not reconciled',
    );
    await until(
      () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    button('Undo').click();
    await until(() => doc.revision === original.revision + 2);
    assert(
      JSON.stringify(doc.cues) === JSON.stringify(original.cues),
      'Undo did not restore complete batch',
    );
    passed(
      'Preview is read-only; changed inputs and failed acceptance preserve state; batch replies use the document owner',
    );
    await until(() => !button('Bold').disabled);
    editor.focus();
    editor.setSelectionRange(9, 12);
    editor.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'b',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await until(
      () =>
        editor.value.includes('<b>ÉTÉ</b>') &&
        doc.cues[0]!.text === editor.value &&
        !button('Undo').disabled,
    );
    assert(
      doc.cues[0]!.text === editor.value && edits === 1,
      'Formatting failed to commit once',
    );
    passed(
      'Formatting shortcut commits one edit and restores the selected text',
    );
    button('Undo').click();
    await until(() => editor.value === original.cues[0]!.text);
    await open();
    let release!: (id: number) => void;
    heldStart = new Promise((r) => {
      release = r;
    });
    button('Preview text changes').click();
    await until(() => starts >= 4);
    button('Close text tools').click();
    await until(() => !host.querySelector('dialog[open]'));
    await until(
      () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    assert(
      document.activeElement ===
        host.querySelector<HTMLCanvasElement>(
          'canvas[aria-label^="Audio waveform"]',
        )!,
      'Text launcher focus restored',
    );
    const lateId = starts;
    release(lateId);
    await until(() => cancelled.includes(lateId));
    passed(
      'Closing during admission cancels the eventual job and cannot reopen the dialog',
    );
    heldStart = null;
    await until(
      () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'f',
        ctrlKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await until(
      () => document.activeElement?.getAttribute('aria-label') === 'Find text',
    );
    assert(
      !host.querySelector('dialog[open]'),
      'Find must keep the editor available',
    );
    host.querySelector<HTMLButtonElement>('[aria-label="Close Find"]')!.click();
    await until(
      () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'h',
        metaKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await tick();
    assert(!host.querySelector('dialog[open]'), 'Cmd+H was intercepted');
    window.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'f',
        metaKey: true,
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    );
    await until(() => !!host.querySelector('dialog[open]'));
    assert(
      host.querySelector<HTMLSelectElement>('dialog[open] select')!.value ===
        'replace',
      'Replace shortcut opened wrong mode',
    );
    button('Close text tools').click();
    await until(
      () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    passed('Find and replace keyboard entry preserves the Mac Cmd+H shortcut');
    languageEnabled = true;
    const spellingFinding = english.t('findings:advice_spelling');
    input('Subtitle text', '😀 <i>helo helo</i>');
    await tick();
    await until(
      () =>
        doc.cues[0]!.text === '😀 <i>helo helo</i>' &&
        host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    await chooseCommand(host, 'problems');
    await until(() => host.textContent!.includes(spellingFinding));
    const startingAccepts = accepts;
    button('Suggestions').click();
    await until(() => !!host.querySelector('dialog[open]'));
    button('Get spelling suggestions').click();
    await until(() => host.textContent!.includes('Preview “hello”'));
    assert(
      button('Accept text repairs').disabled && accepts === startingAccepts,
      'Suggestions performed an edit',
    );
    button('Preview “hello”').click();
    await until(() => !button('Accept text repairs').disabled);
    assert(
      host
        .querySelector('[aria-label="Text proposal"]')!
        .textContent!.includes('😀 <i>hello helo</i>') &&
        doc.cues[0]!.text === '😀 <i>helo helo</i>',
      'Correction preview did not preserve exact tags/occurrence',
    );
    button('Accept text repairs').click();
    await until(
      () =>
        !host.querySelector('dialog[open]') &&
        host.querySelector('main')?.getAttribute('aria-busy') === 'false',
    );
    assert(
      doc.cues[0]!.text === '😀 <i>hello helo</i>' &&
        accepts === startingAccepts + 1,
      'Reviewed correction was not reconciled',
    );
    button('Undo').click();
    await until(
      () =>
        doc.cues[0]!.text === '😀 <i>helo helo</i>' &&
        host.textContent!.includes(spellingFinding),
    );
    passed(
      'Problems suggestions are read-only; exact correction preview preserves markup and acceptance uses the undoable document owner',
    );
    await actionable('Ignore word this session');
    button('Ignore word this session').click();
    await until(
      () => ignoredWord && !host.textContent!.includes(spellingFinding),
    );
    assert(
      ignoredWord && !rememberedWord,
      'Session ignore persisted a personal word',
    );
    host.querySelector<HTMLElement>('.problems details > summary')!.click();
    await actionable('Clear session ignored words');
    button('Clear session ignored words').click();
    await until(() => host.textContent!.includes(spellingFinding));
    wordFailure = true;
    await actionable('Add personal word');
    button('Add personal word').click();
    await until(
      () =>
        host.textContent!.includes(english.t('findings:wordsStorage')) &&
        !!host.querySelector(
          '.problems [role=alert][title*="Injected personal-word save failure"]',
        ),
    );
    assert(
      !rememberedWord && host.textContent!.includes(spellingFinding),
      'Failed personal save removed the finding',
    );
    wordFailure = false;
    await actionable('Add personal word');
    button('Add personal word').click();
    await until(() => !host.textContent!.includes(spellingFinding));
    assert(rememberedWord && !ignoredWord, 'Personal word was not adopted');
    passed(
      'Session ignores, clearing ignores and personal-word failures preserve their distinct lifetimes',
    );
    await open();
    assert(
      host.querySelector<HTMLSelectElement>('dialog[open] select')!.value ===
        'find',
      'General text tools reopened a stale language operation',
    );
    button('Close text tools').click();
    await until(() => !host.querySelector('dialog[open]'));
    await lifecycle(sample, original, passed);
    const count = output.querySelectorAll('li').length;
    heading.textContent = `PASS: all ${count} text editing checks`;
  } catch (e) {
    heading.textContent = `FAIL: ${String(e)}`;
    console.error(e);
  } finally {
    await unmount(app);
  }
}
if (tools) {
  heading.setAttribute('hidden', '');
  output.setAttribute('hidden', '');
  await until(
    () => host.querySelector('main')?.getAttribute('aria-busy') === 'false',
  );
  if (tools === 'draft') {
    const editor = host.querySelector('textarea')!;
    editor.value = 'Keep this draft';
    editor.dispatchEvent(new Event('input', { bubbles: true }));
    await tick();
  }
  if (tools === 'spelling') await chooseCommand(host, 'problems');
  else await open();
} else if (failurePhase) {
  await open();
  await mode('replace');
  input('Find text', 'été');
  input('Replace with', 'summer');
  await tick();
  button('Preview text changes').click();
} else if (!find && !lineColor) void run();
