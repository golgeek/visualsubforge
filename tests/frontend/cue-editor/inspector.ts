import type { QualityView } from '../../../src/lib/client';

// A bounded accepted report for the inspector. The Rust endpoint and planning
// tests exercise real cut merging, edit validation and recomputation.
export function inspectorProjection(
  cueId: number,
  repaired: boolean,
): NonNullable<QualityView['selectedIssues']> {
  const findings: QualityView['findings'] = [];
  const row = {
    cueId: String(cueId),
    cueIndex: cueId - 1,
    relatedCueId: null,
    severity: 'violation' as const,
    language: null,
  };
  if (cueId === 9 && !repaired)
    findings.push({
      ...row,
      rule: 'scene_start',
      measured: 138000,
      expectation: {
        kind: 'scene',
        value: {
          leftMs: '137995',
          rightMs: '138255',
          cutCount: 1,
          timecodes: ['00:02:18,125'],
          provisional: false,
        },
      },
      expected: 'Endpoint outside (137995, 138255) ms; outer edges allowed',
      explanation:
        'Start is strictly inside the buffer around cut 00:02:18,125. Completed visual detection is heuristic; crossing a cut alone is allowed.',
    });
  if (cueId === 10) {
    findings.push(
      {
        ...row,
        rule: 'spelling',
        severity: 'advisory',
        expectation: { kind: 'language', value: { kind: 'spelling' } },
        measured: null,
        expected: 'Review spelling',
        explanation: 'Unknown word.',
        language: {
          start: 0,
          end: 3,
          word: 'Wrd',
          replacement: null,
          manualReason: null,
        },
      },
      {
        ...row,
        rule: 'typography',
        severity: 'advisory',
        expectation: { kind: 'language', value: { kind: 'ellipsis' } },
        measured: null,
        expected: 'Review text',
        explanation: 'Protected markup.',
        language: {
          start: 4,
          end: 14,
          word: '...',
          replacement: '…',
          manualReason: 'Edit the protected span manually.',
        },
      },
    );
  }
  return {
    cueId: String(cueId),
    count: findings.length,
    offset: 0,
    issues: findings.map((finding) => ({
      rule: finding.rule,
      findings: [finding],
    })),
  };
}
