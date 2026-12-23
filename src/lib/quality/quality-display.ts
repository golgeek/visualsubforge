import { english } from '../i18n/language.ts';
import type {
  QualityMetric,
  QualityRule,
  SceneSnapshot,
  TimingFixView,
} from '../client';
export function cueIssueLabel(rule: QualityRule, text = english) {
  if (rule === 'rs_high') return text.t('issues:fast');
  if (rule === 'rs_low') return text.t('issues:slow');
  return text.t(`issues:${rule}`);
}
const ruleIds: QualityRule[] = [
  'empty',
  'duration_short',
  'duration_long',
  'cps_low',
  'cps_high',
  'rs_low',
  'rs_high',
  'speed_unavailable',
  'line_count',
  'line_length',
  'overlap',
  'gap',
  'scene_start',
  'scene_end',
  'spelling',
  'typography',
  'capitalization',
  'dialogue_marker',
  'language_coverage',
  'text_coverage',
];
export const qualityRules = ruleIds.map((id) => ({
  id,
  label: english.t(`issues:${id}`),
}));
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

export function sceneEvidence(snapshot: SceneSnapshot, text = english): string {
  return text.t(`scenes:${snapshot.coverage}`);
}

export function provisionalScenes(
  coverage: TimingFixView['coverage'] | undefined,
): boolean {
  return coverage === 'partial' || coverage === 'unavailable';
}
export function sceneCoverage(
  coverage: TimingFixView['coverage'] | undefined,
  snapshot?: SceneSnapshot | null,
  text = english,
): string {
  switch (coverage) {
    case 'checked':
      return text.t('issues:checked');
    case 'reduced':
      return text.t('issues:reduced');
    case 'partial':
      return text.t('issues:partial', {
        scan: snapshot
          ? sceneEvidence(snapshot, text)
          : text.t('issues:incomplete'),
      });
    case 'unavailable':
      return text.t('issues:noScan');
    case 'noMedia':
      return text.t('issues:noMedia');
    case 'notRequired':
      return text.t('issues:notRequired');
    default:
      return text.t('issues:unknown');
  }
}
export function rate(value: QualityMetric['data']['cps']): string {
  return value.status === 'finite' && value.value !== null
    ? value.value.toFixed(1)
    : '—';
}
export function rateReason(
  value: QualityMetric['data']['cps'],
  text = english,
): string {
  if (value.status === 'finite') return '';
  return text.t(`measurements:${value.reason}`);
}
export function rating(
  value: QualityMetric['data']['rating'],
  text = english,
): string {
  return text.t(`measurements:${value ?? 'unavailable'}`);
}

// Reports retain their precise source-counting policy. Main UI wording uses
// characters; Settings explains how the active profile counts them.
export function qualityText(value: string): string {
  return value.replaceAll('UTF-16 units', 'characters');
}
