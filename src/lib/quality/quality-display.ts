import type {
  QualityMetric,
  QualityRule,
  SceneSnapshot,
  TimingFixView,
} from '../client';
export const qualityRules: { id: QualityRule; label: string }[] = [
  { id: 'empty', label: 'Empty cue' },
  { id: 'duration_short', label: 'Too short' },
  { id: 'duration_long', label: 'Too long' },
  { id: 'cps_low', label: 'CPS too low' },
  { id: 'cps_high', label: 'CPS too high' },
  { id: 'rs_low', label: 'RS too low' },
  { id: 'rs_high', label: 'RS too high' },
  { id: 'speed_unavailable', label: 'Speed unavailable' },
  { id: 'line_count', label: 'Too many lines' },
  { id: 'line_length', label: 'Line length' },
  { id: 'overlap', label: 'Overlap' },
  { id: 'gap', label: 'Minimum gap' },
  { id: 'scene_start', label: 'Start near shot change' },
  { id: 'scene_end', label: 'End near shot change' },
  { id: 'spelling', label: 'Spelling' },
  { id: 'typography', label: 'Typography' },
  { id: 'capitalization', label: 'Capitalization' },
  { id: 'dialogue_marker', label: 'Dialogue marker' },
  { id: 'language_coverage', label: 'Language coverage' },
];
export function timingFamily(rule: QualityRule) {
  switch (rule) {
    case 'gap':
    case 'overlap':
      return 'gap';
    case 'duration_short':
    case 'duration_long':
    case 'cps_high':
    case 'cps_low':
    case 'rs_high':
    case 'rs_low':
    case 'speed_unavailable':
      return 'duration';
    case 'scene_start':
    case 'scene_end':
      return 'scene';
    default:
      return null;
  }
}
export function sceneSnapshotKey(
  snapshot: SceneSnapshot | null | undefined,
): string {
  return snapshot
    ? JSON.stringify([
        snapshot.session,
        snapshot.identity,
        snapshot.videoStream,
        snapshot.analysisVersion,
        snapshot.revision,
        snapshot.coverage,
      ])
    : '';
}

export function sceneEvidence(snapshot: SceneSnapshot): string {
  switch (snapshot.coverage) {
    case 'noMedia':
      return 'No video attached';
    case 'unavailable':
      return 'No scene scan available';
    case 'pending':
      return 'Awaiting Quick results';
    case 'quickUnsupported':
      return 'Quick analysis unsupported';
    case 'quickEmpty':
      return 'Quick found no cuts';
    case 'manual':
      return 'Manual scene changes';
    case 'quick':
      return 'Quick results';
    case 'complete':
      return 'Completed Standard scan';
    case 'reduced':
      return 'Completed Reduced scan';
  }
}

export function provisionalScenes(
  coverage: TimingFixView['coverage'] | undefined,
): boolean {
  return coverage === 'partial' || coverage === 'unavailable';
}
export function sceneCoverage(
  coverage: TimingFixView['coverage'] | undefined,
  snapshot?: SceneSnapshot | null,
): string {
  switch (coverage) {
    case 'checked':
      return 'Scene buffers checked against the completed Standard scan. Visual detection is heuristic and can miss cuts.';
    case 'reduced':
      return 'Scene buffers checked against the completed Reduced scan. Reduced detection can miss cuts; review proposed timings against the video.';
    case 'partial':
      return `${snapshot ? sceneEvidence(snapshot) : 'Incomplete scene scan'} · provisional. Only known cuts are checked.`;
    case 'unavailable':
      return 'No scene scan available · provisional. Scene buffers have no known cuts to check.';
    case 'noMedia':
      return 'No video is attached. Shot-change checks are unavailable.';
    case 'notRequired':
      return 'Scene checks are disabled because both scene buffers are zero.';
    default:
      return 'Scene coverage has not yet been checked.';
  }
}
export function rate(value: QualityMetric['data']['cps']): string {
  return value.status === 'finite' && value.value !== null
    ? value.value.toFixed(1)
    : '—';
}
export function rateReason(value: QualityMetric['data']['cps']): string {
  if (value.status === 'finite') return '';
  return {
    empty_text: 'empty text',
    invalid_duration: 'invalid duration',
    reading_allowance: 'duration does not exceed the 500 ms reading allowance',
  }[value.reason];
}
export function rating(value: QualityMetric['data']['rating']): string {
  return value?.replaceAll('_', ' ') ?? 'unavailable';
}

// Reports retain their precise source-counting policy. Main UI wording uses
// characters; Settings explains how the active profile counts them.
export function qualityText(value: string): string {
  return value.replaceAll('UTF-16 units', 'characters');
}
