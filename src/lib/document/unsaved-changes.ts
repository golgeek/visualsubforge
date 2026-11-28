import { getQualitySettings, type TimingSettings } from '../client';
import type { Workspace } from '../workspace/workspace.svelte';
import type { DocumentSession } from './document-session.svelte';
import type { WorkspaceDecision } from '../dialogs/workspace-decision.svelte';
export type UnsavedDecision =
  'continue' | 'discard' | 'cancel' | { save: () => Promise<boolean> };

/** Saving and the unsaved-changes guard; callers supply the relevant project save. */
export class UnsavedChanges {
  private alive = true;
  constructor(
    private workspace: Workspace,
    private subtitles: DocumentSession,
    private decision: WorkspaceDecision<
      'save' | 'discard' | 'cancel',
      'review'
    >,
    private show: () => void,
    private restoreTiming: (timing: TimingSettings) => void,
  ) {}
  save = async (as: boolean) => {
    const saved = await this.subtitles.save(as);
    if (saved) this.workspace.notice = 'Subtitles saved';
    return saved;
  };
  decide = async (
    saveContext: () => Promise<boolean>,
    review = false,
  ): Promise<UnsavedDecision> => {
    if (!this.alive) return 'cancel';
    if (
      !review &&
      !this.subtitles.snapshot.dirty &&
      !this.subtitles.dirty &&
      !this.subtitles.snapshot.projectRulesDirty &&
      !this.subtitles.snapshot.translation?.dirty &&
      !this.subtitles.snapshot.review?.dirty
    )
      return 'continue';
    // Capture what Discard means before asking. The project can survive a
    // subtitle switch, so its rules must actually return to the saved baseline.
    const rules = this.subtitles.snapshot.projectRulesDirty
      ? await getQualitySettings()
      : null;
    if (!this.alive) return 'cancel';
    const choice = await this.decision.ask(() => {
      if (review) this.decision.payload = 'review';
      this.show();
    });
    if (!this.alive) return 'cancel';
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
    if (choice !== 'save') return choice;
    const project =
      review ||
      this.subtitles.snapshot.projectRulesDirty ||
      this.subtitles.snapshot.translation?.dirty ||
      this.subtitles.snapshot.review?.dirty;
    return { save: project ? saveContext : () => this.save(false) };
  };
  protect = async (
    saveContext: () => Promise<boolean>,
    onDiscard?: () => void,
  ): Promise<boolean> => {
    const decision = await this.decide(saveContext);
    if (decision === 'discard') onDiscard?.();
    return typeof decision === 'object'
      ? decision.save()
      : decision !== 'cancel';
  };
  dispose() {
    this.alive = false;
  }
}
