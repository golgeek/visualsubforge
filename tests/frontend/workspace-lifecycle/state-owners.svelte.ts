import { WorkspacePreferences } from '../../../src/lib/settings/workspace-preferences.svelte';
import { WorkspaceView } from '../../../src/lib/workspace/workspace-view.svelte';
import { WorkspaceDecision } from '../../../src/lib/dialogs/workspace-decision.svelte';
import { defaultPreferences } from '../../../src/lib/client';

export async function stateOwnerCases(passed: (message: string) => void) {
  const assert = (condition: unknown, message: string) => {
    if (!condition) throw new Error(message);
  };
  const preferences = new WorkspacePreferences();
  assert(
    defaultPreferences.showQualityMetrics && preferences.showQualityMetrics,
    'Cue metrics start visible',
  );
  const saved = {
    ...defaultPreferences,
    showQualityMetrics: true,
    timing: { ...defaultPreferences.timing, cueGapMs: 123 },
  };
  preferences.initialize(saved);
  preferences.restoreTiming({ ...saved.timing, cueGapMs: 456 });
  assert(
    preferences.timingSettings.cueGapMs === 456 &&
      preferences.preferences.timing.cueGapMs === 123,
    'Project timing must not replace saved defaults',
  );
  assert(
    preferences.showQualityMetrics && preferences.qualityContext === 1,
    'Restoration invalidates quality without changing metrics visibility',
  );
  preferences.resetTiming();
  assert(
    preferences.timingSettings.cueGapMs === 123 &&
      preferences.qualityContext === 1,
    'Media replacement restores saved timing without a quality-context bump',
  );
  preferences.accept({ ...saved, showQualityMetrics: false }, false);
  assert(
    !preferences.showQualityMetrics && preferences.qualityContext === 1,
    'Display preferences update visibility and preserve the quality report',
  );
  saved.timing.cueGapMs = 999;
  assert(
    preferences.preferences.timing.cueGapMs === 123,
    'Saved timing must be copied from caller-owned input',
  );
  passed(
    'Preferences preserve saved defaults across project/media timing and settings acceptance',
  );

  const panels = new WorkspaceView();
  panels.translationOpen = true;
  panels.toggleProblems();
  assert(
    panels.problemsOpen && !panels.translationOpen,
    'Opening Problems hides Translation',
  );
  panels.toggleTranslation();
  assert(
    panels.translationOpen && !panels.problemsOpen,
    'Opening Translation hides Review',
  );
  panels.toggleTranslation();
  assert(
    panels.problemsOpen && !panels.translationOpen,
    'Closing Translation restores Review',
  );
  panels.toggleTranslation();
  panels.revealProblems();
  assert(
    panels.problemsOpen && panels.translationOpen,
    'Statistics reveal preserves translation visibility',
  );
  panels.closeProblems();
  assert(!panels.problemsOpen, 'Closing Problems hides Review');
  passed('Panel owner preserves toggle, close and Statistics reveal policies');

  let finishHide!: () => void;
  let finishRestore!: () => void;
  const decision = new WorkspaceDecision<'yes' | 'cancel', string>(
    'cancel',
    {
      report: (error) => {
        throw error;
      },
    },
    {
      occlude: (hidden) =>
        new Promise<void>((resolve) => {
          if (hidden) finishHide = resolve;
          else finishRestore = resolve;
        }),
      afterRender: async () => {},
      remainingOcclusion: () => false,
      close: () => {},
    },
  );
  const opening = decision.show('captured issue');
  assert(
    decision.payload === null,
    'Payload must not show before native video hides',
  );
  finishHide();
  await opening;
  assert(
    decision.payload === 'captured issue',
    'Decision owns the presented issue',
  );
  let settled = false;
  const answer = decision.wait().then((value) => {
    settled = true;
    return value;
  });
  const closing = decision.answer('yes');
  await Promise.resolve();
  await Promise.resolve();
  assert(
    decision.payload === null && !settled,
    'Hide the payload before settling its answer',
  );
  finishRestore();
  await closing;
  assert(
    (await answer) === 'yes',
    'Settle only after remaining occlusion is restored',
  );
  decision.dispose();
  passed(
    'Decision payload shares hide-before-show and restore-before-answer ordering',
  );
}
