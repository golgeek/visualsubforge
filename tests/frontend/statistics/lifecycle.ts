import { interfaceText } from '../../../src/lib/i18n/interface.svelte';
import { StatisticsSession } from '../../../src/lib/quality/statistics-session.svelte';
import { DocumentSession } from '../../../src/lib/document/document-session.svelte';
import type {
  StatisticsView,
  DocumentSnapshot,
  StatisticsSelection,
} from '../../../src/lib/client';
export async function lifecycle(
  sample: StatisticsView,
  original: DocumentSnapshot,
  passed: (m: string) => void,
) {
  const assert = (v: unknown, m: string) => {
    if (!v) throw new Error(m);
  };
  let snapshot = structuredClone(original);
  const subtitles = new DocumentSession({
    chooseFile: async () => null,
    documentAction: async () => snapshot,
    resyncAccept: async () => snapshot,
    timingFixAccept: async () => snapshot,
  });
  await subtitles.command({ kind: 'status' });
  let media = 0,
    context = 'scene-a',
    scope = 'all';
  const selection: StatisticsSelection = { range: null, excluded: [] };
  let next = structuredClone(sample);
  let held: Promise<StatisticsView> | null = null;
  let release!: (v: StatisticsView) => void;
  const cancelled: number[] = [];
  let reads = 0;
  let rejectPage = false;
  let lastOffset = 0;
  const session = new StatisticsSession(
    subtitles,
    () => media,
    () => context,
    () => ({ key: scope, selection }),
    {
      statisticsStart: async () => {
        next = {
          ...next,
          session: media,
          key: {
            ...next.key,
            generation: snapshot.generation,
            revision: snapshot.revision,
          },
        };
        return sample.id;
      },
      statisticsView: async (_, offset = 0) => {
        lastOffset = offset;
        if (rejectPage) throw new Error('Temporary read failure');
        reads++;
        return held ?? next;
      },
      statisticsCancel: async (id) => {
        cancelled.push(id);
      },
    },
  );
  await session.start();
  assert(
    session.current && session.view?.phase === 'ready',
    'Initial report unavailable',
  );
  subtitles.text = 'draft typing';
  assert(session.current, 'Draft invalidated accepted statistics');
  await session.poll();
  assert(subtitles.dirty, 'Statistics discarded draft');
  passed(
    'Draft typing leaves accepted statistics current and never acknowledges the draft',
  );
  for (const change of [
    () => {
      scope = 'range';
    },
    () => {
      media = 1;
    },
    () => {
      context = 'scene-b';
    },
    async () => {
      snapshot = { ...snapshot, revision: snapshot.revision + 1 };
      await subtitles.command({ kind: 'status' });
    },
  ]) {
    await session.start();
    held = new Promise((r) => {
      release = r;
    });
    const before = reads;
    const old = session.poll();
    await session.poll();
    assert(reads === before + 1, 'Overlapping polls queued');
    await change();
    assert(!session.current, 'Changed context still current');
    release(next);
    await old;
    held = null;
    assert(
      session.view === null && cancelled.includes(sample.id),
      'Late report survived changed context',
    );
  }
  passed(
    'Scope, media, scene and document changes retire late replies with one in-flight read',
  );
  next = {
    ...next,
    phase: 'failed',
    summary: null,
    findings: [],
    error: 'Injected statistics failure',
  };
  await session.start();
  assert(
    session.error === interfaceText().t('statistics:failed') &&
      session.detail === 'Injected statistics failure',
    'Failure missing',
  );
  next = structuredClone(sample);
  await session.start();
  assert(
    session.view?.phase === 'ready' && !session.error && !session.detail,
    'Failure prevented retry',
  );
  rejectPage = true;
  await session.page(100);
  rejectPage = false;
  await session.poll();
  assert(
    lastOffset === 0 &&
      session.pageFailure === 'Temporary read failure' &&
      session.view?.offset === 0,
    'Polling retried a rejected page',
  );
  passed('Calculation failure remains read-only and retry recovers');
  const firstPage = structuredClone(next);
  held = new Promise((r) => {
    release = r;
  });
  const oldPage = session.poll();
  held = null;
  next = { ...next, offset: 100 };
  await session.page(100);
  assert(
    session.view?.offset === 100 && session.pageFailure === null,
    'Page change did not publish',
  );
  release(firstPage);
  await oldPage;
  assert(
    session.view?.offset === 100 && !session.pending && session.current,
    'Late polling response replaced the requested page',
  );
  passed('Paging retires an older in-flight polling response');
  held = new Promise((r) => {
    release = r;
  });
  const beforePage = reads;
  const pendingPage = session.page(200);
  await session.page(0);
  await session.poll();
  assert(
    reads === beforePage + 1 && session.pending,
    'Paging admitted a second request while pending',
  );
  release({ ...next, offset: 200 });
  await pendingPage;
  held = null;
  assert(
    session.view?.offset === 200 && !session.pending,
    'Pending page did not settle',
  );
  passed('Pending paging excludes overlapping navigation and polling');
  held = new Promise((r) => {
    release = r;
  });
  const pending = session.poll();
  session.dispose();
  release(next);
  await pending;
  assert(cancelled.includes(sample.id), 'Dispose did not cancel');
  subtitles.dispose();
  passed('Disposal cancels work and drops late review replies');
}
