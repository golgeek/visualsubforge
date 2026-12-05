import type {
  DocumentSnapshot,
  QualityRequest,
  QualityView,
} from '../../../src/lib/client';
import { fixtureIssueIndex, emptyQuality } from '../empty-quality';
import { qualityView } from '../ipc-contract-samples';

// Two findings share the cue on the second page. The return target must
// distinguish them even after a different cue is inspected in timing review.
export function backToFindings(
  args: unknown,
  doc: DocumentSnapshot,
): QualityView {
  const { request } = args as { request: QualityRequest };
  const findings = doc.cues.flatMap((cue, index) => {
    if (cue.startMs !== index * 2000) return [];
    const row = {
      ...qualityView.findings[0]!,
      cueId: String(cue.id),
      cueIndex: index,
      relatedCueId: null,
      severity: index === 0 ? ('advisory' as const) : ('violation' as const),
    };
    return index === 134
      ? [row, { ...row, rule: 'scene_end' as const }]
      : [row];
  });
  const filtered = findings.filter(
    (f) =>
      (!request.severity || f.severity === request.severity) &&
      (!request.rule || f.rule === request.rule),
  );
  return {
    ...emptyQuality(args),
    findingsCount: findings.length,
    timingFindingsCount: findings.length,
    affectedCues: new Set(findings.map((f) => f.cueId)).size,
    filteredCount: filtered.length,
    filteredCues: new Set(filtered.map((f) => f.cueId)).size,
    issueIndex: fixtureIssueIndex(args, findings),
    offset: request.offset,
    findings: filtered.slice(request.offset, request.offset + request.limit),
  };
}
