import { tick } from 'svelte';
import { SvelteSet } from 'svelte/reactivity';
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
      columns: [['Score', '']],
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
            columns: [['Score', '']],
            widths: [],
            grid: starts[id - 1]?.feedback?.columns
              ? starts[id - 1]!.scope.map((cue) => [cue, [[cue, null]]])
              : [],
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
    context = 'changed';
    await tick();
    await new Promise((resolve) => setTimeout(resolve, 220));
    if (Number(starts.length) !== 2 || live.status)
      throw new Error('Started a helper or retained old context during typing');
    fail = true;
    subtitles.revert();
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
    // Keep an old cache hit in the viewport when later rows arrive. The
    // helper only receives misses and must not invent a selection in a gap.
    const columns = live.columns!;
    columns.toggle(0, true);
    subtitles.select(null);
    live.viewport = Array.from({ length: 256 }, (_, i) => String(i + 1)).join(
      ',',
    );
    await until(() => columns.cells.size === 256);
    if (
      live.status ||
      starts
        .slice(5)
        .some((input) => input.selection.length || input.scope.length > 64)
    )
      throw new Error('Unbounded grid or phantom selection');
    live.viewport = '1,257';
    await until(() => columns.cells.has('257'));
    if (
      !columns.cells.has('1') ||
      columns.cells.size !== 256 ||
      starts.at(-1)?.scope.join() !== '257'
    )
      throw new Error('Evicted an in-view cached cell');
    let rejected = false;
    try {
      columns.update(
        {
          ...review.general!,
          columns: [['Changed', '']],
          grid: [['1', [['wrong', null]]]],
        },
        ['1'],
        new SvelteSet(['1']),
      );
    } catch (error) {
      rejected = String(error).includes('columns changed');
    }
    if (!rejected || columns.cells.get('1')?.[0]?.[0] !== '1')
      throw new Error('Reused a value under a changed header');
    subtitles.select(201);
    await tick();
    if (columns.cells.size)
      throw new Error('Reused a grid from another selection');
    list.current.enabled = false;
    await tick();
    if (live.enabled || live.status)
      throw new Error('Disabled plugin still active');
  } finally {
    stop();
  }
}
