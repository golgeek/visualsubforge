import { tick } from 'svelte';
import { snapshot as sceneSnapshot } from '../provisional-scenes';
import { CueFixes } from '../../../src/lib/quality/cue-fixes.svelte';
import {
  CueEditing,
  AUTOCOMMIT_DELAY_MS,
} from '../../../src/lib/cues/cue-editing.svelte';
import { DocumentSession } from '../../../src/lib/document/document-session.svelte';
import {
  DocumentFailure,
  emptyDocument,
  emptyStatus,
  type DocumentSnapshot,
} from '../../../src/lib/client';
const output = document.querySelector('#checks')!;
const heading = document.querySelector('#result')!;
function assert(value: unknown, message: string) {
  if (!value) throw new Error(message);
}
function passed(message: string) {
  const li = document.createElement('li');
  li.textContent = `PASS: ${message}`;
  output.append(li);
}
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
async function pause() {
  await tick();
  await sleep(AUTOCOMMIT_DELAY_MS + 100);
  await tick();
}
async function until(check: () => boolean) {
  for (let n = 0; n < 100 && !check(); n++) await sleep(10);
  assert(check(), 'Request did not settle');
}
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}
async function fixture() {
  let current: DocumentSnapshot = {
    ...emptyDocument,
    loaded: true,
    generation: 1,
    revision: 1,
    cues: [
      { id: 1, startMs: 1000, endMs: 3000, text: 'base' },
      { id: 2, startMs: 4000, endMs: 6000, text: 'other' },
    ],
  };
  const requests: { text: string; session: string | null }[] = [];
  let mode = 'success';
  let reads = 0;
  let readGate: ReturnType<typeof deferred> | null = null;
  let left = 0;
  let gate: ReturnType<typeof deferred> | null = null;
  const session = new DocumentSession({
    documentAction: async (action, version, textSession = null) => {
      if (action.kind === 'status') {
        reads++;
        if (mode === 'offline') throw new Error('Offline');
        await readGate?.promise;
        return structuredClone(current);
      }
      assert(action.kind === 'edit', 'Unexpected mutation');
      if (action.kind !== 'edit') throw new Error('Unexpected mutation');
      requests.push({ text: action.text, session: textSession });
      await gate?.promise;
      if (mode === 'rejected')
        throw new DocumentFailure({
          kind: 'rejected',
          message: 'Invalid edit',
        });
      if (mode === 'offline') throw new Error('Lost reply');
      assert(version?.revision === current.revision, 'Stale mutation');
      current = {
        ...current,
        revision: current.revision + 1,
        canUndo: true,
        dirty: true,
        cues: current.cues.map((c) =>
          c.id === action.cueId
            ? {
                ...c,
                text: action.text,
                startMs: action.startMs,
                endMs: action.endMs,
              }
            : c,
        ),
      };
      return structuredClone(current);
    },
    chooseFile: async () => {
      throw new Error('Unexpected picker');
    },
    timingFixAccept: async () => current,
    resyncAccept: async () => current,
  });
  await session.command({ kind: 'status' });
  session.select(1);
  let editing!: CueEditing;
  const cleanup = $effect.root(() => {
    editing = new CueEditing(
      session,
      { status: emptyStatus, settledPosition: null },
      { range: null },
      { canCommit: () => true, leaveEditor: () => left++ },
    );
  });
  await tick();
  editing.focusText();
  return {
    session,
    editing,
    requests,
    reads: () => reads,
    left: () => left,
    mode: (value: string) => (mode = value),
    holdRead: () => {
      readGate = deferred();
      return readGate;
    },
    hold: () => {
      gate = deferred();
      return gate;
    },
    dispose: () => {
      editing.dispose();
      session.dispose();
      cleanup();
    },
  };
}
async function fixesLifecycle() {
  type Input = {
    canApply: boolean;
    document: DocumentSnapshot;
    cueId: number;
    session: number;
    context: string;
    epoch: number;
  };
  for (const phase of ['start', 'view', 'refusal', 'wait']) {
    const f = await fixture();
    let input = $state.raw<Input | null>({
      document: f.session.snapshot,
      canApply: true,
      cueId: 1,
      session: 1,
      context: 'first',
      epoch: 1,
    });
    let started = 0;
    let reads = 0;
    const cancelled: number[] = [];
    const gate = deferred();
    let owner!: CueFixes;
    const cleanup = $effect.root(() => {
      owner = new CueFixes(
        () => input,
        { acceptCueFixes: async () => true },
        {
          start: async () => {
            started++;
            if (phase === 'start' || phase === 'refusal') await gate.promise;
            if (phase === 'refusal' || phase === 'wait')
              throw {
                kind: 'reviewOpen',
                message: 'Finish the review',
                waitId: 42,
              };
            return 99;
          },
          view: async () => {
            reads++;
            if (phase === 'view') await gate.promise;
            return {
              id: 99,
              key: { generation: 1, revision: 1, epoch: 1, loaded: true },
              cueId: '1',
              phase: 'reviewing',
              sceneSnapshot: sceneSnapshot('noMedia'),
              provisional: false,
              reflowed: false,
              languageCorrections: 0,
              startDeltaMs: 0,
              endDeltaMs: 100,
              fixed: 2,
              remaining: 0,
              error: null,
            };
          },
          wait: async () => {
            reads++;
            await gate.promise;
          },
          cancelWait: async (id) => {
            cancelled.push(id);
          },
          cancel: async (id) => {
            cancelled.push(id);
          },
        },
      );
    });
    await until(() =>
      phase === 'start' || phase === 'refusal' ? started === 1 : reads === 1,
    );
    owner.dispose();
    cleanup();
    gate.resolve();
    await sleep(10);
    assert(
      cancelled.includes(phase === 'wait' || phase === 'refusal' ? 42 : 99) &&
        started === 1 &&
        owner.count === 0,
      `Disposed fixes ${phase} republished or leaked admission`,
    );
    input = null;
    f.dispose();
    passed(
      `Cue fixes disposal during ${phase} cancels late work and suppresses publication`,
    );
  }
  {
    const f = await fixture();
    let input = $state.raw<Input | null>({
      document: f.session.snapshot,
      canApply: true,
      cueId: 1,
      session: 1,
      context: 'first',
      epoch: 1,
    });
    let started = 0;
    const cancelled: number[] = [];
    const gate = deferred();
    let owner!: CueFixes;
    let active = 0;
    let maximum = 0;
    const cleanup = $effect.root(() => {
      owner = new CueFixes(
        () => input,
        { acceptCueFixes: async () => true },
        {
          wait: async () => {},
          cancelWait: async () => {},
          start: async (_session, _document, cueId) => {
            started++;
            active++;
            maximum = Math.max(maximum, active);
            if (cueId === 1) await gate.promise;
            active--;
            return cueId;
          },
          view: async (id) => ({
            id,
            key: { generation: 1, revision: 1, epoch: 1, loaded: true },
            cueId: String(id),
            phase: 'reviewing',
            sceneSnapshot: sceneSnapshot('noMedia'),
            provisional: false,
            reflowed: false,
            languageCorrections: 0,
            startDeltaMs: 0,
            endDeltaMs: 100,
            fixed: id,
            remaining: 0,
            error: null,
          }),
          cancel: async (id) => {
            cancelled.push(id);
          },
        },
      );
    });
    await until(() => started === 1);
    input = { ...input!, cueId: 2, context: 'second' };
    await tick();
    gate.resolve();
    await until(() => owner.count === 2);
    assert(
      maximum === 1 && cancelled.includes(1) && owner.view?.cueId === '2',
      'Fix replacement raced or published old cue',
    );
    input = null;
    await tick();
    assert(
      owner.count === 0 && cancelled.includes(2),
      'Modal/disabled input retained fix',
    );
    owner.dispose();
    cleanup();
    f.dispose();
    passed(
      'Cue fixes serialize admission, retire obsolete selection and clear on modal gating',
    );
  }
  {
    const f = await fixture();
    let input = $state.raw<Input>({
      document: f.session.snapshot,
      canApply: true,
      cueId: 1,
      session: 1,
      context: 'current',
      epoch: 1,
    });
    const gate = deferred();
    let accepted = 0;
    let owner!: CueFixes;
    const cleanup = $effect.root(() => {
      owner = new CueFixes(
        () => input,
        {
          acceptCueFixes: async () => {
            accepted++;
            await gate.promise;
            return true;
          },
        },
        {
          wait: async () => {},
          cancelWait: async () => {},
          start: async () => 1,
          view: async () => ({
            id: 1,
            key: { generation: 1, revision: 1, epoch: 1, loaded: true },
            cueId: '1',
            phase: 'reviewing',
            sceneSnapshot: sceneSnapshot('noMedia'),
            provisional: false,
            reflowed: false,
            languageCorrections: 0,
            startDeltaMs: 0,
            endDeltaMs: 100,
            fixed: 1,
            remaining: 0,
            error: null,
          }),
          cancel: async () => {},
        },
      );
    });
    await until(() => owner.count === 1);
    const original = input;
    for (const changed of [
      { document: { ...original.document, generation: 2 } },
      { document: { ...original.document, revision: 2 } },
      { cueId: 2 },
      { session: 2 },
      { context: 'changed' },
      { epoch: 2 },
      { canApply: false },
    ]) {
      input = { ...original, ...changed };
      // Click before the configuration effect runs.
      const refused = owner.accept();
      input = original;
      assert(!(await refused) && accepted === 0, 'Stale fix was dispatched');
    }
    const accepting = owner.accept();
    assert(
      !(await owner.accept()) && accepted === 1,
      'Fix acceptance dispatched twice',
    );
    owner.dispose();
    cleanup();
    gate.resolve();
    assert(
      !(await accepting),
      'Disposed fix acceptance authorized a continuation',
    );
    f.dispose();
    passed(
      'Cue fixes refuse stale inputs, dispatch acceptance once and retire disposed continuations',
    );
  }
}
async function fixesRecovery() {
  for (const variant of ['clean', 'newer', 'offline', 'disposed']) {
    const initial: DocumentSnapshot = {
      ...emptyDocument,
      loaded: true,
      generation: 1,
      revision: 1,
      cues: [{ id: 1, startMs: 1000, endMs: 3000, text: 'before' }],
    };
    const accepted: DocumentSnapshot = {
      ...initial,
      revision: 2,
      dirty: true,
      canUndo: true,
      cues: [{ ...initial.cues[0]!, text: 'fixed' }],
    };
    const gate = deferred();
    let reads = 0;
    let mutations = 0;
    const session = new DocumentSession({
      documentAction: async (action) => {
        assert(action.kind === 'status', 'Recovery sent a mutation');
        reads++;
        if (reads === 1) return initial;
        await gate.promise;
        if (variant === 'offline') throw new Error('Offline');
        return accepted;
      },
      cueFixesAccept: async () => {
        mutations++;
        throw new Error('Lost reply');
      },
      chooseFile: async () => null,
      timingFixAccept: async () => initial,
      resyncAccept: async () => initial,
    });
    await session.command({ kind: 'status' });
    session.select(1);
    const result = session.acceptCueFixes(1, initial).catch(() => false);
    await until(() => reads === 2);
    if (variant === 'newer') session.text = 'newer typing';
    if (variant === 'disposed') session.dispose();
    gate.resolve();
    await result;
    assert(mutations === 1, 'Unknown fix acceptance was replayed');
    if (variant === 'disposed') {
      assert(
        session.snapshot === initial,
        'Disposed owner adopted a late refresh',
      );
    } else if (variant === 'offline') {
      assert(
        !session.stateConfirmed && session.editError,
        'Failed refresh was not retained',
      );
      await session.command({ kind: 'undo' }).then(
        () => {
          throw new Error('Mutation allowed without confirmed state');
        },
        () => {},
      );
    } else {
      assert(
        session.snapshot === accepted && session.stateConfirmed,
        'Authoritative fix state missing',
      );
      assert(
        session.text === (variant === 'newer' ? 'newer typing' : 'fixed'),
        'Fix refresh replaced the wrong fields',
      );
    }
    session.dispose();
    passed(`Lost fix reply recovery preserves ${variant} ownership`);
  }
}
async function run() {
  {
    const f = await fixture();
    f.session.text = 'first';
    await pause();
    assert(
      f.requests.length === 1 && !f.session.dirty,
      'Pause did not commit once',
    );
    const identity = f.requests[0]!.session;
    f.session.text = 'second';
    await pause();
    assert(
      identity && f.requests[1]!.session === identity,
      'Focus session changed during typing',
    );
    f.session.text = 'blur';
    f.editing.blur();
    await until(() => !f.session.dirty);
    await pause();
    assert(
      f.requests.length === 3 && f.requests[2]!.session === identity,
      'Blur duplicate or lost group',
    );
    f.editing.focusText();
    f.session.text = 'new focus';
    await pause();
    assert(
      f.requests[3]!.session !== identity,
      'New focus reused grouping identity',
    );
    passed('Pause and blur each commit once, retaining one identity per focus');
    f.dispose();
  }
  {
    const f = await fixture();
    f.editing.composition(true);
    f.session.text = 'composition';
    await f.editing.escape();
    assert(f.left() === 0, 'Escape interrupted IME');
    await pause();
    assert(f.requests.length === 0, 'IME committed incomplete text');
    f.editing.blur();
    await tick();
    assert(f.requests.length === 0, 'Blur committed during IME');
    f.editing.composition(false);
    await until(() => !f.session.dirty);
    await pause();
    assert(
      f.requests.length === 1,
      'IME completion after blur did not flush exactly once',
    );
    passed('IME holds pause and blur until composition completes');
    f.dispose();
  }
  {
    const f = await fixture();
    const identity = f.editing.textSession;
    f.session.text = 'quick';
    await tick();
    await f.editing.escape();
    assert(
      f.session.cue?.text === 'quick' &&
        f.requests.length === 1 &&
        f.requests[0]!.session === identity &&
        f.left() === 1,
      'Escape lost the unsent draft or its history group',
    );
    f.editing.focusText();
    const gate = f.hold();
    f.session.text = 'sent';
    await pause();
    f.session.text = 'newer';
    const escaping = f.editing.escape();
    assert(f.left() === 1, 'Escape left before pending commit');
    gate.resolve();
    await escaping;
    await pause();
    assert(
      f.session.cue?.text === 'newer' &&
        f.requests.map((r) => r.text).join(',') === 'quick,sent,newer' &&
        f.requests[1]!.session !== identity &&
        f.requests[1]!.session === f.requests[2]!.session &&
        f.left() === 2,
      'Escape lost newer typing or split the focus history group',
    );
    f.editing.focusText();
    f.session.text = 'paused';
    await pause();
    await f.editing.escape();
    assert(
      f.requests.length === 4 && f.left() === 3 && !f.session.dirty,
      'Escape repeated the completed pause commit',
    );
    passed(
      'Escape settles quick, pending and already accepted edits once in their original history group',
    );
    f.dispose();
  }
  {
    const f = await fixture();
    const gate = f.hold();
    f.session.text = 'submitted';
    const escaping = f.editing.escape();
    f.session.text = 'still typing';
    await tick();
    gate.resolve();
    await escaping;
    assert(
      f.session.cue?.text === 'submitted' &&
        f.session.text === 'still typing' &&
        f.session.dirty &&
        f.left() === 0,
      'A late Escape reply took focus or overwrote newer typing',
    );
    await f.editing.escape();
    assert(
      f.session.cue?.text === 'still typing' &&
        f.requests.length === 2 &&
        f.requests[0]!.session === f.requests[1]!.session &&
        f.left() === 1,
      'Escape lost the newer draft or ended the focus session too early',
    );
    passed(
      'Input during Escape stays in the editor with its original history group',
    );
    f.dispose();
  }
  {
    const f = await fixture();
    const gate = f.hold();
    f.session.text = 'older';
    await pause();
    f.session.text = 'newer';
    await tick();
    const flushing = f.editing.flush();
    gate.resolve();
    await flushing;
    assert(
      f.requests.map((r) => r.text).join(',') === 'older,newer' &&
        f.session.cue?.text === 'newer',
      'Flush lost or duplicated newer typing',
    );
    await pause();
    assert(f.requests.length === 2, 'Queued timer repeated flushed edit');
    passed(
      'An explicit flush drains newer typing after an older successful reply',
    );
    f.dispose();
  }
  {
    const f = await fixture();
    f.mode('rejected');
    f.session.text = 'retained';
    await pause();
    await pause();
    assert(
      f.requests.length === 1 &&
        f.session.editError &&
        f.session.text === 'retained',
      'Rejection retried or erased text',
    );
    f.mode('success');
    f.session.text = 'corrected';
    await pause();
    assert(
      f.requests.length === 2 && !f.session.dirty && !f.session.editError,
      'New input could not correct rejection',
    );
    passed(
      'Confirmed rejection retains fields and stops retries until new input',
    );
    f.dispose();
  }
  {
    const f = await fixture();
    f.mode('offline');
    f.session.text = 'retained';
    await pause();
    assert(
      !f.session.stateConfirmed && f.requests.length === 1,
      'Unknown outcome not retained',
    );
    await f.editing.escape();
    assert(
      f.left() === 0 && f.session.text === 'retained',
      'Escape discarded an unknown outcome',
    );
    await f.session.command({ kind: 'undo' }).then(
      () => {
        throw new Error('Unconfirmed state allowed a mutation');
      },
      () => {},
    );
    f.mode('success');
    const read = f.holdRead();
    const refresh = f.editing.flush().catch(() => false);
    await until(() => f.reads() === 3);
    await f.session.command({ kind: 'status' }).then(
      () => {
        throw new Error('Overlapping refresh was allowed');
      },
      () => {},
    );
    assert(
      f.reads() === 3,
      'Second request reached the backend during refresh',
    );
    read.resolve();
    await refresh;
    await pause();
    assert(
      f.session.stateConfirmed &&
        f.requests.length === 1 &&
        f.reads() === 3 &&
        f.session.editError,
      'Retry must refresh without replay',
    );
    await f.editing.flush();
    assert(
      f.requests.length === 2 && !f.session.dirty,
      'Reviewed retry failed',
    );
    passed('Unknown outcomes require authoritative refresh and reviewed retry');
    f.dispose();
  }
  {
    const f = await fixture();
    f.session.start = 'invalid';
    f.session.text = 'keep me';
    await pause();
    assert(
      f.requests.length === 0 &&
        f.session.editError &&
        f.session.text === 'keep me',
      'Invalid timing erased input',
    );
    await f.editing.escape();
    assert(
      f.session.start === 'invalid' &&
        f.session.text === 'keep me' &&
        f.session.editError &&
        f.left() === 0,
      'Escape erased invalid timing or left the editor',
    );
    await f.editing.discard();
    assert(
      !f.session.dirty && f.left() === 1 && !f.session.editError,
      'Discard did not restore accepted timing',
    );
    passed('Escape keeps invalid input until explicit discard');
    f.dispose();
  }
  for (const mode of ['success', 'rejected']) {
    const f = await fixture();
    const gate = f.hold();
    f.mode(mode);
    f.session.text = 'first cue draft';
    f.editing.blur();
    const escaping = f.editing.escape();
    f.session.select(2);
    f.session.text = 'second cue draft';
    gate.resolve();
    await escaping;
    assert(
      f.session.text === 'second cue draft' && f.left() === 0,
      'Escape discarded input or moved focus after the selection changed',
    );
    passed(`Escape preserves a newly selected cue after a ${mode} reply`);
    f.dispose();
  }
  for (const pending of [false, true]) {
    const f = await fixture();
    const gate = pending ? f.hold() : null;
    f.session.text = 'later';
    await tick();
    if (pending) await pause();
    f.dispose();
    gate?.resolve();
    await pause();
    assert(
      f.requests.length === (pending ? 1 : 0) &&
        f.session.snapshot.revision === 1,
      'Disposed owner dispatched or adopted work',
    );
    passed(`Disposal retires ${pending ? 'pending reply' : 'pause timer'}`);
  }
  await fixesLifecycle();
  await fixesRecovery();
  heading.textContent = `PASS: all ${output.children.length} auto-commit checks`;
}
void run().catch((error) => {
  heading.textContent = `FAIL: ${String(error)}`;
});
