import type { CueFixesView, QualityRule, QualityView } from '../client';
import { countLabel } from '../ui/count-label.ts';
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

export function measurement(finding: Finding) {
  if (finding.language) return `“${finding.language.word}”`;
  if (finding.measured === null) return 'Unavailable';
  const value = Number(finding.measured.toFixed(3));
  switch (finding.rule) {
    case 'cps_high':
    case 'cps_low':
      return `${value} characters/s`;
    case 'rs_high':
    case 'rs_low':
      return `Reading speed ${value}`;
    case 'line_length':
    case 'empty':
      return countLabel(value, 'character');
    case 'line_count':
      return countLabel(value, 'line');
    case 'scene_start':
      return `Start ${value} ms`;
    case 'scene_end':
      return `End ${value} ms`;
    case 'overlap':
      return `${Math.abs(value)} ms overlap`;
    default:
      return `${value} ms`;
  }
}

function nextStep({ rule, findings }: Issue) {
  const manual = findings[0]?.language?.manualReason;
  if (manual) return manual;
  switch (rule) {
    case 'cps_high':
    case 'rs_high':
      return 'Shorten text or add time.';
    case 'cps_low':
    case 'rs_low':
    case 'duration_long':
      return 'Shorten the cue.';
    case 'duration_short':
    case 'speed_unavailable':
      return 'Extend the cue.';
    case 'empty':
      return 'Enter subtitle text or delete the cue.';
    case 'line_count':
      return 'Join lines or shorten the text.';
    case 'line_length':
      return 'Reflow or shorten the text.';
    case 'gap':
    case 'overlap':
      return 'Move the facing edges apart.';
    case 'scene_start':
    case 'scene_end':
      return 'Move to a buffer edge.';
    case 'spelling':
      return 'Choose a suggestion or edit the word.';
    default:
      return 'Review the text in Issues.';
  }
}

export function issueDetail(issue: Issue) {
  if (issue.rule === 'language_coverage')
    return issue.findings[0]?.explanation ?? 'Review manually.';
  return [
    ...issue.findings.map((finding) => {
      const expected = qualityText(finding.expected);
      const measured = measurement(finding);
      if (finding.rule.startsWith('cps_') || finding.rule.startsWith('rs_')) {
        // Keep Rust's inclusive/exclusive wording, omit the repeated unit.
        const limit = expected.replace(/ (CPS|RS)$/, '').toLowerCase();
        return `${measured} (${limit})`;
      }
      return `${measured} · ${expected}`;
    }),
    nextStep(issue),
  ].join(' · ');
}

export function reviewLabel(rule: QualityRule) {
  if (timingFamily(rule) === 'scene') return 'Snap to shot change…';
  if (timingFamily(rule)) return 'Review timing…';
  if (rule === 'line_length' || rule === 'line_count') return 'Review reflow…';
  return 'Show in Issues…';
}

export function fixSummary(plan: CueFixesView) {
  const changes: string[] = [];
  if (plan.reflowed) changes.push('Reflow');
  // Show both deltas together before longer language and remainder counts.
  if (plan.startDeltaMs && plan.endDeltaMs) {
    const shift = (ms: number) => `${ms > 0 ? '+' : '−'}${Math.abs(ms)} ms`;
    changes.push(
      `Start ${shift(plan.startDeltaMs)}, End ${shift(plan.endDeltaMs)}`,
    );
  } else if (plan.startDeltaMs || plan.endDeltaMs) {
    const edge = plan.startDeltaMs ? 'Start' : 'End';
    const delta = plan.startDeltaMs || plan.endDeltaMs;
    changes.push(
      `${edge} ${Math.abs(delta)} ms ${delta > 0 ? 'later' : 'earlier'}`,
    );
  }
  if (plan.languageCorrections)
    changes.push(countLabel(plan.languageCorrections, 'language correction'));
  return [
    plan.provisional ? 'Provisional timing' : '',
    changes.join(' + '),
    plan.remaining ? `${plan.remaining} left to review` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
