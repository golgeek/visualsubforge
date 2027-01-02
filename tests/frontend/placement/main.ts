import { blank } from '../../../src/lib/authoring/stl-draft';
import { mount } from 'svelte';
import { startInterface } from '../../../src/lib/i18n/interface.svelte';
import PlacementDialog from '../../../src/lib/authoring/PlacementDialog.svelte';
import { emptyDocument, type PlacementView } from '../../../src/lib/client';
import '@fontsource-variable/inter/wght.css';
import '../../../src/lib/ui/tokens.css';
import '../../../src/lib/ui/base.css';
const query = new URLSearchParams(location.search);
startInterface(query.get('language'));
const target = document.querySelector<HTMLElement>('#test')!;
const ass = query.has('ass');
const cues = ['West Gate', 'Where are you?', 'On the train.'].map(
  (text, index) => ({
    id: index + 1,
    text,
    startMs: index * 1000,
    endMs: 5000,
  }),
);
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    convertFileSrc: (key: string, protocol: string) => {
      if (protocol !== 'vsfframe' || key !== '42-2950')
        throw new Error('Invalid image key');
      return (
        'data:image/svg+xml,' +
        encodeURIComponent(
          '<svg viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg"><rect fill="#25435d" width="640" height="360"/><path fill="#142d44" d="M0 0h640v68L0 210ZM0 360l640-150v150Z"/><path stroke="#e49c49" stroke-width="5" d="M0 326l640-118"/></svg>',
        )
      );
    },
    invoke: async (command: string, { cueId }: { cueId: number }) => {
      if (command !== 'cue_placement') throw new Error(command);
      if (query.has('conflict') && cueId === 1) throw new Error('move');
      return {
        placement: {
          anchor: null,
          point: null,
          extended: false,
          layer: ass ? 2 : null,
          margins: ass ? [0, 0, 0] : [null, null, null],
        },
        label: cues[cueId - 1]!.text,
        canvas: ass ? [640, 360] : [384, 288],
        assumed: false,
        inherited: 2,
        rectangle: null,
      } satisfies PlacementView;
    },
  },
});
mount(PlacementDialog, {
  target,
  props: {
    doc: {
      ...emptyDocument,
      generation: 1,
      loaded: true,
      stlSource: query.has('master')
        ? {
            name: 'original.stl',
            settings: blank().settings,
            openAttributes: 0,
          }
        : null,
      cues: query.has('tags')
        ? [
            {
              ...cues[0]!,
              text: '{\\pos(79,93)}{\\1c&H00FFFF&}Été à Paris\n{\\1c}Bonjour !',
            },
            ...cues.slice(1),
          ]
        : cues,
      format: ass
        ? { name: 'ass', timeStepMs: 10, styles: [], scriptInfo: [] }
        : null,
    },
    selected: 1,
    status: {
      session: 42,
      positionSeconds: 2.95,
      loaded: true,
      paused: true,
      seeking: false,
      videoStream: 0,
    },
    onapply: async (_, cueId, placement) => {
      target.dataset.edit = JSON.stringify({ cueId, placement });
      return true;
    },
    onclose: async () => {
      target.dataset.closed = 'yes';
    },
  },
});
