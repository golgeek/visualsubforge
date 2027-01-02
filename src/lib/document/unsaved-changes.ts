import { stlLive } from '../authoring/stl-live.svelte';
import { interfaceText } from '../i18n/interface.svelte';
import { getQualitySettings, type TimingSettings } from '../client';
import type { Workspace } from '../workspace/workspace.svelte';
import type { DocumentSession } from './document-session.svelte';
import type { WorkspaceDecision } from '../dialogs/workspace-decision.svelte';
export type UnsavedChoice = 'save' | 'saveSubtitles' | 'discard' | 'cancel';
export type ReplacementScope = 'media' | 'replace' | 'quit';
export type UnsavedScope = {
  review: boolean;
  release: boolean;
  studio: boolean;
  bindsStudioText: boolean;
  markers: boolean;
  mediaOnly: boolean;
  unsent: number;
  unsentOnly: boolean;
};
export type UnsavedDecision =
  'continue' | 'discard' | 'cancel' | { save: () => Promise<boolean> };

/** Saving and the unsaved-changes guard; callers supply the relevant project save. */
export class UnsavedChanges {
  private alive = true;
  constructor(
    private workspace: Workspace,
    private subtitles: DocumentSession,
    private decision: WorkspaceDecision<UnsavedChoice, UnsavedScope>,
    private show: () => void,
    private restoreTiming: (timing: TimingSettings) => void,
    private countUnsent: () => number,
    private recipe: {
      dirty(): boolean;
      bindsStudioText(): boolean;
      discard(): void;
      saveSubtitles(): Promise<boolean>;
    },
  ) {}
  private saveSubtitles = async () => {
    const saved = await this.recipe.saveSubtitles();
    if (saved)
      this.workspace.notice = interfaceText().t('project:subtitleSuccess');
    return saved;
  };
  decide = async (
    saveContext: () => Promise<boolean>,
    review = false,
    markers = false,
    scope: ReplacementScope = 'replace',
  ): Promise<UnsavedDecision> => {
    if (!this.alive) return 'cancel';
    const mediaOnly = scope === 'media';
    const unsent = mediaOnly ? 0 : this.countUnsent();
    const studio = stlLive.changed(this.subtitles, this.subtitles.snapshot);
    const bindsStudioText = this.recipe.bindsStudioText();
    const hasChanges =
      studio ||
      review ||
      markers ||
      this.subtitles.snapshot.dirty ||
      this.subtitles.dirty ||
      this.subtitles.snapshot.projectRulesDirty ||
      this.subtitles.snapshot.groupsDirty ||
      this.subtitles.snapshot.translation?.dirty ||
      this.subtitles.snapshot.review?.dirty;
    const release = this.recipe.dirty();
    if (!unsent && !hasChanges && (!release || scope === 'quit'))
      return 'continue';
    // Capture what Discard means before asking. The project can survive a
    // subtitle switch, so its rules must actually return to the saved baseline.
    const rules = this.subtitles.snapshot.projectRulesDirty
      ? await getQualitySettings()
      : null;
    if (!this.alive) return 'cancel';
    const choice = await this.decision.ask(() => {
      this.decision.payload = {
        review,
        release,
        studio,
        bindsStudioText,
        markers,
        mediaOnly,
        unsent,
        unsentOnly: !hasChanges && !release,
      };
      this.show();
    });
    if (!this.alive) return 'cancel';
    if (choice === 'saveSubtitles') {
      if (bindsStudioText) return 'cancel';
      await this.saveSubtitles();
      return 'cancel'; // Saving subtitles alone never authorizes replacement or quit.
    }
    if (choice === 'discard' && rules?.savedProjectRules) {
      const { profile, timing } = rules.savedProjectRules;
      if (
        !(await this.subtitles.applyProjectRules(
          rules.current.epoch,
          profile,
          timing,
        ))
      )
        return 'cancel';
      this.restoreTiming(timing);
    }
    if (choice === 'discard' && release) this.recipe.discard();
    if (choice === 'discard' && studio)
      stlLive.discard(this.subtitles, this.subtitles.snapshot);
    if (choice !== 'save') return choice;
    const project =
      scope === 'quit' ||
      bindsStudioText ||
      release ||
      studio ||
      review ||
      markers ||
      this.subtitles.snapshot.projectRulesDirty ||
      this.subtitles.snapshot.groupsDirty ||
      this.subtitles.snapshot.translation?.dirty ||
      this.subtitles.snapshot.review?.dirty;
    return { save: project ? saveContext : this.saveSubtitles };
  };
  protect = async (
    saveContext: () => Promise<boolean>,
    onDiscard?: () => void,
    markers = false,
    scope: ReplacementScope = 'replace',
  ): Promise<boolean> => {
    const decision = await this.decide(saveContext, false, markers, scope);
    if (decision === 'discard') onDiscard?.();
    return typeof decision === 'object'
      ? decision.save()
      : decision !== 'cancel';
  };
  dispose() {
    this.alive = false;
  }
}
