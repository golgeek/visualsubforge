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
export const builtinProfileNames = [
  {
    hash: 'b3142b9ca7fcc4bfe20675eb0fb344f252adec1847deae31349c8fde9a18d2ba',
    id: 'vsf-default',
    name: 'VSF authoring defaults',
    revision: 1,
  },
  {
    hash: '556fd73918175df92d816e1e3d2d59b813491f47f218a4028c970997fd2a2004',
    id: 'sw2-uk-fr-subset',
    name: 'SW2 UK FR — VSS pack subset',
    revision: 1,
  },
  {
    hash: 'f0860f7b703636cc4018e8b9e278965f4d1495fdc739986d78cc9c60a15cec85',
    id: 'sw2-uk-en-subset',
    name: 'SW2 UK EN — VSS pack subset',
    revision: 1,
  },
  {
    hash: 'fd95c4b8a86b6a25b738a3e12a0fad1c1553f44fc003da222f4cf9bee822828f',
    id: 'sw2-us-fr-subset',
    name: 'SW2 US FR — VSS pack subset',
    revision: 1,
  },
  {
    hash: '5dce2a185ebb39ae52bd4d7f4aa96c13010128c3474d35c86af5681179248b33',
    id: 'sw2-us-en-subset',
    name: 'SW2 US EN — VSS pack subset',
    revision: 1,
  },
  {
    hash: 'cbe5fa5843789476a494abb2a9e5224715e816020cceba3302e60645c6485056',
    id: 'sw3-uk-fr-subset',
    name: 'SW3 UK FR — VSS pack subset',
    revision: 1,
  },
  {
    hash: 'dedd1cb68ae8fa39ffd1bf77ffccb2c30e3179c5a9940a22da03c2ffa6644c01',
    id: 'sw3-uk-en-subset',
    name: 'SW3 UK EN — VSS pack subset',
    revision: 1,
  },
  {
    hash: 'cfdcef89c92267df7022a87828fc7192550d64701ccea9f72755a2793615684c',
    id: 'sw3-us-fr-subset',
    name: 'SW3 US FR — VSS pack subset',
    revision: 1,
  },
  {
    hash: '52312e07a073bf9fd0348c215faa52b53b42cb0c72526f6992e7d1d1b6ae1040',
    id: 'sw3-us-en-subset',
    name: 'SW3 US EN — VSS pack subset',
    revision: 1,
  },
  {
    hash: '1c6ea0fba89ab8901605735b7cec0f5089f8721af543a95fa18aa771011c1ecc',
    id: 'sw4-uk-fr-subset',
    name: 'SW4 UK FR — VSS pack subset',
    revision: 1,
  },
  {
    hash: '416aa410d39939e64af39b86d397c3a86d7265df8ac11bb0c305fec8857cff09',
    id: 'sw4-uk-en-subset',
    name: 'SW4 UK EN — VSS pack subset',
    revision: 1,
  },
  {
    hash: 'db851f0d5289d8188bbef056451fa699363d34d05ccb08ab49d28bceff1ff26c',
    id: 'sw4-us-fr-subset',
    name: 'SW4 US FR — VSS pack subset',
    revision: 1,
  },
  {
    hash: '445d671be5f88651b3123e07f3041abbdb9c9766985bcd0cb62ba91c643a525e',
    id: 'sw4-us-en-subset',
    name: 'SW4 US EN — VSS pack subset',
    revision: 1,
  },
] as const;
