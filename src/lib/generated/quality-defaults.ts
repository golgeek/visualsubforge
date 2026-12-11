// Generated from Rust profiles; do not edit.
import type { QualityProfile } from '../client';
export const defaultQualityProfile = {
  version: 2,
  kind: 'quality',
  id: 'vsf-default',
  name: 'VSF authoring defaults',
  revision: 1,
  publisher: 'VisualSubForge',
  source: 'VSF quality contract v1; authoring aid, not a broadcaster standard',
  language: 'und',
  textAlgorithm: 'vss_utf16_v1',
  speedBasis: 'ordinary_v1',
  timing: {
    cueGapMs: 80,
    sceneBeforeMs: 130,
    sceneAfterMs: 130,
  },
  rules: {
    duration: {
      enabled: true,
      minimumMs: 800,
      maximumMs: 7000,
    },
    speed: {
      enabled: true,
      minimumRs: 5,
      maximumRsExclusive: 35,
      minimumCps: null,
      maximumCps: 20,
    },
    lines: {
      enabled: true,
      maximumLines: 2,
      singleLinePreferred: 40,
      maximumCharacters: 42,
    },
    gaps: true,
    empty: true,
  },
  limitations: [],
} satisfies QualityProfile;
