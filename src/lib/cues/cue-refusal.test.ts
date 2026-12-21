import { catalogs } from '../i18n/catalogs.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createTranslator } from '../i18n/language.ts';
import { cueRefusal } from './cue-refusal.ts';
import type { vsf_application_subtitle_operations_CueProblem as Problem } from '../generated/ipc';

test('cue availability uses typed reasons, never matching the diagnostic', () => {
  const detail = 'Cues 1 and 10 are not adjacent';
  const cases = {
    short: { step: 10 },
    nonAdjacent: { first: 3, second: 7 },
    namedWebVtt: {},
    eventEffects: {},
    largeCue: {},
    webVttMarkup: {},
    timedMarkup: {},
    positioning: {},
    emptySpeaker: {},
    twoSpeakers: {},
    metadata: {},
    crossTag: {},
    largeMerge: {},
    missingCue: {},
    other: {},
  } satisfies Record<Problem['kind'], unknown>;
  for (const language of Object.keys(catalogs)) {
    const text = createTranslator(language);
    const t = text.getFixedT(null, 'cueMenu');
    for (const kind of Object.keys(cases) as Problem['kind'][]) {
      const args = cases[kind];
      const failure = cueRefusal({ problem: { kind, ...args }, detail }, text);
      const key =
        kind === 'other'
          ? 'operationFailed'
          : kind === 'missingCue'
            ? 'gone'
            : kind;
      assert.equal(failure.message, t(key, args));
      assert.equal(failure.detail, detail);
      assert.doesNotMatch(failure.message, /\{\{|cueMenu:/);
    }
    for (const problem of [
      { kind: 'gone' },
      { kind: 'short', step: '{{step}}' },
      { kind: 'nonAdjacent', first: 1 },
      null,
    ]) {
      assert.equal(cueRefusal({ problem }, text).message, t('operationFailed'));
    }
    assert.equal(cueRefusal(detail, text).message, t('operationFailed'));
  }
});
