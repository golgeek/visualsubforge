import { tick } from 'svelte';
import { LiveFeedback } from '../../../src/lib/authoring/live-feedback.svelte';
import { PluginList } from '../../../src/lib/authoring/plugin-batch.svelte';
import type { DocumentSession } from '../../../src/lib/document/document-session.svelte';
import type { PluginInput, PluginReview } from '../../../src/lib/client';
import { pluginReview } from '../ipc-contract-samples';

export async function testLive(
  subtitles: DocumentSession,
  edit: () => Promise<void>,
  until: (check: () => boolean) => Promise<void>,
) {
  const starts: PluginInput[] = [];
  const stopped: number[] = [];
  const list = new PluginList();
  list.choose('/fixtures/live.json', false);
  let live!: LiveFeedback;
  let release!: () => void;
  let fail = false;
  const first = new Promise<void>((resolve) => (release = resolve));
  const review: PluginReview = {
    ...pluginReview,
    path: list.current.path,
    mode: 'check',
    phase: 'reviewing',
    general: {
      status: 'ready',
      actions: {},
      suggestions: {},
      columns: [],
      widths: [],
      grid: [],
      cueIndex: 1,
    },
  };
  let context = $state('profile/scene');
  const stop = $effect.root(() => {
    live = new LiveFeedback(
      subtitles,
      () => 1,
      () => context,
      () => false,
      {
        pluginStart: async (_session, _document, _path, input) => {
          starts.push(input);
          if (starts.length === 1) await first;
          return starts.length;
        },
        pluginView: async (id) => ({
          ...review,
          id,
          phase: stopped.includes(id)
            ? 'cancelled'
            : fail
              ? 'failed'
              : 'reviewing',
          error: fail ? 'Timed out' : null,
          general: {
            status: 'result ' + id,
            actions: {},
            suggestions: {},
            columns: [],
            widths: [],
            grid: [],
            cueIndex: 1,
          },
        }),
        pluginCancel: async (id) => {
          stopped.push(id);
        },
      },
    );
  });
  try {
    subtitles.select(null);
    live.enable(list, review);
    await tick();
    for (let i = 1; i <= 200; i++) subtitles.select(i);
    await until(() => starts.length > 0);
    if (
      starts.length !== 1 ||
      starts[0]?.selection.join() !== '200' ||
      starts[0]?.feedback?.fingerprint !== review.fingerprint ||
      starts[0]?.mode !== 'check' ||
      starts[0]?.cursorMs !== null
    )
      throw new Error('Unbounded or untrusted live selection');
    subtitles.select(201);
    await tick();
    release();
    await until(() => live.status === 'result 2');
    if (!stopped.includes(1)) throw new Error('Missed stale admission');
    subtitles.text += ' draft';
    await tick();
    if (live.status !== 'result 2')
      throw new Error('Draft refreshed accepted status');
    subtitles.revert();
    fail = true;
    context = 'changed';
    await tick();
    if (live.status) throw new Error('Retained stale context');
    await until(() => live.error.includes('Timed out'));
    fail = false;
    live.retry();
    await until(() => live.status === 'result 4');
    await edit();
    await until(() => live.status === 'result 5');
    if (!starts[4]?.feedback?.modified)
      throw new Error('Missing modification event');
    list.current.enabled = false;
    await tick();
    if (live.enabled || live.status)
      throw new Error('Disabled plugin still active');
  } finally {
    stop();
  }
}
