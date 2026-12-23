import { mount } from 'svelte';
import { startInterface } from '../../../src/lib/i18n/interface.svelte';
import LyricsDialog from '../../../src/lib/authoring/LyricsDialog.svelte';
import {
  emptyDocument,
  emptyStatus,
  type Cue,
  type LyricSegment,
} from '../../../src/lib/client';
import '@fontsource-variable/inter/wght.css';
import '../../../src/lib/ui/tokens.css';
import '../../../src/lib/ui/base.css';
const query = new URLSearchParams(location.search);
startInterface(query.get('language'));
const target = document.querySelector<HTMLElement>('#test')!;
const cue: Cue = {
  id: 1,
  startMs: 13000,
  endMs: 15000,
  text: '東京',
  assignment: { locked: query.has('locked'), role: 'lyric', group: 1 },
};
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  configurable: true,
  value: {
    invoke: async (
      command: string,
      { draft }: { draft: LyricSegment[] | null },
    ) => {
      if (command === 'waveform_view') {
        target.dataset.reads = String(Number(target.dataset.reads ?? '0') + 1);
        return {
          generation: query.has('replaced') ? 13 : 12,
          startSeconds: 13,
          secondsPerPeak: 0.01,
          peaks: Array.from({ length: 200 }, (_, i) => {
            const amplitude = Math.abs(
              Math.sin(i * 0.037) * Math.cos(i * 0.47),
            );
            return [-amplitude, amplitude];
          }),
        };
      }
      if (command !== 'lyric_review' || query.has('complex'))
        throw new Error(command);
      if (draft) target.dataset.parts = JSON.stringify(draft);
      return {
        text: draft ? 'updated' : cue.text,
        segments: draft ?? [{ text: cue.text, cs: 200, sweep: false }],
      };
    },
  },
});
mount(LyricsDialog, {
  target,
  props: {
    doc: {
      ...emptyDocument,
      generation: 1,
      loaded: true,
      cues: [cue],
      format: { name: 'ass', styles: [], timeStepMs: 10, scriptInfo: [] },
    },
    cue,
    status: {
      ...emptyStatus,
      session: 42,
      positionSeconds: 13.9,
      loaded: true,
      paused: true,
      videoStream: 0,
    },
    settled: 13.9,
    waveformGeneration: 12,
    oncommand: async (action) => {
      target.dataset.command = JSON.stringify(action);
      return true;
    },
    onapply: async (_, __, text) => {
      target.dataset.edit = text;
      return true;
    },
    onclose: async () => {
      target.dataset.closed = 'yes';
    },
  },
});
