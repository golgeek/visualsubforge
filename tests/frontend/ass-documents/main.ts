import { chooseCommand } from '../command-discovery';
import { mount, unmount, tick } from 'svelte';
import App from '../../../src/App.svelte';
import { DocumentSession } from '../../../src/lib/document/document-session.svelte';
import {
  defaultPreferences,
  emptyStatus,
  type DocumentSnapshot,
  type DocumentAction,
  type MediaAction,
  type TextFormattingContext,
} from '../../../src/lib/client';
import { styledDocument } from '../ipc-contract-samples';

const host = document.querySelector<HTMLElement>('#test')!;
const heading = document.querySelector('#result')!;
const output = document.querySelector('#checks')!;
const original: DocumentSnapshot = {
  ...structuredClone(styledDocument),
  path: '/fixture.ass',
  revision: 0,
  dirty: false,
  requiresSaveAs: false,
  canUndo: false,
};
let doc = structuredClone(original),
  before = structuredClone(original),
  after = structuredClone(original);
const edits: DocumentAction[] = [];
let fontNotices = ['Font missing: <b>VSF Test Font</b>; fallback may be used'];
let occluded = false;
let eventHandler = 0;
let menuConversion: boolean | undefined;
const callbacks = new Map<number, (value: unknown) => void>();
function assert(value: unknown, message: string) {
  if (!value) throw new Error(message);
}
function passed(message: string) {
  const row = document.createElement('li');
  row.textContent = `PASS: ${message}`;
  output.append(row);
}
function button(text: string) {
  const button = [
    ...host.querySelectorAll<HTMLButtonElement>(
      'button:not(dialog:not([open]) button)',
    ),
  ].find((b) => b.textContent?.trim() === text);
  if (!button) throw new Error(`Missing ${text}`);
  return button;
}
function field(label: string) {
  const input = host.querySelector<
    HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
  >(`[aria-label="${label}"]`);
  if (!input) throw new Error(`Missing ${label}`);
  return input;
}
function input(label: string, value: string) {
  const element = field(label);
  element.value = value;
  element.dispatchEvent(
    new Event(element instanceof HTMLSelectElement ? 'change' : 'input', {
      bubbles: true,
    }),
  );
}
async function until(check: () => boolean) {
  await tick();
  const end = performance.now() + 6000;
  while (!check()) {
    assert(performance.now() < end, 'Timed out: ' + host.textContent);
    await new Promise((r) => setTimeout(r, 20));
  }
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
    transformCallback: (callback: (value: unknown) => void) => {
      const id = callbacks.size + 1;
      callbacks.set(id, callback);
      return id;
    },
    unregisterCallback: () => {},
    invoke: async (
      command: string,
      args: {
        action?: DocumentAction | MediaAction;
        handler?: number;
        event?: string;
        context?: TextFormattingContext;
        text?: string;
        start?: number;
        end?: number;
        state?: { enabled: string[] };
      },
    ) => {
      switch (command) {
        case 'recent_list':
        case 'recent_capture':
        case 'recent_forget':
          return [];
        case 'plugin:event|listen':
          if (args.event !== 'workspace-action') return 2;
          eventHandler = args.handler!;
          return 1;
        case 'plugin:event|unlisten':
          return;
        case 'update_menu':
          menuConversion = args.state!.enabled.includes('convertSubtitles');
          return;
        case 'preferences_get':
          return structuredClone(defaultPreferences);
        case 'recovery_status':
          return { entries: [], error: null };
        case 'media_action':
          if (args.action?.kind === 'occlude') occluded = args.action.occluded;
          return {
            ...structuredClone(emptyStatus),
            available: true,
            surfaceAboveWebview: true,
            subtitleFontDiagnostics: [...fontNotices],
          };
        case 'quality_read':
          throw new Error('Quality disabled in this fixture');
        case 'choose_file':
          return null;
        case 'text_format': {
          if (doc.format?.name === 'vtt') {
            assert(
              args.context?.generation === doc.generation &&
                args.context.revision === doc.revision,
              'WebVTT formatting lost version context',
            );
            const start = args.start!,
              end = args.end!;
            return {
              text:
                args.text!.slice(0, start) +
                '<b>' +
                args.text!.slice(start, end) +
                '</b>' +
                args.text!.slice(end),
              start: start + 3,
              end: end + 3,
            };
          }
          assert(
            args.context?.generation === doc.generation &&
              args.context.revision === doc.revision &&
              args.context.cueId === doc.cues[0]!.id &&
              args.context.styleName === 'Title',
            'Formatting did not capture document identity and the draft style',
          );
          assert(args.start === 0 && args.end === 6, 'Wrong selection');
          return {
            text: `{\\b0}${args.text!.slice(0, 6)}{\\b1}${args.text!.slice(6)}`,
            start: 5,
            end: 11,
          };
        }
        case 'document_action': {
          const action = args.action! as DocumentAction;
          if (action.kind === 'editStyled') {
            if (action.startMs % 10 || action.endMs % 10)
              throw new Error('ASS/SSA cue times must use 10 ms increments');
            edits.push(action);
            before = structuredClone(doc);
            doc = {
              ...doc,
              revision: doc.revision + 1,
              dirty: true,
              canUndo: true,
              canRedo: false,
              cues: doc.cues.map((c) =>
                c.id === action.cueId
                  ? {
                      ...c,
                      startMs: action.startMs,
                      endMs: action.endMs,
                      text: action.text.replaceAll('\n', '\\N'),
                      style: action.style,
                    }
                  : c,
              ),
            };
            after = structuredClone(doc);
          } else if (action.kind === 'edit' && doc.format?.name === 'vtt') {
            edits.push(action);
            before = structuredClone(doc);
            doc = {
              ...doc,
              revision: doc.revision + 1,
              dirty: true,
              canUndo: true,
              canRedo: false,
              cues: doc.cues.map((c) =>
                c.id === action.cueId
                  ? {
                      ...c,
                      startMs: action.startMs,
                      endMs: action.endMs,
                      text: action.text,
                    }
                  : c,
              ),
            };
            after = structuredClone(doc);
          } else if (action.kind === 'undo')
            doc = { ...before, revision: doc.revision + 1, canRedo: true };
          else if (action.kind === 'redo')
            doc = { ...after, revision: doc.revision + 1 };
          else
            assert(
              action.kind === 'status',
              `Unexpected action ${action.kind}`,
            );
          return structuredClone(doc);
        }
        default:
          throw new Error(`Unexpected IPC ${command}`);
      }
    },
  },
});
async function discardUnsent() {
  const editor = field('Subtitle text');
  button('Discard draft').click();
  await until(
    () =>
      editor.value === doc.cues[0]!.text &&
      (!doc.cues[0]!.style || field('Cue style').value === doc.cues[0]!.style),
  );
}
let app = mount(App, { target: host });
async function run() {
  try {
    await until(() => host.querySelectorAll('.cue-row').length === 2);
    await until(
      () => !!host.querySelector('[aria-label="Subtitle font notices"]'),
    );
    const notices = host.querySelector('[aria-label="Subtitle font notices"]')!;
    assert(
      notices.textContent?.includes(fontNotices[0]!) &&
        !notices.querySelector('b'),
      'Font notices must be visible as escaped text',
    );
    assert(
      !doc.dirty && edits.length === 0,
      'Font notices changed accepted state',
    );
    fontNotices = [];
    await until(
      () => !host.querySelector('[aria-label="Subtitle font notices"]'),
    );
    passed(
      'Session font notices are escaped, read-only and clear with media status',
    );
    assert(field('Cue style').value === 'Title', 'Accepted style missing');
    button('Inspect styles…').click();
    await until(() => !!host.querySelector('dialog[open]'));
    assert(
      host
        .querySelector('[aria-label="Style fields"]')!
        .textContent!.includes('Fontsize36'),
      'Selected style fields missing',
    );
    input('Inspect style', 'Default');
    await tick();
    assert(
      host
        .querySelector('[aria-label="Style fields"]')!
        .textContent!.includes('Fontsize24'),
      'Inspector selection did not change',
    );
    assert(
      edits.length === 0 && field('Cue style').value === 'Title',
      'Inspector assigned a style',
    );
    button('Close styles').click();
    await until(
      () =>
        !host.querySelector('dialog[open]') &&
        !field('Cue style').hasAttribute('disabled'),
    );
    passed(
      'Existing styles and original fields are inspectable without changing the cue',
    );

    const convert = host.querySelector<HTMLButtonElement>('.tools')!;
    assert(
      convert instanceof HTMLButtonElement &&
        host
          .querySelector('.tool-menu button[value="convert"]')
          ?.textContent?.trim() === 'Export subtitles…',
      'Missing Export subtitles… in Tools',
    );
    convert.focus();
    convert.click();
    host
      .querySelector<HTMLButtonElement>('.tool-menu [value=convert]')!
      .click();
    await until(() => !!host.querySelector('#conversion-dialog-title'));
    assert(
      occluded && button('Bold').disabled,
      'Conversion dialog did not occlude native video and protect workspace',
    );
    assert(
      field('Conversion format').value === 'srt' && edits.length === 0,
      'Conversion changed accepted state or selected the source format',
    );
    button('Cancel').click();
    await until(() => !host.querySelector('dialog[open]') && !convert.disabled);
    assert(
      !occluded && document.activeElement === convert,
      'Conversion close did not restore video and focus',
    );
    await until(() => callbacks.has(eventHandler));
    callbacks.get(eventHandler)!({ payload: 'convertSubtitles' });
    await until(() => !!host.querySelector('#conversion-dialog-title'));
    assert(occluded, 'Native menu conversion skipped modal occlusion');
    button('Cancel').click();
    await until(() => !host.querySelector('dialog[open]') && !convert.disabled);
    passed(
      'Conversion toolbar and menu share protected modal lifetime and restore native video and focus',
    );

    host.style.width = '820px';
    host.querySelector('main')!.style.height = '610px';
    await new Promise((resolve) =>
      requestAnimationFrame(() => requestAnimationFrame(resolve)),
    );
    await until(() => {
      const panel = host.querySelector('.editor')!.getBoundingClientRect();
      const bar = host.querySelector('.editorbar')!.getBoundingClientRect();
      const text = field('Subtitle text').getBoundingClientRect();
      const footer = host
        .querySelector('.editorfooter')!
        .getBoundingClientRect();
      return (
        bar.bottom <= text.top &&
        text.height >= 34 &&
        text.bottom <= footer.top &&
        footer.bottom <= panel.bottom
      );
    });
    host.style.width = '';
    host.querySelector('main')!.style.height = '';
    await tick();
    passed(
      'Wrapped authoring controls, the textarea and history buttons stay inside the editor panel',
    );

    input('Cue style', 'Default');
    input('Subtitle text', 'Edited\n世界');
    input('Cue start', '00:00:01,010');
    await tick();
    assert(
      doc.cues[0]!.style === 'Title' && host.textContent!.includes('Editing…'),
      'Style change bypassed the draft',
    );
    field('Cue style').focus();
    field('Cue style').dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    );
    await until(
      () =>
        document.activeElement?.tagName === 'CANVAS' &&
        edits.length === 1 &&
        !host.textContent!.includes('Editing…') &&
        !button('Undo').disabled,
    );
    assert(
      edits[0]!.kind === 'editStyled' &&
        doc.cues[0]!.style === 'Default' &&
        field('Subtitle text').value === 'Edited\\N世界',
      'Combined accepted reply not reconciled',
    );
    passed(
      'Escape from Style commits text, style and timing in one request and accepted ASS escapes replace the draft',
    );
    button('Undo').click();
    await until(() => field('Cue style').value === 'Title');
    assert(
      field('Subtitle text').value === 'Red title' &&
        field('Cue start').value === '00:00:01,000',
      'Undo did not restore full cue',
    );
    await until(() => !button('Redo').disabled);
    button('Redo').click();
    await until(() => field('Cue style').value === 'Default');
    passed('One Undo/Redo restores style together with text and timing');

    input('Cue style', 'Title');
    input('Cue start', '00:00:01,001');
    await tick();
    await until(() => host.textContent!.includes('10 ms increments'));
    assert(
      field('Cue style').value === 'Title' &&
        field('Cue start').value === '00:00:01,001' &&
        edits.length === 1,
      'Failed validation lost the draft',
    );
    host.querySelectorAll<HTMLElement>('.cue-row')[1]!.click();
    await until(() => !field('Cue style').hasAttribute('disabled'));
    assert(
      field('Subtitle text').value === 'Edited\\N世界' &&
        field('Cue style').value === 'Title',
      'Failed draft was discarded during navigation',
    );
    await discardUnsent();
    await tick();
    assert(
      field('Cue style').value === 'Default' &&
        !host.textContent!.includes('Editing…'),
      'Discard did not restore accepted style',
    );
    passed(
      'Rejected precision preserves the style/text draft and blocks navigation; Discard restores acceptance',
    );

    input('Cue style', 'Title');
    await tick();
    button('Inspect styles…').click();
    await until(() => !!host.querySelector('dialog[open]'));
    button('Close styles').click();
    await until(
      () =>
        !host.querySelector('dialog[open]') &&
        !field('Cue style').hasAttribute('disabled'),
    );
    assert(
      field('Cue style').value === 'Title' &&
        host.textContent!.includes('Editing…'),
      'Inspector lost an unapplied style',
    );
    await discardUnsent();
    await tick();
    passed(
      'Opening and closing the inspector preserves an unapplied style draft',
    );

    input('Cue style', 'Title');
    await tick();
    const editor = field('Subtitle text') as HTMLTextAreaElement;
    editor.focus();
    editor.setSelectionRange(0, 6);
    button('Bold').click();
    await until(
      () =>
        editor.value.startsWith('{\\b0}Edited{\\b1}') &&
        doc.cues[0]!.text === editor.value &&
        !button('Bold').disabled,
    );
    assert(
      editor.selectionStart === 5 &&
        editor.selectionEnd === 11 &&
        doc.cues[0]!.style === 'Title' &&
        doc.cues[0]!.text === editor.value &&
        edits.length === 3,
      'Formatting did not commit the style and formatted text or lost selection',
    );
    await discardUnsent();
    await tick();
    passed(
      'Formatting flushes the style first and commits the formatted text separately',
    );

    let release!: (value: DocumentSnapshot) => void;
    const owner = new DocumentSession({
      chooseFile: async () => null,
      documentAction: async (action) =>
        action.kind === 'status'
          ? original
          : new Promise((resolve) => {
              release = resolve;
            }),
      resyncAccept: async () => original,
      timingFixAccept: async () => original,
    });
    await owner.command({ kind: 'status' });
    owner.style = 'Default';
    const pending = owner.apply();
    owner.dispose();
    release({ ...original, revision: 99 });
    assert(
      !(await pending) && owner.snapshot.revision === 0,
      'Disposed owner adopted a late styled edit',
    );
    passed('A late styled-edit reply cannot replace a disposed document owner');
    await unmount(app);
    doc = {
      ...structuredClone(original),
      generation: 42,
      path: '/fixture.vtt',
      format: { name: 'vtt', timeStepMs: 1, styles: [], scriptInfo: [] },
      cues: original.cues.map((cue, i) => ({
        id: cue.id,
        startMs: 1001 + i * 3000,
        endMs: 2999 + i * 3000,
        text: i ? 'Second' : '<v Alice>Bonjour &amp; 世界</v>',
      })),
    };
    const vtt = structuredClone(doc);
    app = mount(App, { target: host });
    await until(
      () =>
        host.querySelectorAll('.cue-row').length === 2 &&
        host.textContent!.includes('WebVTT · 1 ms'),
    );
    assert(
      !host.querySelector('[aria-label="Cue style"]') &&
        !host.textContent!.includes('Inspect styles…') &&
        !host.textContent!.includes('Export subtitles…'),
      'WebVTT exposed ASS controls or conversion',
    );
    assert(
      host.textContent!.includes('Preview may differ from browsers'),
      'WebVTT preview limits missing',
    );
    await until(() => menuConversion === false);
    callbacks.get(eventHandler)!({ payload: 'convertSubtitles' });
    await tick();
    assert(
      !host.querySelector('dialog[open]') && !occluded,
      'A stale native conversion action opened an unsupported WebVTT dialog',
    );
    passed(
      'WebVTT has millisecond timing and explicit preview limits without ASS authoring controls',
    );
    input('Cue start', '00:00:01,002');
    input('Subtitle text', '<v Alice>Bonjour</v>\n{\\b1}literal\\N');
    await tick();
    await until(
      () =>
        doc.revision === 1 &&
        !host.textContent!.includes('Editing…') &&
        !button('Undo').disabled,
    );
    assert(
      edits.at(-1)?.kind === 'edit' &&
        doc.cues[0]!.startMs === 1002 &&
        doc.cues[0]!.text.endsWith('\n{\\b1}literal\\N'),
      'WebVTT edit used styled assignment or rewrote literal text',
    );
    passed(
      'WebVTT commits an ordinary edit with exact milliseconds, LF and literal ASS-looking text',
    );
    button('Undo').click();
    await until(() => field('Subtitle text').value === vtt.cues[0]!.text);
    assert(
      field('Cue start').value === '00:00:01,001',
      'WebVTT Undo lost millisecond precision',
    );
    await until(() => !button('Redo').disabled);
    button('Redo').click();
    await until(
      () =>
        field('Cue start').value === '00:00:01,002' && !button('Bold').disabled,
    );
    passed('WebVTT Undo and Redo reconcile accepted text and exact timing');
    const vttEditor = field('Subtitle text') as HTMLTextAreaElement;
    vttEditor.focus();
    vttEditor.setSelectionRange(9, 16);
    button('Bold').click();
    await until(
      () =>
        vttEditor.value.includes('<b>Bonjour</b>') &&
        doc.cues[0]!.text === vttEditor.value,
    );
    assert(
      doc.cues[0]!.text.includes('<v Alice><b>Bonjour</b></v>'),
      'WebVTT formatting did not commit',
    );
    passed('WebVTT formatting commits through the versioned document boundary');
    input('Subtitle text', `${vttEditor.value} draft`);
    await tick();
    const pluginButton = host.querySelector<HTMLCanvasElement>(
      'canvas[aria-label^="Audio waveform"]',
    )!;
    pluginButton.focus();
    await chooseCommand(host, 'plugins');
    await until(
      () =>
        !!host.querySelector('dialog[open][aria-labelledby="plugin-title"]'),
    );
    assert(
      occluded &&
        doc.cues[0]!.text === vttEditor.value &&
        vttEditor.value.endsWith(' draft'),
      'Blur did not commit before the protected plugin dialog',
    );
    button('Close plugins').click();
    await until(
      () =>
        !host.querySelector('dialog[open]') &&
        document.activeElement === pluginButton,
    );
    assert(
      !occluded && vttEditor.value.includes('<b>Bonjour</b>'),
      'Closing plugins lost accepted text or video/focus restoration',
    );
    input('Subtitle text', `${vttEditor.value} pending`);
    await tick();
    callbacks.get(eventHandler)!({ payload: 'plugins' });
    await until(
      () =>
        !!host.querySelector('dialog[open][aria-labelledby="plugin-title"]'),
    );
    assert(
      !!button('Apply cue draft') && vttEditor.value.endsWith(' pending'),
      'Native plugin entry lost the unsent draft',
    );
    button('Close plugins').click();
    await until(() => !host.querySelector('dialog[open]') && !occluded);
    passed(
      'Plugin toolbar flushes on blur; native entry protects unsent text and both restore video/focus',
    );
    heading.textContent = `PASS: all ${output.querySelectorAll('li').length} ASS/SSA/WebVTT editor checks`;
  } catch (error) {
    heading.textContent = `FAIL: ${String(error)}`;
    console.error(error);
  } finally {
    await unmount(app);
  }
}
void run();
