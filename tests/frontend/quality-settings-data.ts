import type { QualitySettingsData } from '../../src/lib/client';

export function qualitySettingsData(
  current: QualitySettingsData['current'],
  builtins: QualitySettingsData['builtins'],
  defaults?: QualitySettingsData['defaults'],
): QualitySettingsData {
  return {
    current,
    builtins,
    projectOwned: defaults !== undefined,
    defaults: defaults ?? { profile: current.profile, timing: current.timing },
  };
}
