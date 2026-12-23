import type { QualityView } from '../client';
import { english } from '../i18n/language.ts';
import { qualityText } from './quality-display.ts';
type Finding = QualityView['findings'][number];

// The comparison belongs to the report, even while a new check is pending.
// Older reports and unsupported rules retain the original diagnostics.
export function expectedText(
  finding: Finding,
  text = english,
  compact = false,
) {
  const t = text.getFixedT(null, 'findings');
  const limit = finding.expectation;
  if (limit) {
    switch (limit.kind) {
      case 'language':
        switch (finding.rule) {
          case 'spelling':
            return t('reviewSpelling');
          case 'capitalization':
            return t('reviewCapitalization');
          case 'typography':
            return t('reviewTypography');
          case 'dialogue_marker':
            return t('reviewDialogue');
          case 'language_coverage':
            return t('reviewLanguage');
        }
        break;
      case 'scene':
        return t('sceneWindow', {
          left: limit.value.leftMs,
          right: limit.value.rightMs,
        });
      case 'reviewText':
      case 'nonempty':
      case 'disjoint':
      case 'finiteCps':
      case 'finiteRs':
        return t(limit.kind);
      case 'minimumMs':
      case 'maximumMs':
        return t(limit.kind, { value: limit.value });
      case 'maximumLines':
      case 'maximumCharacters':
      case 'preferredCharacters':
        return t(limit.kind, { count: limit.value });
      case 'minimumRs':
      case 'minimumCps':
        return t(compact ? 'atLeast' : limit.kind, { value: limit.value });
      case 'maximumCps':
        return t(compact ? 'atMost' : limit.kind, { value: limit.value });
      case 'belowRs':
        return t(compact ? 'below' : limit.kind, { value: limit.value });
    }
  }
  const original = qualityText(finding.expected);
  return compact ? original.replace(/ (CPS|RS)$/, '').toLowerCase() : original;
}

export function manualText(finding: Finding, text = english) {
  const reason = finding.language?.manualReason;
  // The live checker only blocks a correction across a protected source range.
  return reason && finding.expectation?.kind === 'language'
    ? text.t('findings:protectedText')
    : reason;
}

export function explanationText(finding: Finding, text = english) {
  if (finding.expectation?.kind === 'language') {
    const advice = finding.expectation.value;
    const t = text.getFixedT(null, 'findings');
    switch (advice.kind) {
      case 'skippedWords':
        return t('skippedWords', { count: advice.value });
      case 'markup': {
        const key = `markup_${advice.value}` as const;
        return text.exists(`findings:${key}`)
          ? t(key)
          : qualityText(finding.explanation);
      }
      case 'spelling':
      case 'capitalization':
      case 'apostrophe':
      case 'ellipsis':
      case 'replaceSpace':
      case 'insertSpace':
      case 'removeSpaces':
      case 'dialogueMarker':
      case 'oversizedCue':
        return t(`advice_${advice.kind}`);
    }
    return qualityText(finding.explanation);
  }
  if (finding.expectation) {
    switch (finding.rule) {
      case 'scene_start':
      case 'scene_end': {
        if (finding.expectation.kind !== 'scene') break;
        const { timecodes, cutCount, provisional } = finding.expectation.value;
        const first = timecodes[0];
        const last = timecodes.at(-1);
        if (!first || !last) break;
        const t = text.getFixedT(null, 'findings');
        const edge = finding.rule === 'scene_start' ? 'Start' : 'End';
        const evidence =
          cutCount === 1
            ? t(`cut${edge}`, { time: first })
            : cutCount > timecodes.length
              ? t(`chain${edge}`, { total: cutCount, first, last })
              : t(`merged${edge}`, {
                  times: new Intl.ListFormat(text.language).format(timecodes),
                });
        return (
          evidence + ' ' + t(provisional ? 'provisionalCuts' : 'checkedCuts')
        );
      }
      case 'line_length':
        return text.t(
          finding.expectation.kind === 'preferredCharacters'
            ? 'findings:why_preferred'
            : 'findings:why_line_length',
        );
      case 'text_coverage':
      case 'empty':
      case 'duration_short':
      case 'duration_long':
      case 'cps_low':
      case 'cps_high':
      case 'rs_low':
      case 'rs_high':
      case 'speed_unavailable':
      case 'line_count':
      case 'overlap':
      case 'gap':
        return text.t(`findings:why_${finding.rule}`);
    }
  }
  return qualityText(finding.explanation);
}
