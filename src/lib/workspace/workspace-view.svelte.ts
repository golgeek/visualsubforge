import { TimingReviewSelection } from '../timing/timing-review-selection.svelte';
export type TimingKind = 'gap' | 'scene' | 'duration' | 'all' | 'batch';
/** Only workspace panel visibility and its existing open/close rules. */
export class WorkspaceView {
  translationOpen = $state(false);
  private reviewBeforeTranslation = false;
  problemsOpen = $state(false);
  diagnostics = $state(false);
  reviewBusy = $state(false);
  reviewTab = $state<'issues' | 'shift' | 'statistics' | 'changes'>('issues');
  reviewingFixes = $state(false);
  fixScope = $state<'all' | 'selected' | 'filtered' | 'current'>('all');
  returnCue: { id: number | null; generation: number } | null = null;
  get repairOpen() {
    return (
      this.problemsOpen && (this.reviewingFixes || this.reviewTab === 'shift')
    );
  }
  families = $state({ gaps: true, speed: true, shots: true });
  timingSelection = $state.raw(new TimingReviewSelection());
  policyOpen = $state(false);
  openTiming(
    kind: TimingKind,
    cue: { id: number | null; generation: number },
    currentCue: boolean,
  ) {
    if (this.reviewBusy) return;
    if (kind === 'batch') {
      this.openReview('shift');
      return;
    }
    if (!this.reviewingFixes) this.returnCue = cue;
    this.openReview('issues');
    this.reviewingFixes = true;
    this.fixScope = currentCue ? 'current' : 'all';
    this.families = {
      gaps: kind === 'all' || kind === 'gap',
      speed: kind === 'all' || kind === 'duration',
      shots: kind === 'all' || kind === 'scene',
    };
  }
  openReview(tab: 'issues' | 'shift' | 'statistics' | 'changes') {
    if (this.reviewBusy) return;
    this.reviewingFixes = false;
    this.reviewTab = tab;
    this.translationOpen = false;
    this.problemsOpen = true;
  }
  toggleProblems() {
    if (this.reviewBusy) return;
    if (
      this.problemsOpen &&
      (this.reviewTab !== 'issues' || this.reviewingFixes)
    ) {
      this.reviewingFixes = false;
      this.reviewTab = 'issues';
      return;
    }
    this.reviewTab = 'issues';
    this.problemsOpen = !this.problemsOpen;
    if (this.problemsOpen) this.translationOpen = false;
  }
  closeProblems() {
    if (this.reviewBusy) return;
    this.problemsOpen = false;
    this.reviewingFixes = false;
  }
  toggleTranslation() {
    if (this.reviewBusy) return;
    this.translationOpen = !this.translationOpen;
    if (this.translationOpen) {
      this.reviewBeforeTranslation = this.problemsOpen;
      this.problemsOpen = false;
    } else {
      this.problemsOpen = this.reviewBeforeTranslation;
      this.reviewBeforeTranslation = false;
    }
  }
  revealProblems() {
    this.reviewingFixes = false;
    this.reviewTab = 'issues';
    // Statistics navigation preserves the existing translation-panel visibility.
    this.problemsOpen = true;
  }
}
