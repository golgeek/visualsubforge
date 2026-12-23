import { mount, unmount } from 'svelte';
import { startInterface } from '../../../src/lib/i18n/interface.svelte';
import SelectionDialog from '../../../src/lib/authoring/SelectionDialog.svelte';
import { DocumentSession } from '../../../src/lib/document/document-session.svelte';
import { styledDocument } from '../ipc-contract-samples';
import type { DocumentSnapshot, SelectionView } from '../../../src/lib/client';
import '@fontsource-variable/inter/wght.css';
import '../../../src/lib/ui/tokens.css';
import '../../../src/lib/ui/base.css';

const query = new URLSearchParams(location.search);
startInterface(query.get('language'));
const target = document.querySelector<HTMLElement>('#test')!;
const editor = document.createElement('textarea');
target.append(editor);
const doc: DocumentSnapshot = structuredClone(styledDocument);
const prefix = '{\\i1}';
const visible = 'West Gate';
editor.value = doc.cues[0]!.text = prefix + visible;
editor.setSelectionRange(prefix.length, prefix.length + 4);
let edits = 0;
const subtitles = new DocumentSession({
  chooseFile: async () => null,
  resyncAccept: async () => doc,
  timingFixAccept: async () => doc,
  documentAction: async (action, _, session) => {
    if (action.kind === 'editStyled') {
      if (session !== null) throw new Error('Expected separate history entry');
      target.dataset.edits = String(++edits);
      doc.cues[0]!.text = editor.value = action.text;
      doc.revision++;
    } else if (action.kind !== 'status') throw new Error('Unexpected action');
    return structuredClone(doc);
  },
});
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    invoke: async (
      command: string,
      args: {
        start: number;
        end: number;
        visible: boolean;
        change: [string, string | null] | null;
      },
    ) => {
      if (command === 'font_families') return ['Inter', 'Noto Sans'];
      if (command !== 'text_selection') throw new Error(command);
      const start = args.start - (args.visible ? 0 : prefix.length);
      const end = args.end - (args.visible ? 0 : prefix.length);
      const selection = visible.slice(start, end);
      if (args.change && query.has('stale')) subtitles.text = 'Another draft';
      const face = args.change?.[1] ?? 'Inter';
      const open = '{\\fn' + face + '}';
      const a = prefix.length + start + open.length;
      return {
        visible,
        start,
        end,
        sourceStart: prefix.length + start,
        sourceEnd: prefix.length + end,
        font: 'Inter',
        size: '34',
        fill: '#FFEECC',
        opacity: '255',
        result: args.change
          ? {
              text:
                prefix +
                visible.slice(0, start) +
                open +
                selection +
                '{\\fnInter}' +
                visible.slice(end),
              start: a,
              end: a + selection.length,
            }
          : null,
      } satisfies SelectionView;
    },
  },
});
async function open() {
  await subtitles.command({ kind: 'status' });
  const app = mount(SelectionDialog, {
    target,
    props: {
      subtitles,
      editor,
      onclose: async () => {
        await unmount(app);
      },
    },
  });
}
void open();
