import {
  QualitySession,
  type QualityInput,
} from '../../../src/lib/quality/quality-session.svelte';
import type { QualityView } from '../../../src/lib/client';

export async function projection(
  sample: QualityView,
  passed: (text: string) => void,
) {
  const assert = (value: unknown, message: string) => {
    if (!value) throw new Error(message);
  };
  const input: QualityInput = {
    session: 0,
    enabled: true,
    generation: sample.key.generation,
    revision: sample.key.revision,
    context: 'index',
    selected: null,
    metricsOffset: 0,
    metricsLimit: 200,
    draft: null,
    indexIssues: true,
    metricOffsets: [0, 400],
  };
  const findings: QualityView['findings'] = Array.from(
    { length: 400 },
    (_, i) => ({
      ...sample.findings[0]!,
      cueId: String(i + 1),
      cueIndex: i,
      severity: i === 399 ? 'violation' : 'advisory',
      relatedCueId: i === 399 ? '1' : null,
    }),
  );
  let epoch = sample.key.epoch;
  let release: ((value: QualityView) => void) | null = null;
  let held = false;
  let reads = 0;
  let fail = false;
  let failMetrics = false;
  const session = new QualitySession({
    readQuality: async (request) => {
      reads++;
      if (failMetrics && !request.run) throw new Error('Window failed');
      if (fail) throw new Error('Projection transport failed');
      const limit = Math.max(1, request.limit);
      const lastPage =
        Math.floor(Math.max(0, findings.length - 1) / limit) * limit;
      // Model Rust's out-of-range fallback, including an unaligned final index page.
      const offset =
        request.offset < findings.length ? request.offset : lastPage;
      const page: QualityView = {
        ...structuredClone(sample),
        key: { ...sample.key, epoch },
        phase: 'ready',
        offset,
        reportId: sample.id,
        issueIndex:
          request.indexSince === 0
            ? {
                violations: ['1', '400'],
                advisories: findings.slice(1, 399).map((f) => f.cueId),
              }
            : null,
        findingsCount: findings.length,
        filteredCount: findings.length,
        findings: findings.slice(offset, offset + request.limit),
        metrics: request.metricsLimit
          ? [
              {
                ...sample.metrics[0]!,
                data: {
                  ...sample.metrics[0]!.data,
                  cueId: String(request.metricsOffset + 1),
                  cueIndex: request.metricsOffset,
                },
              },
            ]
          : [],
      };
      if (held && !request.run)
        return new Promise<QualityView>((resolve) => {
          release = resolve;
        });
      return page;
    },
    cancelQuality: async () => {},
  });
  try {
    session.configure(input);
    await session.poll();
    assert(
      session.issueIndexComplete && session.issues.size === 400,
      'First ready reply must provide the complete issue index',
    );
    assert(
      reads === 2 && session.view?.findings.length === 100,
      'Only the first ready read and a metrics-only window are needed',
    );
    assert(
      session.issues.get('1') === 'violation',
      'Related-cue severity did not override advisory',
    );
    assert(
      session.metrics.has('401'),
      'Visible original-index metric window was not cached',
    );
    passed(
      'The compact index preserves Problems filters, related-cue severity and original-index metric windows',
    );

    failMetrics = true;
    session.configure({ ...input, metricOffsets: [0, 600] });
    await session.poll();
    assert(
      session.projectionError === 'Cannot read metrics' &&
        session.projectionDetail === 'Window failed' &&
        session.issueIndexComplete,
      'A partial metrics failure must keep the index and separate diagnostics',
    );
    failMetrics = false;
    await session.poll();
    assert(
      !session.projectionError &&
        !session.projectionDetail &&
        session.metrics.has('601'),
      'Recovered metrics retained the failure',
    );

    for (let i = 1; i <= 40; i++) {
      session.configure({
        ...input,
        metricsOffset: i * 200,
        metricOffsets: [i * 200],
      });
      await session.poll();
    }
    assert(
      session.metrics.size <= 32 && !session.metrics.has('1'),
      'Metric windows grew without eviction',
    );
    passed(
      'Metric cache evicts old windows instead of retaining the entire document',
    );

    session.configure({ ...input, revision: input.revision + 1 });
    assert(
      session.displayedIssues.size === 400 &&
        session.issues.size === 0 &&
        session.displayedMetrics.size > 0,
      'Revision discarded the displayed index or exposed it to commands',
    );
    session.configure({ ...input, generation: input.generation + 1 });
    assert(
      session.displayedIssues.size === 0 &&
        session.displayedMetrics.size === 0 &&
        !session.displayedList,
      'Replacement document inherited retired projections',
    );
    passed(
      'Revision retains display-only projections and replacement clears them',
    );
    epoch++;
    held = true;
    session.configure(input);
    const pending = session.poll();
    await Promise.resolve();
    await Promise.resolve();
    assert(release, 'Expected a held secondary page');
    const before = reads;
    await session.poll();
    assert(reads === before, 'Secondary paging allowed a concurrent poll');
    session.configure({ ...input, context: 'replacement' });
    const finish = release as unknown as (view: QualityView) => void;
    finish({
      ...sample,
      key: { ...sample.key, epoch },
      phase: 'ready',
      offset: 100,
      findings: findings.slice(100, 300),
      findingsCount: 400,
    });
    await pending;
    assert(
      session.issues.size === 0 && !session.issueIndexComplete,
      'Retired page republished issue markers',
    );
    held = false;
    await session.poll();
    fail = true;
    await session.poll();
    assert(
      session.issues.size === 0 &&
        session.metrics.size === 0 &&
        !!session.error,
      'Failed read retained current-looking markers',
    );
    passed(
      'Secondary pages stay single-flight; replacement and failed reads retire visible markers',
    );
  } finally {
    session.dispose();
  }
}
