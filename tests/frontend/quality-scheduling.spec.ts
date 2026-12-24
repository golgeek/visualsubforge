import { expect, test } from '@playwright/test';
import type { QualityRequest } from '../../src/lib/client';

test('a commit reads immediately and waits for the worker silently while draft input remains debounced', async ({
  page,
}) => {
  await page.goto('/tests/frontend/quality-checking/lifecycle.ts');
  await page.clock.install({ time: new Date('2030-01-01T00:00:00Z') });
  await page.clock.pauseAt(new Date('2030-01-01T00:01:00Z'));
  const unit = await page.evaluateHandle(async () => {
    const sessionModule = '/src/lib/quality/quality-session.svelte.ts';
    const sampleModule = '/tests/frontend/ipc-contract-samples.ts';
    const activityModule = '/src/lib/workspace/workspace-activity.svelte.ts';
    const {
      QualitySession,
    }: typeof import('../../src/lib/quality/quality-session.svelte') =
      await import(sessionModule);
    const {
      WorkspaceActivity,
    }: typeof import('../../src/lib/workspace/workspace-activity.svelte') =
      await import(activityModule);
    const { qualityView }: typeof import('./ipc-contract-samples') =
      await import(sampleModule);
    const reads: QualityRequest[] = [];
    const cancels: number[] = [];
    let finish = () => {};
    const activity = new WorkspaceActivity();
    const session = new QualitySession(
      {
        cancelQuality: async (id) => {
          cancels.push(id);
        },
        readQuality: async (request) => {
          reads.push(request);
          if (request.afterWorker != null)
            await new Promise<void>((resolve) => {
              finish = resolve;
            });
          return {
            ...qualityView,
            id: 17,
            key: {
              ...qualityView.key,
              generation: 1,
              revision: request.revision,
            },
            phase:
              request.revision === 2 &&
              request.afterWorker == null &&
              reads.length === 2
                ? 'checking'
                : 'ready',
            draftChecking: false,
          };
        },
      },
      activity,
    );
    const input = {
      generation: 1,
      revision: 1,
      session: 0,
      enabled: true,
      context: 'quality',
      selected: 1,
      metricsOffset: 0,
      metricsLimit: 0,
      draft: null,
    };
    session.configure(input);
    return { session, reads, cancels, activity, input, finish: () => finish() };
  });
  await page.clock.runFor(181);
  expect(await unit.evaluate((u) => u.reads.length)).toBe(1);
  await unit.evaluate((u) => u.session.configure({ ...u.input, revision: 2 }));
  await page.clock.runFor(5);
  expect(
    await unit.evaluate((u) =>
      u.reads.map((r) => [r.revision, r.afterWorker ?? null]),
    ),
  ).toEqual([
    [1, null],
    [2, null],
    [2, 17],
  ]);
  await page.clock.runFor(500);
  expect(
    await unit.evaluate((u) => [u.reads.length, u.activity.visible]),
  ).toEqual([3, false]);
  await unit.evaluate((u) => u.finish());
  await page.clock.runFor(1);
  expect(await unit.evaluate((u) => u.session.view?.phase)).toBe('ready');
  await unit.evaluate((u) =>
    u.session.configure({
      ...u.input,
      revision: 2,
      draft: { cueId: 1, text: 'draft', startMs: 0, endMs: 1000 },
    }),
  );
  await page.clock.runFor(179);
  expect(await unit.evaluate((u) => u.reads.length)).toBe(3);
  await page.clock.runFor(2);
  expect(await unit.evaluate((u) => u.reads.at(-1)?.draft?.kind)).toBe(
    'update',
  );
  const beforePause = await unit.evaluate((u) => {
    u.session.pause();
    u.session.configure({ ...u.input, revision: 3 });
    return u.reads.length;
  });
  await page.clock.runFor(2000);
  expect(await unit.evaluate((u) => u.cancels)).toEqual([17]);
  expect(await unit.evaluate((u) => u.reads.length)).toBe(beforePause);
  await unit.evaluate((u) => u.session.restart());
  await page.clock.runFor(5);
  expect(await unit.evaluate((u) => u.reads.at(-1)?.restart)).toBe(true);
  await unit.evaluate((u) => {
    u.session.dispose();
    u.activity.dispose();
  });
});

test('late and incomplete quality replies cannot publish a new revision', async ({
  page,
}) => {
  await page.goto('/tests/frontend/quality-checking/lifecycle.ts');
  const result = await page.evaluate(async () => {
    const sessionModule = '/src/lib/quality/quality-session.svelte.ts';
    const sampleModule = '/tests/frontend/ipc-contract-samples.ts';
    const {
      QualitySession,
    }: typeof import('../../src/lib/quality/quality-session.svelte') =
      await import(sessionModule);
    const { qualityView }: typeof import('./ipc-contract-samples') =
      await import(sampleModule);
    let release = () => {};
    const session = new QualitySession({
      cancelQuality: async () => {},
      readQuality: async (request) => {
        if (request.revision === 2)
          await new Promise<void>((resolve) => {
            release = resolve;
          });
        return {
          ...qualityView,
          phase: 'ready',
          id: request.revision,
          reportId: request.revision,
          key: {
            ...qualityView.key,
            generation: 1,
            revision: request.revision,
          },
          issueIndex:
            request.revision === 4
              ? null
              : { advisories: [], violations: [String(request.revision)] },
        };
      },
    });
    const configure = (revision: number) =>
      session.configure({
        session: 0,
        enabled: true,
        generation: 1,
        revision,
        context: 'test',
        selected: 1,
        metricsOffset: 0,
        metricsLimit: 0,
        indexIssues: true,
        draft: null,
      });
    const marked = () =>
      (
        performance
          .getEntriesByName('quality-index-complete')
          .at(-1) as PerformanceMark
      ).detail.revision;
    configure(1);
    await session.poll();
    configure(2);
    const stale = session.poll();
    configure(3);
    configure(4);
    release();
    await stale;
    const afterLate = marked();
    await session.poll();
    const missingRevision = session.view?.key.revision;
    const afterMissing = marked();
    configure(5);
    await session.poll();
    const accepted = marked();
    const ids = [...session.issues.keys()];
    session.dispose();
    return { afterLate, missingRevision, afterMissing, accepted, ids };
  });
  expect(result).toEqual({
    afterLate: 1,
    missingRevision: 4,
    afterMissing: 1,
    accepted: 5,
    ids: ['5'],
  });
});

test('only the matching accepted edit consumes a bundled quality reply', async ({
  page,
}) => {
  await page.goto('/tests/frontend/quality-checking/lifecycle.ts');
  const result = await page.evaluate(async () => {
    const sessionModule = '/src/lib/quality/quality-session.svelte.ts';
    const sampleModule = '/tests/frontend/ipc-contract-samples.ts';
    const {
      QualitySession,
    }: typeof import('../../src/lib/quality/quality-session.svelte') =
      await import(sessionModule);
    const { qualityView }: typeof import('./ipc-contract-samples') =
      await import(sampleModule);
    const reads: number[] = [];
    const cancels: number[] = [];
    const view = (revision: number) => ({
      ...qualityView,
      id: revision,
      reportId: revision,
      phase: 'ready' as const,
      draftChecking: false,
      key: { ...qualityView.key, generation: 1, revision },
      issueIndex: { advisories: [], violations: [String(revision)] },
    });
    const session = new QualitySession({
      cancelQuality: async (id) => {
        cancels.push(id);
      },
      readQuality: async (request) => {
        reads.push(request.revision);
        return view(request.revision);
      },
    });
    const input = {
      session: 0,
      enabled: true,
      generation: 1,
      revision: 1,
      context: 'original',
      selected: 1,
      metricsOffset: 0,
      metricsLimit: 0,
      indexIssues: true,
      draft: null,
    };
    const cues = (text: string) => [{ id: 1, startMs: 0, endMs: 1000, text }];
    session.configure(input, cues('initial'));
    await session.poll();
    const next = cues('next');
    session.prepareEdit()!.receive(next, view(2));
    session.configure({ ...input, revision: 2 }, next);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const accepted = session.view?.key.revision;
    const stale = cues('old context');
    session.prepareEdit()!.receive(stale, view(3));
    session.configure({ ...input, revision: 3, context: 'new scene' }, stale);
    await session.poll();
    const pending = session.prepareEdit()!;
    session.pause();
    pending.receive(cues('paused'), view(4));
    const paused = session.view?.key.revision;
    session.dispose();
    return { accepted, paused, reads, cancels };
  });
  expect(result.accepted).toBe(2);
  expect(result.paused).toBe(3);
  expect(result.reads).toEqual([1, 3]);
  expect(result.cancels).toContain(4);
});
