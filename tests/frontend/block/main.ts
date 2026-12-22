import { mount } from 'svelte';
import { startInterface } from '../../../src/lib/i18n/interface.svelte';
import BlockDialog from '../../../src/lib/authoring/BlockDialog.svelte';
import {
  emptyDocument,
  emptyStatus,
  type BlockSummary,
} from '../../../src/lib/client';
import '@fontsource-variable/inter/wght.css';
import '../../../src/lib/ui/tokens.css';
import '../../../src/lib/ui/base.css';
const query = new URLSearchParams(location.search);
startInterface(query.get('language'));
const target = document.querySelector<HTMLElement>('#test')!;
const summary: BlockSummary = {
  rows: [
    {
      comment: true,
      style: 'Title',
      sample: 'Station',
      startMs: 15000,
      endMs: 17000,
      layer: 0,
    },
    {
      comment: false,
      style: 'Title - import 1',
      sample: 'West Gate',
      startMs: 15000,
      endMs: 17000,
      layer: 3,
    },
  ],
  styles: [
    { name: 'Title', target: 'Title - import 1', conflict: true, copied: true },
  ],
  fonts: ['VSF Fixture Font'],
  sourceCanvas: [640, 360],
  destinationCanvas: [1280, 720],
  confirmCoordinates: true,
  attachments: 1,
};
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    convertFileSrc: () =>
      'data:image/svg+xml,' +
      encodeURIComponent(
        '<svg viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg"><rect fill="#25435d" width="640" height="360"/><path fill="#142d44" d="M0 0h640v68L0 210ZM0 360l640-150v150Z"/><path stroke="#e49c49" stroke-width="5" d="M0 326l640-118"/></svg>',
      ),
    invoke: async (command: string, args: unknown) => {
      switch (command) {
        case 'choose_file':
          return '/episodes/Station.ass';
        case 'block_start':
          target.dataset.request = JSON.stringify(args);
          return 44;
        case 'block_view':
          if (query.has('failure')) throw query.get('failure');
          return query.has('pending') ? null : summary;
        case 'block_cancel':
          target.dataset.cancelled = 'yes';
          return null;
        default:
          throw new Error(command);
      }
    },
  },
});
mount(BlockDialog, {
  target,
  props: {
    doc: {
      ...emptyDocument,
      generation: 1,
      loaded: true,
      format: { name: 'ass', styles: [], timeStepMs: 10, scriptInfo: [] },
    },
    status: {
      ...emptyStatus,
      session: 42,
      positionSeconds: 15,
      loaded: true,
      paused: true,
      videoStream: 0,
      nominalFrameRate: 25,
    },
    settled: 15,
    cuts: [16],
    onseek: async (seconds) => {
      target.dataset.seek = String(seconds);
      return true;
    },
    onaccept: async (id, version, keep) => {
      target.dataset.edit = JSON.stringify([id, version.generation, keep]);
      return true;
    },
    onclose: async () => {
      target.dataset.closed = 'yes';
    },
  },
});
