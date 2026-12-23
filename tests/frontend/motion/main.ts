import { mount } from 'svelte';
import { startInterface } from '../../../src/lib/i18n/interface.svelte';
import MotionDialog from '../../../src/lib/authoring/MotionDialog.svelte';
import {
  emptyDocument,
  emptyStatus,
  type Cue,
  type MotionView,
} from '../../../src/lib/client';
import '@fontsource-variable/inter/wght.css';
import '../../../src/lib/ui/tokens.css';
import '../../../src/lib/ui/base.css';
const query = new URLSearchParams(location.search);
startInterface(query.get('language'));
const target = document.querySelector<HTMLElement>('#test')!;
const cue: Cue = { id: 5, startMs: 10000, endMs: 12000, text: 'West Gate' };
const mask = { ...cue, id: 4, text: 'Shadow' };
const view: MotionView = {
  motion: {
    start: [150, 100],
    end: [440, 100],
    bounds: [100, 1800],
    clip: null,
    rotation: null,
    pitch: null,
    yaw: null,
    scaleX: null,
    scaleY: null,
  },
  label: cue.text,
  anchor: 5,
  canvas: [640, 360],
  layer: '2',
  assumed: false,
};
if (query.has('implicit')) {
  view.motion.start = view.motion.end = view.motion.bounds = null;
  view.anchor = 8;
}
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    convertFileSrc: () =>
      'data:image/svg+xml,' +
      encodeURIComponent(
        '<svg viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg"><rect fill="#25435d" width="640" height="360"/><path fill="#142d44" d="M0 0h640v68L0 210ZM0 360l640-150v150Z"/><path stroke="#e49c49" stroke-width="5" d="M0 326l640-118"/></svg>',
      ),
    invoke: async (command: string) => {
      if (command !== 'motion_view') throw new Error(command);
      if (query.has('conflict')) return [null, null];
      return [
        view,
        {
          ...view,
          label: 'Shadow',
          layer: '1',
          motion: { ...view.motion, start: [152, 102], end: [442, 102] },
        },
      ];
    },
  },
});
mount(MotionDialog, {
  target,
  props: {
    doc: {
      ...emptyDocument,
      generation: 1,
      loaded: true,
      cues: query.has('implicit') ? [cue] : [mask, cue],
      format: { name: 'ass', styles: [], timeStepMs: 10, scriptInfo: [] },
    },
    cue,
    status: {
      ...emptyStatus,
      session: 42,
      positionSeconds: 10.95,
      loaded: true,
      paused: true,
      videoStream: 0,
      nominalFrameRate: 25,
    },
    settled: 10.95,
    cuts: [11],
    onseek: async (seconds) => {
      target.dataset.seek = String(seconds);
      return true;
    },
    onapply: async (_, id, motion, links) => {
      target.dataset.edit = JSON.stringify({ id, motion, links });
      return true;
    },
    onclose: async () => {
      target.dataset.closed = 'yes';
    },
  },
});
