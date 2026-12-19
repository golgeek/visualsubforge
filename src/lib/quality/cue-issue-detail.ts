import type { CueFixesView, QualityRule, QualityView } from '../client';
import { english } from '../i18n/language.ts';
import { qualityText, timingFamily } from './quality-display.ts';

type Finding = QualityView['findings'][number];
type Issue = NonNullable<QualityView['selectedIssues']>['issues'][number];

// The checker groups CPS and RS in the same direction. Keep that identity
// even when only one of the two measurements survives the next check.
export function issueKey(issue: Issue) {
  const first = issue.findings[0];
  return JSON.stringify([
    issue.rule,
    first?.cueId,
    first?.relatedCueId,
    // Earlier corrections can move a word without changing the finding.
    first?.language?.word,
  ]);
}

export function measurement(finding: Finding, text = english) {
  const t = text.getFixedT(null, 'issues');
  if (finding.language)
    return text.t('findings:quoted', { word: finding.language.word });
  if (finding.measured === null) return t('noMeasure');
  const value = Number(finding.measured.toFixed(3));
  switch (finding.rule) {
    case 'cps_high':
    case 'cps_low':
      return t('cpsRate', { value });
    case 'rs_high':
    case 'rs_low':
      return t('rsRate', { value });
    case 'line_length':
    case 'empty':
      return t('character', { count: value });
    case 'line_count':
      return t('line', { count: value });
    case 'scene_start':
      return t('startMs', { value });
    case 'scene_end':
      return t('endMs', { value });
    case 'overlap':
      return t('overlapMs', { value: Math.abs(value) });
    default:
      return t('ms', { value });
  }
}

function nextStep({ rule, findings }: Issue, text = english) {
  const t = text.getFixedT(null, 'issues');
  const manual = findings[0]?.language?.manualReason;
  if (manual) return manual;
  switch (rule) {
    case 'cps_high':
    case 'rs_high':
      return t('shortenText');
    case 'cps_low':
    case 'rs_low':
    case 'duration_long':
      return t('shortenCue');
    case 'duration_short':
    case 'speed_unavailable':
      return t('extend');
    case 'empty':
      return t('enterText');
    case 'line_count':
      return t('joinLines');
    case 'line_length':
      return t('reflowText');
    case 'gap':
    case 'overlap':
      return t('separate');
    case 'scene_start':
    case 'scene_end':
      return t('buffer');
    case 'spelling':
      return t('suggest');
    default:
      return t('reviewText');
  }
}

export function issueDetail(issue: Issue, text = english) {
  const t = text.getFixedT(null, 'issues');
  if (issue.rule === 'language_coverage')
    return issue.findings[0]?.explanation ?? t('manual') + '.';
  return [
    ...issue.findings.map((finding) => {
      const expected = qualityText(finding.expected);
      const measured = measurement(finding, text);
      if (finding.rule.startsWith('cps_') || finding.rule.startsWith('rs_')) {
        // Keep Rust's inclusive/exclusive wording, omit the repeated unit.
        const limit = expected.replace(/ (CPS|RS)$/, '').toLowerCase();
        return `${measured} (${limit})`;
      }
      return `${measured} · ${expected}`;
    }),
    nextStep(issue, text),
  ].join(' · ');
}

export function reviewLabel(rule: QualityRule, text = english) {
  const t = text.getFixedT(null, 'issues');
  if (timingFamily(rule) === 'scene') return t('snap');
  if (timingFamily(rule)) return t('reviewTiming');
  if (rule === 'line_length' || rule === 'line_count') return t('reviewReflow');
  return t('showIssues');
}

export function fixSummary(plan: CueFixesView, text = english) {
  const t = text.getFixedT(null, 'issues');
  const changes: string[] = [];
  if (plan.reflowed) changes.push(t('reflow'));
  // Show both deltas together before longer language and remainder counts.
  if (plan.startDeltaMs && plan.endDeltaMs) {
    const shift = (ms: number) => `${ms > 0 ? '+' : '−'}${Math.abs(ms)} ms`;
    changes.push(
      t('shift', {
        start: shift(plan.startDeltaMs),
        end: shift(plan.endDeltaMs),
      }),
    );
  } else if (plan.startDeltaMs || plan.endDeltaMs) {
    const delta = plan.startDeltaMs || plan.endDeltaMs;
    changes.push(
      t(
        plan.startDeltaMs
          ? delta > 0
            ? 'startLater'
            : 'startEarlier'
          : delta > 0
            ? 'endLater'
            : 'endEarlier',
        { value: Math.abs(delta) },
      ),
    );
  }
  if (plan.languageCorrections)
    changes.push(t('correction', { count: plan.languageCorrections }));
  return [
    plan.provisional ? t('provisionalTiming') : '',
    changes.join(' + '),
    plan.remaining ? t('remaining', { value: plan.remaining }) : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
