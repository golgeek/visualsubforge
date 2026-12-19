import { mount, tick, unmount } from 'svelte';
import { PluginSession } from '../../../src/lib/authoring/plugin-session.svelte';
import { DirectGesture } from '../../../src/lib/authoring/direct-gesture.svelte';
import PluginDialog from '../../../src/lib/authoring/PluginDialog.svelte';
import { PluginList } from '../../../src/lib/authoring/plugin-batch.svelte';
import { DocumentSession } from '../../../src/lib/document/document-session.svelte';
import { Workspace } from '../../../src/lib/workspace/workspace.svelte';
import {
  emptyStatus,
  type PluginChoice,
  type PluginReview,
  type PluginInput,
  type DocumentSnapshot,
} from '../../../src/lib/client';
import { pluginReview, styledDocument } from '../ipc-contract-samples';

export async function gesturePacks(imported: PluginChoice) {
  const start = 'OnRangeStartDblClick';
  const end = 'OnRangeStopDblClick';
  const split = 'OnSplitSubtitle';
  const entry = 'general/general_plugin.js';
  const pack = (
    root: string,
    fingerprint = imported.trust.fingerprint,
  ): PluginChoice => ({
    ...structuredClone(imported),
    name: 'General actions',
    parameters: [],
    description: '',
    path: root + '/' + entry,
    trust: { root, entry, fingerprint },
  });
  const a = pack('/first');
  const b = pack('/second');
  const report: PluginReview = {
    ...structuredClone(pluginReview),
    fingerprint: a.trust.fingerprint,
    name: a.name,
    phase: 'reviewing',
    mode: 'fix',
    general: {
      actions: {
        [split]: 'Split cue',
        [start]: 'Adjust start',
        [end]: 'Adjust end',
      },
      suggestions: {},
      status: '',
      columns: [],
      grid: [],
      widths: [],
      cueIndex: 1,
    },
  };
  const list = new PluginList();
  await list.reload();
  list.importFolder([a, b]);
  for (const item of list.items) list.register(item, report);
  return { list, a, b, report, pack, start, end, split };
}

export async function testGestures(imported: PluginChoice, target: Element) {
  function assert(value: unknown, message: string) {
    if (!value) throw new Error(message);
  }
  const { list, a, b, report, pack, start, end, split } =
    await gesturePacks(imported);
  let accepts = 0;
  let starts = 0;
  let input: PluginInput | undefined;
  let state: DocumentSnapshot = structuredClone(styledDocument);
  let lostReply = false;
  const doc = new DocumentSession({
    chooseFile: async () => null,
    resyncAccept: async () => state,
    timingFixAccept: async () => state,
    documentAction: async () => structuredClone(state),
    pluginAccept: async (id, current) => {
      assert(
        id === starts && current === input && current.gesture === 'direct',
        'Direct acceptance lost the exact input',
      );
      accepts++;
      state = {
        ...state,
        revision: state.revision + 1,
        dirty: true,
        canUndo: true,
      };
      if (lostReply) throw new Error('lost reply');
      return structuredClone(state);
    },
  });
  await doc.command({ kind: 'status' });
  const props = {
    list,
    subtitles: doc,
    media: { status: emptyStatus, pausedCursorMs: 1234 },
    context: () => 'profile',
    onclose() {},
    oncue() {},
    onaccepted() {},
  };
  const app = mount(PluginDialog, { target, props });
  await tick();
  target.querySelector<HTMLDetailsElement>('.handlers')!.open = true;
  const controls =
    target.querySelectorAll<HTMLSelectElement>('.handlers select');
  for (const [i, control] of [...controls].entries()) {
    control.value = i === 0 ? '1' : '0';
    control.dispatchEvent(new Event('change', { bubbles: true }));
    await tick();
  }
  const boxes = target.querySelectorAll<HTMLInputElement>('.direct input');
  assert(
    boxes.length === 2 && !boxes[0]!.checked && !boxes[1]!.checked,
    'Direct must default off and exclude split',
  );
  boxes[0]!.click();
  await tick();
  assert(
    list.handler(start)?.gesture === 'direct' &&
      list.handler(end)?.gesture === 'preview' &&
      list.handler(split)?.plugin.path === b.path,
    'An edge assignment leaked to another gesture or same-name package',
  );
  if (new URLSearchParams(location.search).has('gesturePreview'))
    await new Promise<void>((resolve) =>
      window.addEventListener('vsf-visual-next', () => resolve(), {
        once: true,
      }),
    );
  await unmount(app);
  const other = list.actions.find(
    (action) => action.id === end && action.plugin.path === b.path,
  )!;
  for (const action of [other, list.handler(end)!]) {
    const dialog = mount(PluginDialog, {
      target,
      props: { ...props, preview: { action, current: () => false } },
    });
    await tick();
    assert(
      target.textContent?.includes('Cancel and restore VSF') ===
        (action !== other),
      'Reset was offered for another plugin with the same callback',
    );
    await unmount(dialog);
  }
  list.rechecking(list.current);
  list.register(list.current, report);
  await list.saved();
  const restored = new PluginList();
  await restored.reload();
  assert(
    !restored.actions.length &&
      restored.handler(start)?.plugin.path === a.path &&
      restored.handler(start)?.gesture === 'direct' &&
      restored.handler(split)?.plugin.path === b.path,
    'Unchanged run or restart lost assignments or registered unrelated actions',
  );
  const workspace = new Workspace();
  workspace.ready = true;
  const context = {
    session: 7,
    quality: 'profile',
    playhead: 1234 as number | null,
    paused: true,
    transport: 0,
    pointCurrent: true,
    cursor: 1.234,
  };
  let beforeRead = () => {};
  let cancelled = 0;
  const direct = new DirectGesture(
    workspace,
    doc,
    restored,
    () => ({ ...context }),
    {
      pluginStart: async (_session, _snapshot, path, request) => {
        assert(
          path === a.path &&
            request.expectedFingerprint === a.trust.fingerprint,
          'Wrong source used',
        );
        input = request;
        return ++starts;
      },
      pluginView: async (id) => {
        beforeRead();
        return { ...report, id };
      },
      pluginCancel: async () => {
        cancelled++;
      },
    },
  );
  const apply = () => direct.apply(restored.handler(start)!);
  // Playback can focus a cue outside a group. Undo can leave just one
  // member of that group, distinct from the cue shown in the editor.
  state.cues.push({ ...state.cues[1]!, id: 3 });
  await doc.command({ kind: 'status' });
  doc.select(3);
  doc.select(2, 'toggle');
  doc.select(1, 'focus');
  state.cues.pop();
  state.revision++;
  await doc.command({ kind: 'undo' });
  assert(
    doc.selected === 1 && doc.selectedIds.size === 1 && doc.selectedIds.has(2),
    'Expected a surviving group member outside the editor',
  );
  await apply();
  assert(
    starts === 0 && accepts === 0 && workspace.notice.includes('select'),
    'Direct gesture targeted the surviving group member',
  );
  const preview = new PluginSession(
    doc,
    () => ({ ...context, cursorMs: 1234 }),
    undefined,
    restored,
  );
  for (const id of [end, split]) {
    await preview.preview(restored.handler(id)!);
    assert(preview.error.includes('Select'), 'Mismatched gesture preview');
  }
  doc.select(1);
  context.paused = false;
  await apply();
  assert(starts === 0, 'Moving playhead should block direct edits');
  context.paused = true;
  context.playhead = null;
  const waiting = apply();
  context.transport++;
  context.playhead = 420;
  await waiting;
  assert(starts === 0, 'Superseded seek launched a gesture');
  context.playhead = null;
  const first = apply();
  context.playhead = 1234;
  await Promise.all([first, apply()]);
  assert(
    input?.cursorMs === 1234,
    'Delayed first click lost its settled cursor',
  );
  await apply();
  assert(
    starts === 2 && accepts === 2 && doc.snapshot.canUndo,
    'Rapid or repeated direct edits lost single admission: ' + workspace.error,
  );
  for (const change of [
    () => direct.cancel(),
    () => {
      context.playhead = (context.playhead ?? 0) + 1;
    },
    () => {
      context.cursor++;
    },
    () => {
      context.quality += 'x';
    },
    () => {
      doc.text += '!';
    },
    () => doc.select(null),
    () => {
      throw new Error('Invalid proposal');
    },
    () => {
      throw new Error('Timed out');
    },
  ]) {
    beforeRead = change;
    await apply();
    doc.select(state.cues[0]!.id);
    doc.revert();
  }
  assert(
    cancelled === 8 && accepts === 2,
    'A stale, cancelled or failed gesture committed',
  );
  beforeRead = () => {};
  lostReply = true;
  await apply();
  assert(
    doc.snapshot.revision === state.revision &&
      accepts === 3 &&
      workspace.error.includes('lost reply'),
    'Lost acceptance reply was replayed or not reconciled',
  );
  restored.useHandler(start);
  await restored.saved();
  await list.reload();
  assert(
    !list.handler(start) && list.handler(end)?.gesture === 'preview',
    'Explicit VSF return was not saved independently',
  );
  list.importFolder([pack('/first', 'b'.repeat(64))], '/first');
  assert(!list.handler(end), 'Changed source retained a grant');
  list.importFolder([pack('/moved')], '/second');
  assert(!list.handler(split), 'Relocated folder retained a grant');
  list.register(list.current, report);
  list.useHandler(
    start,
    list.actions.find((action) => action.id === start),
    true,
  );
  assert(list.handler(start), 'Could not reassign after review');
  list.register(list.current, {
    ...report,
    general: { ...report.general!, actions: {} },
  });
  assert(!list.handler(start), 'Removed callback retained a grant');
  doc.dispose();
  workspace.dispose();
}
