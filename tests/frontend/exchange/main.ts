import '../visual-checkpoint';
import { mount, unmount } from 'svelte';
import { startInterface } from '../../../src/lib/i18n/interface.svelte';
import ExchangeDialog from '../../../src/lib/review/ExchangeDialog.svelte';
import SwapDialog from '../../../src/lib/review/SwapDialog.svelte';
import SaveReviewDialog from '../../../src/lib/review/SaveReviewDialog.svelte';
import {
  exportProgress,
  type ReviewRow,
} from '../../../src/lib/review/presentation';
import type { ExchangePrompt } from '../../../src/lib/review/review-session.svelte';

const target = document.querySelector<HTMLElement>('#test')!;
startInterface(new URLSearchParams(location.search).get('language'));
function makePrompt(mode: string): ExchangePrompt {
  if (['sameFormat', 'mismatch', 'webvtt'].includes(mode)) {
    return {
      kind: 'different',
      author: mode === 'sameFormat' ? '' : 'Élodie · ' + '字幕'.repeat(20),
      time: Date.UTC(2026, 1, 12, 12, 30),
      mismatch:
        mode === 'sameFormat'
          ? null
          : {
              working: 'SRT',
              other: mode === 'webvtt' ? 'WebVTT' : 'ASS',
              canConvert: mode !== 'webvtt',
            },
    };
  }
  const count = mode === 'report' ? 42 : 1;
  const rows = Array.from({ length: count }, (_, i): ReviewRow => ({
    key: String(i),
    occurrence: 0,
    index: i,
    sourceIndex: i,
    kind: i === 1 ? 'removed' : i % 2 ? 'added' : 'text_and_timing',
    revised: [],
    nextCue: null,
    hasThreads: false,
    open: false,
    block: null,
    shiftMs: null,
  }));
  return {
    kind: mode === 'report' ? 'report' : 'package',
    author: mode === 'complete' ? 'Élodie' : '',
    dirty: true,
    progress: exportProgress(rows, new Set(mode === 'single' ? [] : ['0/0'])),
  };
}

let app: ReturnType<typeof mount> | undefined;
target.addEventListener('prompt', async (event) => {
  if (app) await unmount(app);
  delete target.dataset.answer;
  const mode = (event as CustomEvent<string>).detail;
  const onchoose = (answer: unknown) => {
    target.dataset.answer = JSON.stringify(answer);
  };
  if (mode === 'save')
    app = mount(SaveReviewDialog, { target, props: { onchoose } });
  else if (mode === 'swap')
    app = mount(SwapDialog, {
      target,
      props: {
        onchoose,
        path: 'C:\\private\\' + 'Épisode–字幕'.repeat(9) + '.srt',
      },
    });
  else
    app = mount(ExchangeDialog, {
      target,
      props: { onchoose, prompt: makePrompt(mode) },
    });
});
target.dataset.ready = 'true';
