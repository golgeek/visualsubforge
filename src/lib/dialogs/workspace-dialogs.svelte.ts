import { interfaceText } from '../i18n/interface.svelte';
import { pluginTrigger, type PluginTrigger } from '../authoring/plugin-trigger';
import type { PluginAction } from '../authoring/plugin-actions';
import { tick } from 'svelte';
import type { FindMatch } from '../authoring/find-results';
import { captureFocus } from './capture-focus';
import { orderedGroupIds } from '../cues/cue-operations';
import type { ShiftTarget } from '../timing/batch-timing';
import { getQualitySettings } from '../client';
import type {
  QualityProfile,
  TimingSettings,
  Preferences,
  TextOperation,
  DocumentSnapshot,
} from '../client';
import type {
  WorkspaceView,
  TimingKind,
} from '../workspace/workspace-view.svelte';
import type { WorkspacePreferences } from '../settings/workspace-preferences.svelte';
import type { TimelineView } from '../timeline/timeline-view.svelte';
import type { SelectionMode } from '../cues/cue-selection';
import type { Workspace } from '../workspace/workspace.svelte';
import type { WorkspaceModal, AuthoringModal } from './workspace-modal.svelte';
import type { DocumentSession } from '../document/document-session.svelte';
import type { QualitySession } from '../quality/quality-session.svelte';
import type { CueMenu } from '../cues/cue-menu.svelte';
interface Effects {
  integratedTiming: (kind: TimingKind) => void;
  pluginQuality: () => string;
  shiftMedia: () => { session: number; playhead: number | null };
  requestProblem: (id: string) => void;
  selectCue: (
    id: number,
    mode: SelectionMode,
    expected: DocumentSnapshot,
  ) => Promise<boolean>;
  suspendFollowing: () => void;
  hasCueList: () => boolean;
  hasTextEditor: () => boolean;
  selectText: (start: number, end: number) => void;
}
export class WorkspaceDialogsState {
  findInputs = $state({ query: '', caseSensitive: false });
  findFocus = $state(0);
  findMatch = $state.raw<FindMatch | null>(null);
  private findGeneration = $state<number | null>(null);
  private restoreFind: (() => void) | null = null;
  get finding() {
    return (
      this.findGeneration === this.subtitles.snapshot.generation &&
      this.effects.hasCueList()
    );
  }
  async closeFind() {
    this.findGeneration = null;
    const restore = this.restoreFind;
    this.restoreFind = null;
    await tick();
    if (this.alive && !this.finding) restore?.();
  }
  shiftTarget = $state.raw<ShiftTarget | null>(null);
  textOperation = $state<TextOperation>({
    kind: 'find',
    query: '',
    caseSensitive: false,
  });
  private alive = true;
  constructor(
    private workspace: Workspace,
    readonly modal: WorkspaceModal,
    private subtitles: DocumentSession,
    private quality: QualitySession,
    private cueMenu: CueMenu,
    private view: WorkspaceView,
    private preferences: WorkspacePreferences,
    private timeline: TimelineView,
    private effects: Effects,
  ) {}
  dispose() {
    this.alive = false;
  }

  async applyProjectRules(
    epoch: number,
    profile: QualityProfile,
    timing: TimingSettings,
  ) {
    if (this.subtitles.committing && !(await this.subtitles.waitForCommit()))
      return;
    try {
      if (!(await this.subtitles.applyProjectRules(epoch, profile, timing)))
        return;
    } catch (error) {
      // A lost IPC reply can follow acceptance. Refresh the unsaved-project
      // guard and effective timing before the user leaves the editor.
      await this.subtitles.command({ kind: 'status' });
      const data = await getQualitySettings();
      if (this.alive) this.preferences.restoreTiming(data.current.timing);
      throw error;
    }
    this.preferences.restoreTiming(timing);
    const text = interfaceText();
    this.workspace.notice = this.subtitles.snapshot.projectRulesDirty
      ? text.t('settings:rulesApplied', { save: text.t('workspace:save') })
      : text.t('settings:rulesMatch');
  }
  acceptSettings(value: Preferences, projectOwned: boolean) {
    if (!this.alive || this.modal.identity !== 'settings') return;
    this.preferences.accept(value, projectOwned);
    this.workspace.notice = interfaceText().t('settings:saved');
  }
  async closeSettings(policyUncertain: boolean) {
    if (!this.alive || this.modal.identity !== 'settings') return;
    if (policyUncertain) this.preferences.invalidateQuality();
    await this.modal.close();
  }

  async closeResync(accepted = false) {
    if (!this.alive || this.modal.identity !== 'resync') return;
    if (accepted) this.workspace.notice = interfaceText().t('resync:accepted');
    await this.modal.close();
  }

  async openStatistics() {
    if (
      !this.workspace.canAct ||
      !this.subtitles.snapshot.loaded ||
      this.cueMenu.context ||
      this.timeline.interacting
    )
      return;
    this.workspace.error = '';
    this.view.openReview('statistics');
  }

  pluginPreview = $state.raw<PluginTrigger | null>(null);
  async previewPlugin(action: PluginAction) {
    if (
      !this.alive ||
      !this.subtitles.snapshot.loaded ||
      this.timeline.interacting ||
      this.cueMenu.context
    )
      return;
    this.effects.suspendFollowing();
    this.pluginPreview = pluginTrigger(action, this.subtitles, () =>
      this.alive
        ? {
            ...this.effects.shiftMedia(),
            quality: this.effects.pluginQuality(),
          }
        : null,
    );
    if (
      this.modal.identity === 'commands' ||
      this.modal.identity === 'actionMenu'
    )
      this.modal.previewFromPalette();
    else await this.modal.open('plugins');
    if (this.modal.identity !== 'plugins') this.pluginPreview = null;
  }
  async openAuthoring(kind: AuthoringModal) {
    if (
      !this.workspace.canAct ||
      (kind === 'plugins'
        ? !this.subtitles.snapshot.loaded
        : kind === 'conversion'
          ? !this.subtitles.snapshot.loaded ||
            this.subtitles.snapshot.format?.name === 'vtt'
          : !this.subtitles.styled) ||
      this.timeline.interacting ||
      this.cueMenu.context
    )
      return;
    this.workspace.error = '';
    await this.modal.open(kind);
  }
  async openPluginCue(id: number) {
    await this.openAuthoringCue(id, 'plugins');
  }
  async openAuthoringCue(
    id: number,
    identity: 'plugins' | 'fonts' | 'conversion',
  ) {
    if (!this.alive || this.modal.identity !== identity || this.subtitles.dirty)
      return;
    const snapshot = this.subtitles.snapshot;
    await this.closeAuthoring();
    if (this.alive && !this.subtitles.dirty)
      await this.effects.selectCue(id, 'focus', snapshot);
  }
  async closeAuthoring(accepted = false, outputPath?: string) {
    if (!this.alive) return;
    if (outputPath)
      this.workspace.notice = interfaceText().t('conversion:receipt', {
        path: outputPath,
      });
    if (accepted) {
      const text = interfaceText();
      const undo = text.t('actions:undo');
      this.workspace.notice =
        this.modal.identity === 'plugins'
          ? text.t('plugins:appliedNotice', { undo })
          : this.modal.identity === 'fonts'
            ? text.t('fonts:appliedNotice', { undo })
            : text.t('styles:appliedNotice', { undo });
      this.quality.restart();
    }
    await this.modal.close();
    this.pluginPreview = null;
  }
  async openShift(contextIds?: number[]) {
    const doc = this.subtitles.snapshot;
    if (
      !this.workspace.canAct ||
      !doc.cues.length ||
      this.cueMenu.context ||
      this.timeline.interacting
    )
      return;
    this.workspace.error = '';
    this.effects.suspendFollowing();
    const ids =
      contextIds ??
      orderedGroupIds(
        [...this.subtitles.selectedIds],
        doc.cues,
        interfaceText(),
      );
    const target: ShiftTarget = {
      ...this.effects.shiftMedia(),
      generation: doc.generation,
      primary: this.subtitles.selected,
      ids,
      defaultScope:
        contextIds || ids.length > 1
          ? 'selected'
          : this.subtitles.selected !== null
            ? 'following'
            : 'all',
    };
    this.shiftTarget = target;
    await this.modal.open('shift');
    if (this.shiftTarget === target && this.modal.identity !== 'shift')
      this.shiftTarget = null;
  }

  async closeShift(accepted = false) {
    if (!this.alive || this.modal.identity !== 'shift') return;
    if (accepted) {
      this.workspace.notice = interfaceText().t('timing:accepted');
      this.quality.restart();
    }
    this.shiftTarget = null;
    await this.modal.close();
  }

  async openTimingReview(
    kind: TimingKind,
    currentCue = false,
    advanced = false,
  ) {
    if (
      !this.workspace.canAct ||
      !this.subtitles.snapshot.cues.length ||
      this.cueMenu.context ||
      this.timeline.interacting
    )
      return;
    this.workspace.error = '';
    this.effects.suspendFollowing();
    if (!advanced && !currentCue) {
      this.effects.integratedTiming(kind);
      this.view.openReview('issues');
      return;
    }
    this.view.openTiming(
      kind,
      {
        id: this.subtitles.selected,
        generation: this.subtitles.snapshot.generation,
      },
      currentCue,
    );
  }
  async openText(mode?: 'find' | 'replace' | TextOperation) {
    if (
      !this.workspace.canAct ||
      !this.subtitles.snapshot.cues.length ||
      this.cueMenu.context ||
      this.timeline.interacting
    )
      return;
    this.workspace.error = '';
    if (mode === 'find' && this.effects.hasCueList()) {
      if (!this.finding || !document.activeElement?.closest('.find-bar'))
        this.restoreFind = captureFocus();
      this.findGeneration = this.subtitles.snapshot.generation;
      this.findFocus++;
      return;
    }
    const old = this.textOperation;
    if (mode === 'find') {
      // A custom arrangement may have no cue list to host the bar.
      this.findGeneration = null;
      this.restoreFind = null;
      this.textOperation = { kind: 'find', ...this.findInputs };
    } else if (typeof mode === 'object') this.textOperation = mode;
    else if (mode === 'replace' || old.kind === 'replace')
      this.textOperation = {
        kind: 'replace',
        ...this.findInputs,
        replacement: old.kind === 'replace' ? old.replacement : '',
      };
    else if (old.kind !== 'joinLines' && old.kind !== 'reflow')
      this.textOperation = { kind: 'find', ...this.findInputs };
    await this.modal.open('text');
  }
  async closeText(operation: TextOperation, accepted = false) {
    if (!this.alive || this.modal.identity !== 'text') return;
    this.textOperation = operation;
    if (operation.kind === 'find' || operation.kind === 'replace') {
      this.findInputs.query = operation.query;
      this.findInputs.caseSensitive = operation.caseSensitive;
    }
    if (accepted) {
      this.workspace.notice = interfaceText().t('textTools:accepted');
      this.quality.restart();
    }
    await this.modal.close();
  }
  async navigateText(
    id: number,
    start: number,
    end: number,
    operation: TextOperation,
  ) {
    // The dialog resolves drafts before searching and checks capture identity
    // before navigation. Never apply an unexpected draft to leave a search row.
    if (this.subtitles.dirty || this.workspace.busy) return;
    const snapshot = this.subtitles.snapshot;
    await this.closeText(operation);
    if (
      !this.alive ||
      this.subtitles.dirty ||
      this.subtitles.snapshot !== snapshot
    )
      return;
    if (!(await this.effects.selectCue(id, 'replace', snapshot))) return;
    await tick();
    if (
      this.alive &&
      this.subtitles.snapshot === snapshot &&
      !this.subtitles.dirty &&
      this.subtitles.selected === id &&
      this.effects.hasTextEditor()
    ) {
      this.effects.selectText(start, end);
    }
  }
}
