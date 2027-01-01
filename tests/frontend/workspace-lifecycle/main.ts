import { beginProjectRestore } from '../../../src/lib/project/project-view';
import { runCueAction } from '../../../src/lib/cues/cue-actions';
import { layoutCases } from './layout';
import { nativeLayoutCases } from './native-layout';
import { stateOwnerCases } from './state-owners.svelte';
import { overlayCases } from './overlays';
import { tooltipCases } from './tooltips';
import { workspaceCases } from './workspace';
import { decisionCases } from './decisions';
import { timelineCases } from './timeline.svelte';
import { modalCases } from './modals';
import { defaultTiming } from '../../../src/lib/timing/magnetic-timing';
import { DocumentSession } from '../../../src/lib/document/document-session.svelte';
import { openMediaPath } from '../../../src/lib/media/media-actions';
import { Workspace } from '../../../src/lib/workspace/workspace.svelte';
import { WorkspaceScenes } from '../../../src/lib/timeline/workspace-scenes.svelte';
import { WorkspacePreferences } from '../../../src/lib/settings/workspace-preferences.svelte';
import { MediaSession } from '../../../src/lib/media/media-session.svelte';
import { ProjectWorkflow } from '../../../src/lib/project/project-workflow.svelte';
import {
  TranslationSession,
  referenceKey,
} from '../../../src/lib/translation/translation-session.svelte';
import {
  DocumentFailure,
  emptyDocument,
  emptyStatus,
  type DocumentAction,
  type DocumentSnapshot,
  type MediaStatus,
  type OpenedProject,
  type ProjectOptions,
  type TranslationReply,
} from '../../../src/lib/client';

const heading = document.getElementById('result')!;
const checks = document.getElementById('checks')!;
function assert(condition: unknown, message: string): void {
  if (!condition) throw new Error(message);
}
function passed(message: string) {
  const row = document.createElement('li');
  row.textContent = `PASS: ${message}`;
  checks.append(row);
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
async function rejects(promise: Promise<unknown>, message: string) {
  let rejected = false;
  try {
    await promise;
  } catch {
    rejected = true;
  }
  assert(rejected, message);
}
async function until(condition: () => boolean) {
  const deadline = performance.now() + 2000;
  while (!condition()) {
    assert(
      performance.now() < deadline,
      'Timed out waiting for controlled request',
    );
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
}
const cue = (id: number, text = `cue ${id}`) => ({
  id,
  startMs: id * 1000,
  endMs: id * 1000 + 900,
  text,
});
function snapshot(cues = [cue(1), cue(2), cue(3)]): DocumentSnapshot {
  return {
    ...emptyDocument,
    loaded: true,
    generation: 1,
    revision: 2,
    path: '/one.srt',
    cues,
  };
}
function status(session = 1): MediaStatus {
  return {
    ...emptyStatus,
    available: true,
    loaded: true,
    session,
    durationSeconds: 30,
    positionSeconds: 0,
  };
}

async function documentCases() {
  let next = snapshot();
  const requests: {
    action: DocumentAction;
    generation: number;
    revision: number;
  }[] = [];
  let failure = false;
  let pending: ReturnType<typeof deferred<DocumentSnapshot>> | null = null;
  let picker: ReturnType<typeof deferred<string | null>> | null = null;
  let choosing = false;
  const model = new DocumentSession({
    timingFixAccept: async () => {
      throw new Error('Gap acceptance is not used in this fixture');
    },
    resyncAccept: async () => {
      throw new Error('Resync is not used in this fixture');
    },
    documentAction: async (action, version) => {
      requests.push({ action, ...version });
      if (failure)
        throw new DocumentFailure({
          kind: 'rejected',
          message: 'Rejected edit',
        });
      return pending ? pending.promise : next;
    },
    chooseFile: async () => {
      choosing = true;
      return picker ? picker.promise : null;
    },
  });
  await model.command({ kind: 'status' });
  model.select(2);
  let selectedRange: [number, number] | null = null;
  const historyOwners = {
    subtitles: model,
    workspace: {
      notice: '',
      task: async (operation: () => Promise<void>) => operation(),
    },
    gestures: { cancelHeld: () => {} },
    timeline: {
      boundCueId: 2,
      selectRange: (range: [number, number]) => {
        selectedRange = range;
      },
    },
    suspendFollowing: () => {},
    revealSelection: async () => {},
    focusText: async () => {},
  } as unknown as Parameters<typeof runCueAction>[1];
  for (const [action, start] of [
    ['undo', 2000],
    ['redo', 1803],
  ] as const) {
    next = {
      ...next,
      revision: next.revision + 1,
      cues: next.cues.map((cue) =>
        cue.id === 2 ? { ...cue, startMs: start } : cue,
      ),
    };
    await runCueAction(action, historyOwners, new Event('click'));
    assert(
      JSON.stringify(selectedRange) === JSON.stringify([start / 1000, 2.9]),
      `${action} reconciles the timeline range from the accepted selected cue`,
    );
  }
  passed('Undo and Redo rebuild the selected range from accepted snapshots');
  model.text = 'unapplied';
  assert(
    model.snapshot === next &&
      model.snapshot.cues[1]?.text === 'cue 2' &&
      model.dirty,
    'A draft mutated accepted state',
  );
  passed('accepted projection and draft have separate ownership');
  failure = true;
  await rejects(model.apply(), 'Rejected edit appeared accepted');
  assert(
    model.snapshot === next &&
      model.selected === 2 &&
      model.text === 'unapplied',
    'Rejected edit lost the draft',
  );
  failure = false;
  passed('failed edit preserves accepted state, selection and draft');

  pending = deferred<DocumentSnapshot>();
  const apply = model.apply();
  const count = requests.length;
  await rejects(
    model.command({ kind: 'undo' }),
    'Concurrent mutation was allowed',
  );
  assert(requests.length === count, 'Concurrent mutation reached IPC');
  next = { ...snapshot([cue(1), cue(2, 'accepted'), cue(3)]), revision: 3 };
  pending.resolve(next);
  await apply;
  pending = null;
  assert(
    model.snapshot === next && !model.dirty && model.cue?.text === 'accepted',
    'ACK was not reconciled',
  );
  passed('only one document command is in flight and its ACK resets the draft');

  await model.command(
    { kind: 'undo' },
    { version: { generation: 1, revision: 1 } },
  );
  assert(
    requests.at(-1)?.revision === 1,
    'Captured gesture version was replaced by current revision',
  );
  passed('gesture commits retain their captured Rust version');
  next = snapshot([cue(1), cue(3)]);
  await model.command({ kind: 'delete', cueId: 2 });
  assert(
    model.selected === 3 && model.cue?.id === 3,
    'Deleted selection did not reconcile',
  );
  next = { ...snapshot([cue(8)]), generation: 2 };
  await model.command(
    { kind: 'open', path: '/two.srt', discard: true },
    { preferred: 3 },
  );
  assert(
    Number(model.selected) === 8 && model.cue?.id === 8,
    'New generation retained the old selection',
  );
  passed(
    'selection reconciles deleted cues and resets across document generations',
  );

  pending = deferred<DocumentSnapshot>();
  const late = model.command({ kind: 'status' });
  model.dispose();
  pending.resolve(snapshot());
  assert(
    !(await late) && model.snapshot === next,
    'Disposed owner accepted a late response',
  );
  assert(
    !(await model.command({ kind: 'undo' })),
    'Disposed owner issued another command',
  );
  passed('document disposal rejects late projection updates and new commands');

  const saveModel = new DocumentSession({
    timingFixAccept: async () => {
      throw new Error('Gap acceptance is not used in this fixture');
    },
    resyncAccept: async () => {
      throw new Error('Resync is not used in this fixture');
    },
    documentAction: async (action) => {
      requests.push({ action, generation: 0, revision: 0 });
      return snapshot();
    },
    chooseFile: async () => {
      choosing = true;
      return picker!.promise;
    },
  });
  await saveModel.command({ kind: 'status' });
  picker = deferred<string | null>();
  choosing = false;
  const save = saveModel.save(true);
  await until(() => choosing);
  const beforeSave = requests.length;
  saveModel.dispose();
  picker.resolve('/copy.srt');
  assert(
    !(await save) && requests.length === beforeSave,
    'Late chooser dispatched a save',
  );
  passed('disposing during Save As prevents the subsequent write');
}

async function mediaCases() {
  const errors: unknown[] = [];
  let poll = deferred<MediaStatus>();
  let delayed: ReturnType<typeof deferred<MediaStatus>> | null = null;
  const sent: string[] = [];
  const model = new MediaSession(
    (error) => errors.push(error),
    async (action) => {
      sent.push(action.kind);
      return action.kind === 'status'
        ? poll.promise
        : delayed
          ? delayed.promise
          : status(2);
    },
  );
  const paused = {
    ...status(2),
    audioTracks: [{ id: 1, title: 'Dialogue', audioOrdinal: 0 }],
    subtitleFontDiagnostics: ['font loaded'],
  };
  async function publish(next: MediaStatus) {
    poll = deferred<MediaStatus>();
    const read = model.poll();
    poll.resolve(next);
    await read;
  }
  await publish(paused);
  const original = model.status;
  await publish(structuredClone(paused));
  assert(
    model.status === original,
    'Equivalent paused polls keep the same status',
  );
  await publish({
    ...paused,
    audioTracks: [{ ...paused.audioTracks[0]!, title: 'Commentary' }],
  });
  assert(
    model.status.audioTracks[0]?.title === 'Commentary',
    'Changed track metadata must publish',
  );
  await publish({ ...model.status, subtitleFontDiagnostics: ['missing font'] });
  assert(
    model.status.subtitleFontDiagnostics[0] === 'missing font',
    'Changed font diagnostics must publish',
  );
  passed(
    'status polling preserves identity across equal track and diagnostic arrays',
  );
  poll = deferred<MediaStatus>();
  const stale = model.poll();
  await model.command({ kind: 'open', path: '/new.mkv', hardware: false });
  poll.resolve(status(1));
  await stale;
  assert(model.status.session === 2, 'Old poll replaced the opened media');
  passed('a status response preceding replacement cannot restore old media');
  poll = deferred<MediaStatus>();
  const staleError = model.poll();
  await model.command({ kind: 'seek', seconds: 2 });
  poll.reject(new Error('old poll failure'));
  await staleError;
  assert(errors.length === 0, 'Old poll error surfaced after a command');
  passed('obsolete media poll errors are suppressed');

  delayed = deferred<MediaStatus>();
  const old = delayed;
  const first = model.command({ kind: 'seek', seconds: 1 });
  await until(() => sent.filter((kind) => kind === 'seek').length === 2);
  delayed = null;
  await model.command({ kind: 'seek', seconds: 2 });
  old.resolve({ ...status(2), positionSeconds: 1 });
  assert(
    !(await first) && model.status.positionSeconds === 0 && !model.pending,
    'Old command response won',
  );
  passed(
    'reordered media command replies cannot overwrite the newest projection',
  );

  model.loop.activate(2);
  delayed = deferred<MediaStatus>();
  const loop = delayed;
  model.loop.update(2, [1, 2]);
  const before = sent.length;
  const opening = model.command({
    kind: 'open',
    path: '/later.mkv',
    hardware: false,
  });
  model.dispose();
  loop.resolve(status(2));
  assert(
    !(await opening) && sent.length === before,
    'Dispose while draining loop sent an open',
  );
  passed(
    'media disposal drains an in-flight loop without dispatching pending replacement',
  );

  let polls = 0;
  const polling = new MediaSession(
    () => {},
    async () => {
      ++polls;
      return status();
    },
  );
  polling.startPolling();
  polling.startPolling();
  await until(() => polls > 0);
  polling.dispose();
  const stopped = polls;
  await new Promise<void>((resolve) => setTimeout(resolve, 130));
  assert(polls === stopped, 'Disposed polling timer remained active');
  await rejects(
    polling.waitUntilLoaded(1),
    'Disposed media authorized readiness',
  );
  passed('polling has one lifetime and disposal cancels readiness');

  let loading = { ...status(1), loaded: false };
  const readiness = new MediaSession(
    () => {},
    async () => loading,
  );
  await readiness.poll();
  const replaced = readiness.waitUntilLoaded(1);
  loading = status(2);
  await readiness.command({
    kind: 'open',
    path: '/replacement.mkv',
    hardware: false,
  });
  await rejects(replaced, 'Replacement authorized a seek in the old session');
  loading = { ...status(2), loaded: false };
  await readiness.poll();
  await rejects(
    readiness.waitUntilLoaded(2, 1),
    'Readiness timeout was ignored',
  );
  const unmounted = readiness.waitUntilLoaded(2);
  readiness.dispose();
  await rejects(unmounted, 'Unmount left a readiness wait live');
  passed(
    'readiness waits reject replacement, expiry and disposal while waiting',
  );
}

const options: ProjectOptions = {
  waveformStart: 0,
  waveformSpan: 20,
  followPlayback: true,
  followSubtitle: true,
  showScenes: true,
};
const project: OpenedProject = {
  token: 7,
  version: 1,
  mediaPath: '/one.mkv',
  subtitlePath: '/one.srt',
  mediaIdentity: { size: 10, modified: '1', sampleHash: 'a' },
  positionSeconds: 12.5,
  options: { ...options, timing: defaultTiming, quality: null },
  scenes: {
    version: 4,
    mode: 'visual',
    cuts: [1],
    identity: { size: 10, modified: '1', sampleHash: 'a' },
  },
};
async function projectFixture(
  hold: string | null = null,
  failure?: { stage: string; throws: boolean },
) {
  const previous = { path: '/previous.vsfproject', token: 6 };
  let committedToken: number | null = null;
  const savedPositions: number[] = [];
  let nextToken = 7;
  function refuses(stage: string) {
    if (failure?.stage !== stage) return false;
    if (failure.throws) throw new Error('Injected failure: ' + stage);
    return true;
  }
  const events: string[] = [];
  const gate = deferred<void>();
  let held = false;
  async function step(name: string) {
    events.push(name);
    if (['read', 'scenes', 'attach', 'options'].includes(name)) refuses(name);
    if (name === hold && !held) {
      held = true;
      await gate.promise;
    }
  }
  const scenes = new WorkspaceScenes();
  scenes.restore(1, 1);
  const preferences = new WorkspacePreferences();
  preferences.setSnapping(!defaultTiming.enabled);
  const timeline = {
    range: [1, 2] as [number, number] | null,
    reset() {
      this.range = null;
    },
  };
  let mediaPath = '';
  let current = status();
  const subtitles = new DocumentSession({
    timingFixAccept: async () => {
      throw new Error('Gap acceptance is not used in this fixture');
    },
    resyncAccept: async () => {
      throw new Error('Resync is not used in this fixture');
    },
    chooseFile: async () => null,
    documentAction: async (action) => {
      if (action.kind === 'save') events.push('subtitle write');
      await step(action.kind === 'status' ? 'context' : 'subtitles');
      return { ...snapshot(), dirty: hold === 'save picker' };
    },
  });
  const media = new MediaSession(
    () => {},
    async (action) => {
      await step(`media:${action.kind}`);
      if (
        action.kind === 'seek' &&
        hold === 'pending seek' &&
        committedToken !== null
      ) {
        await step('pending seek');
        return current;
      }
      if (action.kind === 'seek')
        current = { ...current, positionSeconds: action.seconds };
      if (action.kind === 'open') {
        current = status(current.session + 1);
        if (
          failure?.stage === 'decoder' ||
          failure?.stage === 'lostOpenReply'
        ) {
          current = { ...current, loaded: false };
          if (failure.stage === 'lostOpenReply')
            throw new Error('Open reply was lost');
          return {
            ...current,
            openFailure: 'cleared',
            error: 'Decoder refused media',
          };
        }
      }
      return current;
    },
  );
  const workflow = new ProjectWorkflow(
    subtitles,
    media,
    {
      read: () => ({ mediaPath, hardware: false, options }),
      beginRestore: () => {
        events.push('begin');
        beginProjectRestore({ media, scenes, timeline });
        mediaPath = '';
      },
      mediaOpened: (path) => {
        events.push('media projection');
        mediaPath = path;
      },
      detachLayout: async () => {
        preferences.restoreTiming();
      },
      restoreOptions: async (_options, check) => {
        await step('options');
        check?.();
      },
      restoreScenes: () => {
        events.push('scene projection');
      },
      protect: async () => {
        await step('protect');
        return !refuses('protect');
      },
      createProject: async () => {
        throw new Error('Unexpected Create Project');
      },
      confirmReference: async () => 'cancel',
      saveFailed: async () => {
        await step('save choice');
        return 'quit';
      },
      notify: () => {
        events.push('notice');
      },
    },
    {
      chooseFile: async () => {
        await step(committedToken === null ? 'chooser' : 'save picker');
        return '/one.vsfproject';
      },
      openProject: async () => {
        const token = nextToken++;
        await step('read');
        return { ...project, token };
      },
      attachProject: async (token) => {
        await step('attach');
        committedToken = token;
        return { path: '/one.vsfproject', token };
      },
      abortProjectRestore: async (token, originalSession) => {
        events.push('abort:' + token);
        const attachment =
          committedToken !== null
            ? { path: '/one.vsfproject', token: committedToken }
            : originalSession === current.session
              ? previous
              : null;
        return { attachment, session: current.session };
      },
      detachProject: async () => {
        await step('detach');
        return true;
      },
      restoreScenes: async () => {
        await step('scenes');
        return 4;
      },
      createProject: async () => {
        throw new Error('Unexpected Create Project');
      },
      projectSubtitleReference: async () => {
        throw new Error('Unexpected reference check');
      },
      saveProject: async (request) => {
        savedPositions.push(request.positionSeconds);
        await step('save');
        return {
          kind: 'saved',
          attachment: { path: '/copy.vsfproject', token: 8 },
        };
      },
      finishExit: async () => {
        await step('exit');
      },
    },
  );
  // As in App startup, establish playback availability before opening media.
  await media.poll();
  if (failure) {
    const mediaCommand = media.command.bind(media);
    media.command = async (action) =>
      !refuses('media:' + action.kind) && mediaCommand(action);
    const documentCommand = subtitles.command.bind(subtitles);
    subtitles.command = async (action) =>
      !refuses(action.kind === 'status' ? 'context' : 'subtitles') &&
      documentCommand(action);
    const loaded = media.waitUntilLoaded.bind(media);
    media.waitUntilLoaded = async (session) => {
      refuses('loaded');
      return loaded(session);
    };
  }
  events.length = 0;
  return {
    workflow,
    media,
    subtitles,
    savedPositions,
    events,
    timeline,
    preferences,
    scenes,
    gate,
    dispose() {
      workflow.dispose();
      media.dispose();
      subtitles.dispose();
    },
  };
}
async function projectCases() {
  for (const keepProject of [true, false]) {
    const f = await projectFixture();
    await f.workflow.open();
    const media = new MediaSession(
      () => {},
      async (action) =>
        action.kind === 'open'
          ? {
              ...status(2),
              loaded: false,
              openFailure: 'cleared',
              error: 'Decoder refused media',
            }
          : status(1),
    );
    await media.poll();
    media.path = '/one.mkv';
    const scenes = new WorkspaceScenes();
    scenes.restore(1, 1);
    const preferences = new WorkspacePreferences();
    preferences.setSnapping(!defaultTiming.enabled);
    const timeline = {
      range: [1, 2] as [number, number] | null,
      get hasRange() {
        return !!this.range;
      },
      reset() {
        this.range = null;
      },
      invalidateTrack() {},
    };
    await rejects(
      openMediaPath(
        {
          workspace: new Workspace(),
          projects: f.workflow,
          gestures: { cancelHeld() {} },
          media,
          scenes,
          preferences,
          timeline,
        },
        keepProject ? '/one.mkv' : '/other.mkv',
        keepProject,
      ),
      'Decoder refusal should reach the caller',
    );
    assert(
      !media.status.loaded &&
        !media.path &&
        !timeline.range &&
        scenes.restoredScenes === null &&
        preferences.timingSettings.enabled === defaultTiming.enabled,
      'A cleared media outcome must retire the timeline, restored scenes and timing',
    );
    assert(
      f.workflow.path === (keepProject ? '/one.vsfproject' : null),
      'Wrong project attachment after decoder refusal',
    );
    media.dispose();
    f.dispose();
    passed(
      keepProject
        ? 'reopening project media preserves its attachment on decoder refusal'
        : 'replacing media detaches the project on decoder refusal',
    );
  }
  for (const stage of ['decoder', 'lostOpenReply']) {
    const f = await projectFixture(null, { stage, throws: true });
    await rejects(
      f.workflow.open(),
      'Failed media restore should reach the caller',
    );
    assert(
      f.media.status.session === 2 &&
        !f.media.status.loaded &&
        f.workflow.path === null &&
        f.events.includes('abort:7') &&
        f.events.filter((event) => event === 'begin').length === 1 &&
        f.timeline.range === null &&
        f.scenes.restoredScenes === null &&
        f.preferences.timingSettings.enabled === defaultTiming.enabled,
      'Failed media restore kept the previous projection: ' + stage,
    );
    assert(
      f.events.includes('media:status') === (stage === 'lostOpenReply'),
      'Abort must refresh only a session the frontend has not adopted',
    );
    f.dispose();
  }
  passed(
    'decoder refusal and a lost open reply both clear the failed restore exactly once',
  );
  const seeking = await projectFixture('pending seek');
  await seeking.workflow.open();
  const pendingSeek = seeking.media.command({ kind: 'seek', seconds: 17.25 });
  await until(() => seeking.events.includes('pending seek'));
  try {
    await seeking.workflow.save(false);
  } finally {
    seeking.gate.resolve();
    await pendingSeek;
  }
  seeking.media.allowFollowingCurrentPosition();
  await seeking.workflow.save(false);
  assert(
    seeking.savedPositions.length === 2 &&
      seeking.savedPositions.every((value) => value === 17.25),
    'Project Save must retain the requested position before and after a stale seek reply',
  );
  seeking.dispose();
  passed(
    'project save keeps the user’s intended position while the seek is pending',
  );

  const normal = await projectFixture();
  await normal.workflow.open();
  assert(
    normal.events.join(',') ===
      'chooser,read,protect,media:open,begin,media projection,subtitles,scenes,scene projection,media:seek,attach,context,options,notice',
    'Project restore ordering changed',
  );
  assert(
    normal.workflow.path === '/one.vsfproject',
    'Completed project not attached',
  );
  await normal.workflow.quit();
  assert(
    normal.events.slice(-5).join(',') === 'protect,save,context,notice,exit',
    'Quit did not protect, save and exit in order',
  );
  normal.dispose();
  passed(
    'project attachment follows complete restore; quit protects and saves before exit',
  );

  for (const stage of [
    'chooser',
    'read',
    'protect',
    'media:open',
    'subtitles',
    'scenes',
    'media:seek',
    'attach',
    'context',
  ]) {
    const fixture = await projectFixture(stage);
    const opening = fixture.workflow.open().catch(() => {});
    await until(() => fixture.events.includes(stage));
    const before = fixture.events.length;
    fixture.dispose();
    fixture.gate.resolve();
    await opening;
    assert(
      fixture.events.length === before && fixture.workflow.path === null,
      `Disposed ${stage} continued the restore`,
    );
    assert(
      !fixture.events.includes('options'),
      'Unattached project changed workspace settings',
    );
    passed(
      `disposing during project ${stage} suppresses subsequent work and attachment`,
    );
  }
  for (const stage of [
    'protect',
    'media:open',
    'loaded',
    'subtitles',
    'scenes',
    'media:seek',
    'attach',
    'context',
    'options',
  ]) {
    const booleanCommand = [
      'protect',
      'media:open',
      'subtitles',
      'media:seek',
      'context',
    ].includes(stage);
    for (const throws of booleanCommand ? [false, true] : [true]) {
      const f = await projectFixture(null, { stage, throws });
      const error = await f.workflow.open().catch((cause) => cause);
      const expected =
        stage === 'protect' || stage === 'media:open'
          ? '/previous.vsfproject'
          : ['context', 'options'].includes(stage)
            ? '/one.vsfproject'
            : null;
      assert(
        error instanceof Error === throws,
        'Unexpected failure path: ' + stage,
      );
      assert(
        f.events.filter((e) => e === 'abort:7').length === 1 &&
          f.workflow.path === expected &&
          !f.events.includes('notice'),
        'Wrong attachment after ' + stage,
      );
      if (stage === 'subtitles' || stage === 'scenes' || stage === 'options') {
        assert(
          f.events.filter((event) => event === 'begin').length === 1,
          'A failure after media opened cleared the workspace twice: ' + stage,
        );
      }
      f.dispose();
    }
  }
  passed(
    'restore refusals and exceptions reconcile the matching token before and after attachment',
  );

  const overlapping = await projectFixture('scenes');
  const older = overlapping.workflow.open().catch((e) => e);
  await until(() => overlapping.events.includes('scenes'));
  await overlapping.workflow.open();
  overlapping.gate.resolve();
  assert(
    (await older) instanceof Error &&
      overlapping.workflow.token === 8 &&
      overlapping.events.at(-1) === 'abort:7',
    'Late restore overwrote the subsequent attachment',
  );
  overlapping.dispose();
  passed('a superseded scene restore cannot publish over its successor');

  const restoring = await projectFixture('options');
  const restore = restoring.workflow.open().catch((error) => error);
  await until(() => restoring.events.includes('options'));
  assert(
    restoring.workflow.path === null && !restoring.events.includes('notice'),
    'Project readiness waits for layout restore',
  );
  await restoring.workflow.detach();
  restoring.gate.resolve();
  assert(
    (await restore) instanceof Error,
    'Replaced project cancels awaited layout restore',
  );
  assert(
    restoring.workflow.path === null && !restoring.events.includes('notice'),
    'Obsolete layout restore cannot publish attachment',
  );
  restoring.dispose();
  passed(
    'project readiness awaits guarded layout restoration and retires detached continuations',
  );

  for (const change of ['document', 'attachment']) {
    const f = await projectFixture('save picker');
    await f.workflow.open();
    const stale = f.workflow.save(true);
    await until(() => f.events.includes('save picker'));
    if (change === 'attachment') await f.workflow.detach();
    else await f.subtitles.command({ kind: 'status' });
    f.gate.resolve();
    await rejects(stale, 'Stale picker authorized a write');
    assert(
      !f.events.includes('save') && !f.events.includes('subtitle write'),
      'Stale picker wrote to disk',
    );
    f.dispose();
  }
  passed(
    'A replaced document projection or attachment retires the project picker before either write',
  );

  const saving = await projectFixture('save');
  await saving.workflow.open();
  const save = saving.workflow.save(false).catch(() => {});
  await until(() => saving.events.includes('save'));
  await saving.workflow.detach();
  const before = saving.events.length;
  saving.gate.resolve();
  await save;
  assert(
    saving.workflow.path === null && saving.events.length === before,
    'Late save reattached a detached project',
  );
  saving.dispose();
  passed('a late project save cannot reattach after a media detach');

  const replacement = await projectFixture('read');
  const earlier = replacement.workflow.open().catch(() => {});
  await until(() => replacement.events.includes('read'));
  await replacement.workflow.open();
  const completed = replacement.events.length;
  replacement.gate.resolve();
  await earlier;
  assert(
    replacement.events.slice(completed).join() === 'abort:7' &&
      replacement.events.filter((event) => event === 'media:open').length ===
        1 &&
      replacement.workflow.path === '/one.vsfproject',
    'Old preflight replaced a later completed open',
  );
  replacement.dispose();
  passed(
    'a superseded project preflight cannot dispatch after a newer open completes',
  );
}

async function translationCases() {
  let current = snapshot();
  let loseReply = false;
  let copy = false;
  const reference = {
    path: '/reference.ass',
    format: 'ass',
    sha256: 'a'.repeat(64),
    cues: 3,
    offsetMs: -1500,
    decoding: { codec: 'utf-8', evidence: 'utf8' } as const,
  };
  const session = new DocumentSession({
    documentAction: async () => structuredClone(current),
    chooseFile: async () => null,
    resyncAccept: async () => {
      throw new Error('unused');
    },
    timingFixAccept: async () => {
      throw new Error('unused');
    },
    translationAction: async (action): Promise<TranslationReply> => {
      const epoch = (current.translation?.epoch ?? 0) + 1;
      current = {
        ...current,
        translation: {
          languages: { source: null, target: null },
          epoch,
          dirty: true,
          reference: action.kind === 'detach' ? null : reference,
        },
      };
      if (copy)
        current = {
          ...current,
          generation: current.generation + 1,
          revision: 0,
          path: null,
          requiresSaveAs: true,
          cues: [cue(7, 'Independent target')],
          canUndo: false,
          canRedo: false,
        };
      if (loseReply) throw new Error('Lost acceptance reply');
      return {
        key: {
          generation: current.generation,
          revision: current.revision,
          epoch,
        },
        context: current.translation!,
        job: null,
        document: copy ? structuredClone(current) : null,
      };
    },
  });
  await session.command({ kind: 'status' });
  session.text = 'Unapplied translation';
  session.start = '00:00:01.234';
  session.style = 'Unapplied style';
  const initial = session.snapshot;
  await session.changeTranslation(
    { kind: 'accept', id: 1, discard: false },
    initial,
  );
  assert(
    session.dirty &&
      session.text === 'Unapplied translation' &&
      session.start === '00:00:01.234' &&
      session.style === 'Unapplied style',
    'Attaching reference lost the target draft',
  );
  assert(
    session.snapshot.revision === initial.revision &&
      session.snapshot.canUndo === initial.canUndo,
    'Reference context altered target history',
  );
  passed(
    'reference context reconciliation preserves text, timing and style drafts and target history',
  );
  await rejects(
    session.changeTranslation(
      { kind: 'accept', id: 1, discard: false },
      initial,
    ),
    'Obsolete target projection was accepted',
  );
  passed('reference mutations reject an obsolete accepted projection');
  loseReply = true;
  await rejects(
    session.changeTranslation(
      {
        kind: 'detach',
        key: {
          generation: current.generation,
          revision: current.revision,
          epoch: current.translation!.epoch,
        },
      },
      session.snapshot,
    ),
    'Lost reference reply was not reported',
  );
  assert(
    session.snapshot.translation?.reference === null &&
      session.text === 'Unapplied translation',
    'Lost reply did not refresh context while retaining the draft',
  );
  passed(
    'lost context replies refresh accepted reference state without discarding a target draft',
  );
  copy = true;
  await rejects(
    session.changeTranslation(
      { kind: 'accept', id: 2, discard: true },
      session.snapshot,
    ),
    'Lost copy reply was not reported',
  );
  assert(
    session.snapshot.requiresSaveAs &&
      session.text === 'Independent target' &&
      !session.dirty,
    'Lost copy reply left the old target projection visible',
  );
  passed(
    'lost target-copy replies recover the accepted replacement through the same document owner',
  );
  session.dispose();
}

async function referenceQueryCases() {
  const current = {
    ...snapshot(),
    translation: {
      languages: { source: null, target: null },
      epoch: 1,
      dirty: false,
      reference: {
        path: '/reference.srt',
        format: 'srt',
        sha256: 'a'.repeat(64),
        cues: 2,
        offsetMs: 0,
        decoding: { codec: 'utf-8', evidence: 'utf8' } as const,
      },
    },
  };
  const docs = new DocumentSession({
    documentAction: async () => current,
    chooseFile: async () => null,
    resyncAccept: async () => {
      throw new Error('unused');
    },
    timingFixAccept: async () => {
      throw new Error('unused');
    },
  });
  await docs.command({ kind: 'status' });
  let next = 0,
    job: TranslationReply['job'] = null,
    queries = 0,
    active = 0,
    peak = 0;
  const firstReply = deferred<void>();
  const cancelled: number[] = [];
  const reader = new TranslationSession(docs, async (action) => {
    if (action.kind === 'query') {
      ++queries;
      ++active;
      peak = Math.max(peak, active);
      job = {
        id: ++next,
        key: referenceKey(current),
        copy: false,
        phase: 'ready',
        samples: null,
        reference: null,
        error: null,
        page: {
          total: action.targetCueId ?? 0,
          offset: 0,
          rows: [],
          selected: null,
        },
      };
      if (queries === 1) await firstReply.promise;
      --active;
    } else if (action.kind === 'cancel') {
      cancelled.push(action.id);
      if (job?.id === action.id) job.phase = 'cancelled';
    }
    return {
      key: referenceKey(current),
      context: current.translation,
      job: structuredClone(job),
      document: null,
    };
  });
  reader.request(current, 1, 0, null, true);
  await until(() => queries === 1);
  reader.request(current, 2, 0, null, true);
  firstReply.resolve();
  await until(() => reader.page?.total === 2);
  assert(
    peak === 1 && cancelled.includes(1),
    'Obsolete reference queries overlapped or were adopted',
  );
  passed(
    'reference query serialization cancels late starts and publishes only the latest target selection',
  );
  reader.dispose();

  const started = deferred<void>(),
    release = deferred<void>();
  let loads = 0;
  const loading = new TranslationSession(docs, async (action) => {
    if (action.kind === 'status') {
      started.resolve();
      await release.promise;
    }
    if (action.kind === 'load') ++loads;
    return {
      key: referenceKey(current),
      context: current.translation,
      job: null,
      document: null,
    };
  });
  const preparation = loading.load('/reference.srt', false);
  await started.promise;
  loading.cancel();
  release.resolve();
  assert(
    !(await preparation) && loads === 0,
    'Cancel during reference preflight dispatched a load',
  );
  loading.dispose();
  passed(
    'cancelling reference preflight prevents later load and acceptance dispatch',
  );

  const late = deferred<void>();
  let issued = false,
    retired = false;
  const disposed = new TranslationSession(docs, async (action) => {
    if (action.kind === 'query') {
      issued = true;
      await late.promise;
      return {
        key: referenceKey(current),
        context: current.translation,
        document: null,
        job: {
          id: 99,
          key: referenceKey(current),
          copy: false,
          phase: 'ready',
          samples: null,
          reference: null,
          page: { total: 99, offset: 0, rows: [], selected: null },
          error: null,
        },
      };
    }
    if (action.kind === 'cancel' && action.id === 99) retired = true;
    return {
      key: referenceKey(current),
      context: current.translation,
      job: null,
      document: null,
    };
  });
  disposed.request(current, 1, 0, null, true);
  await until(() => issued);
  disposed.dispose();
  late.resolve();
  await until(() => retired);
  assert(
    disposed.page === null,
    'Disposed reference query published its late page',
  );
  passed(
    'disposing reference queries cancels a late job identity and suppresses its page',
  );
  docs.dispose();
}

try {
  await workspaceCases(passed);
  await nativeLayoutCases(passed);
  await layoutCases(passed);
  await stateOwnerCases(passed);
  await modalCases(passed);
  await overlayCases(passed);
  await tooltipCases(passed);
  await decisionCases(passed);
  await timelineCases(passed);
  await documentCases();
  await mediaCases();
  await projectCases();
  await translationCases();
  await referenceQueryCases();
  heading.textContent = `PASS: all ${checks.children.length} workspace lifecycle checks`;
} catch (error) {
  heading.textContent = `FAIL: ${String(error)}`;
}
