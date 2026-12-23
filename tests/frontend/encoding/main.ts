import { mount } from 'svelte';
import { startInterface } from '../../../src/lib/i18n/interface.svelte';
import EncodingDialog from '../../../src/lib/authoring/EncodingDialog.svelte';
import { emptyDocument } from '../../../src/lib/client';
import '@fontsource-variable/inter/wght.css';
import '../../../src/lib/ui/tokens.css';
import '../../../src/lib/ui/base.css';
const query = new URLSearchParams(location.search);
startInterface(query.get('language'));
const target = document.querySelector<HTMLElement>('#test')!;
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    invoke: async (name: string) => {
      if (name === 'encoding_samples')
        return [
          {
            codec: 'windows-1252',
            lines: ['Pøíští vlak', 'Praha hlavní nádraží'],
          },
          {
            codec: 'windows-1250',
            lines: ['Příští vlak', 'Praha hlavní nádraží'],
          },
        ];
      if (name === 'choose_file')
        return query.has('cancel') ? null : '/demo/backup.srt';
      throw new Error(name);
    },
  },
});
mount(EncodingDialog, {
  target,
  props: {
    doc: {
      ...emptyDocument,
      generation: 1,
      loaded: true,
      path: '/demo/episode.srt',
      dirty: true,
      decoding: { codec: 'windows-1252', evidence: 'ambiguous' },
    },
    onchange: async (_, action) => {
      target.dataset.edit = JSON.stringify(action);
      return true;
    },
    onclose: async () => {
      target.dataset.closed = 'yes';
    },
  },
});
