<script lang="ts">
  import { interfaceText } from './lib/i18n/interface.svelte';
  import { untrack } from 'svelte';
  import { on } from 'svelte/events';
  import {
    pluginConflict,
    type PluginAction,
  } from './lib/authoring/plugin-actions';
  import { shortcutFromEvent } from './lib/workspace/shortcut-settings';
  import { settled } from './lib/ui/settled.svelte';
  import { ExtractionSession } from './lib/extraction/extraction-session.svelte';
  import ExtractionDialog from './lib/extraction/ExtractionDialog.svelte';
  import { WindowChrome } from './lib/workspace/window-chrome.svelte';
  import {
    platformKey,
    type ActionGroup,
  } from './lib/workspace/action-registry';
  import { timingHoldThresholdMs } from './lib/timing/hold-timing';
  import FirstCue from './lib/cues/FirstCue.svelte';
  let commandGroup = $state<ActionGroup | null>(null);
  import { Appearance } from './lib/ui/appearance';
  import { timingFamily } from './lib/quality/quality-display';
  import { CueFixes } from './lib/quality/cue-fixes.svelte';
  import MotionDialog from './lib/authoring/MotionDialog.svelte';
  import LyricsDialog from './lib/authoring/LyricsDialog.svelte';
  import BlockDialog from './lib/authoring/BlockDialog.svelte';
  import ReleaseDialog from './lib/authoring/ReleaseDialog.svelte';
  import EncodingDialog from './lib/authoring/EncodingDialog.svelte';
  import PlacementDialog from './lib/authoring/PlacementDialog.svelte';
  import SelectionDialog from './lib/authoring/SelectionDialog.svelte';
  import TimingGroups from './lib/quality/TimingGroups.svelte';
  import CueIssuesDialog from './lib/quality/CueIssuesDialog.svelte';
  import ColumnChooser from './lib/cues/ColumnChooser.svelte';
  import LayoutPicker from './lib/layout/LayoutPicker.svelte';
  // Theme: fonts, then tokens, then element defaults that use them.
  import '@fontsource-variable/inter/wght.css';
  import '@fontsource-variable/jetbrains-mono/wght.css';
  import './lib/ui/tokens.css';
  import './lib/ui/base.css';
  import TransportBar from './lib/media/TransportBar.svelte';
  import SubtitleToolbar from './lib/cues/SubtitleToolbar.svelte';
  import ActionBrowser from './lib/workspace/ActionBrowser.svelte';
  import { WorkspaceCommands } from './lib/workspace/workspace-commands';
  import CreateProjectDialog from './lib/project/CreateProjectDialog.svelte';
  import type {
    CreateProjectPrompt,
    CreateChoice,
  } from './lib/project/create-project';
  import WorkspaceDecisions from './lib/dialogs/WorkspaceDecisions.svelte';
  import WorkspaceLegacyImport from './lib/project/WorkspaceLegacyImport.svelte';
  import VideoPreview from './lib/media/VideoPreview.svelte';
  import { SettingsSession } from './lib/settings/settings-session.svelte';
  import { WorkspacePreferences } from './lib/settings/workspace-preferences.svelte';
  import { SceneMarkers } from './lib/timeline/scene-markers.svelte';
  import { WorkspaceScenes } from './lib/timeline/workspace-scenes.svelte';
  import { LegacyImportDecision } from './lib/project/legacy-import-decision.svelte';
  import {
    UnsavedChanges,
    type UnsavedChoice,
    type UnsavedScope,
  } from './lib/document/unsaved-changes';
  import { TranslationReference } from './lib/translation/translation-reference';
  import {
    readProjectView,
    beginProjectRestore,
    projectMediaOpened,
    restoreProjectOptions,
  } from './lib/project/project-view';
  import { CueEditing } from './lib/cues/cue-editing.svelte';
  import { WorkspaceQuality } from './lib/quality/workspace-quality.svelte';
  import { WorkspaceMenus } from './lib/workspace/workspace-menus.svelte';
  import { WorkspaceView } from './lib/workspace/workspace-view.svelte';
  import { CueNavigation } from './lib/cues/cue-navigation.svelte';
  import { DirectGesture } from './lib/authoring/direct-gesture.svelte';
  import { PluginList } from './lib/authoring/plugin-batch.svelte';
  import WorkspaceDialogs from './lib/dialogs/WorkspaceDialogs.svelte';
  import { WorkspaceDialogsState } from './lib/dialogs/workspace-dialogs.svelte';
  import { Recovery } from './lib/document/recovery.svelte';
  import RecoveryDialog from './lib/document/RecoveryDialog.svelte';
  import SettingsNotice from './lib/settings/SettingsNotice.svelte';
  import UpdateNotice from './lib/updates/UpdateNotice.svelte';
  import { UpdateSession } from './lib/updates/update-session.svelte';
  import StartScreen from './lib/start/StartScreen.svelte';
  import { RecentWork } from './lib/start/recent-work.svelte';
  import { MatchingSubtitles } from './lib/start/matching-subtitles.svelte';
  import { WorkspaceOpen } from './lib/start/workspace-open';
  import { openSubtitlePath } from './lib/workspace/workspace-file-actions';
  import { openMediaPath } from './lib/media/media-actions';
  import { CueClipboard } from './lib/cues/cue-clipboard-session';
  import { CueMenu } from './lib/cues/cue-menu.svelte';
  import FindBar from './lib/authoring/FindBar.svelte';
  import FontDiagnostics from './lib/authoring/FontDiagnostics.svelte';
  import PlaybackDiagnostics from './lib/media/PlaybackDiagnostics.svelte';
  import WorkspaceFooter from './lib/workspace/WorkspaceFooter.svelte';
  import WorkspaceToolbar from './lib/workspace/WorkspaceToolbar.svelte';
  import { runFileAction } from './lib/workspace/workspace-file-actions';
  import {
    commandMedia,
    runMediaAction,
    seekMedia,
  } from './lib/media/media-actions';
  import { runCueAction, formatCueText } from './lib/cues/cue-actions';
  import { runViewAction } from './lib/workspace/view-actions';
  import {
    workspaceClipboardEvent,
    workspaceKeydown,
    workspaceKeyup,
  } from './lib/workspace/workspace-keys';
  import CueTable from './lib/cues/CueTable.svelte';
  import { LiveFeedback } from './lib/authoring/live-feedback.svelte';
  import CueEditor from './lib/cues/CueEditor.svelte';
  import WaveformPanel from './lib/timeline/WaveformPanel.svelte';
  import { CueTableView } from './lib/cues/cue-table-view.svelte';
  import { Workspace } from './lib/workspace/workspace.svelte';
  import ArrangePanels from './lib/layout/ArrangePanels.svelte';
  import {
    PaneMeasurements,
    setPaneMeasurements,
  } from './lib/layout/measure-pane-control';
  import { WorkspaceLayout } from './lib/layout/workspace-layout.svelte';
  import ReviewShift from './lib/timing/ReviewShift.svelte';
  import ReviewDock from './lib/workspace/ReviewDock.svelte';
  import type { TimingPreview } from './lib/timing/review-preview';
  import { IssueReview } from './lib/quality/issue-review.svelte';
  import ProblemsPanel from './lib/quality/ProblemsPanel.svelte';
  import TranslationPanel from './lib/translation/TranslationPanel.svelte';
  import { TranslationSession } from './lib/translation/translation-session.svelte';
  import { QualitySession } from './lib/quality/quality-session.svelte';
  import { isTauri } from '@tauri-apps/api/core';
  import { DocumentSession } from './lib/document/document-session.svelte';
  import { MediaSession } from './lib/media/media-session.svelte';
  import SubtitleReferenceDialog from './lib/project/SubtitleReferenceDialog.svelte';
  import {
    ProjectWorkflow,
    type ReferenceChoice,
    type ReferencePrompt,
  } from './lib/project/project-workflow.svelte';
  import {
    WorkspaceModal,
    type AuthoringModal,
  } from './lib/dialogs/workspace-modal.svelte';
  import { TimingGesture } from './lib/timing/timing-gesture.svelte';
  import { TimelineView } from './lib/timeline/timeline-view.svelte';
  import {
    WorkspaceDecision,
    decisionEffects,
  } from './lib/dialogs/workspace-decision.svelte';
  import { onMount, tick, setContext } from 'svelte';
  import { Tooltips, tooltipContext } from './lib/ui/tooltips.svelte';
  import TooltipLayer from './lib/ui/TooltipLayer.svelte';
  import {
    readTimingMetric,
    type WorkspaceAction,
    type TextFormat,
    type QualityRule,
    type ProjectReferenceIssue,
  } from './lib/client';
  import CueContextMenu from './lib/cues/CueContextMenu.svelte';
  import Splitter from './lib/layout/Splitter.svelte';
  import type {
    ProjectExitChoice,
    ProjectSaveFailure,
  } from './lib/project/ProjectSaveFailureDialog.svelte';
  import { disposeWithComponent } from './lib/workspace/component-owner';
  import { captureFocus } from './lib/dialogs/capture-focus';
  import { NativeVideoLayout } from './lib/media/native-video-layout';
  import { WorkspaceStartup } from './lib/workspace/workspace-startup';

  import { ReviewSession } from './lib/review/review-session.svelte';
  import ChangesPanel from './lib/review/ChangesPanel.svelte';
  import ExchangeDialog from './lib/review/ExchangeDialog.svelte';
  import type {
    ExchangeAnswer,
    ExchangePrompt,
    ReviewEncodingAnswer,
    ReviewEncodingPrompt,
  } from './lib/review/review-session.svelte';
  import ReviewEncodingDialog from './lib/review/ReviewEncodingDialog.svelte';
  import SwapDialog from './lib/review/SwapDialog.svelte';
  import SaveReviewDialog from './lib/review/SaveReviewDialog.svelte';

  // DOM ports. Owners receive only the reads, scrolling and focus operations they need.

  let textEditor = $state<HTMLTextAreaElement>();

  let waveHost = $state<HTMLDivElement>();

  let video = $state<HTMLDivElement>();

  let list = $state<HTMLDivElement>();

  let confirmation = $state<HTMLDialogElement>();

  // Suppress workspace error continuations first. All teardown guards are invalidated synchronously;
  // decision answers only queue continuations, which then see every owner disposed.

  const workspace = disposeWithComponent(new Workspace());

  // Document, media and view state.

  const view = new WorkspaceView();
  const plugins = new PluginList();
  setContext(PluginList, plugins);
  if (isTauri()) {
    void plugins.reload();
    $effect(() => plugins.persist());
  }

  const preferences = new WorkspacePreferences();
  const updates = disposeWithComponent(
    new UpdateSession(
      (enabled) => preferences.acceptUpdateConsent(enabled),
      () => preferences.preferences.automaticUpdates === true,
    ),
  );
  const automaticUpdates = $derived(preferences.preferences.automaticUpdates);
  $effect(() => {
    if (
      !workspace.ready ||
      preferences.recovery.blocksUpdates ||
      automaticUpdates !== true
    )
      return;
    const timer = setTimeout(() => void updates.check(false), 3500);
    return () => clearTimeout(timer);
  });
  const appearance = disposeWithComponent(new Appearance());
  $effect(() => appearance.apply(preferences.preferences.appearance));

  const scenes = setContext(WorkspaceScenes, new WorkspaceScenes());

  const subtitles = disposeWithComponent(new DocumentSession());

  const media = disposeWithComponent(
    new MediaSession((failure) => {
      workspace.report(failure);
    }),
  );

  const markers = new SceneMarkers(media, subtitles);

  const translation = disposeWithComponent(
    new TranslationSession(subtitles, undefined, () => view.translationOpen),
  );

  const quality = disposeWithComponent(
    new QualitySession(undefined, workspace.activity),
  );

  const status = $derived(media.status);

  const doc = $derived(subtitles.snapshot);

  const nativeMenus = isTauri();

  const tooltips: Tooltips = disposeWithComponent(
    new Tooltips(
      {
        overlaps: (anchor) =>
          videoLayout.overlaps(
            anchor,
            document.getElementById('workspace-tooltip'),
          ),
        occlude: (value) => media.occlude(value),
        remainingOcclusion: videoOccluded,
        afterRender: tick,
      },
      (error) => {
        workspace.report(error);
      },
      () => !workspace.confirming && !workspace.busy && !cueMenu.isOpen,
      () => preferences.preferences.shortcuts,
    ),
  );
  setContext(tooltipContext, tooltips);

  function videoOccluded(): boolean {
    return (
      view.diagnostics ||
      tooltips.occluding ||
      cueMenu.occluding ||
      layout.occluding ||
      chrome.occluding ||
      workspaceModal.occluding ||
      legacyDecision.occluding ||
      subtitleDecision.occluding ||
      createDecision.occluding ||
      projectExitDecision.occluding ||
      subtitleReferenceDecision.occluding ||
      projectReferenceDecision.occluding ||
      exchangeDecision.occluding ||
      reviewDecision.occluding ||
      reviewEncodingDecision.occluding ||
      reviewProjectDecision.occluding
    );
  }

  // Retire hover presentation before publishing another interactive overlay.
  async function occludeOverlay(value: boolean) {
    if (value) await tooltips.hide();
    await media.occlude(value);
  }

  // Modal presentation and unsaved-work decisions.

  const workspaceModal = disposeWithComponent(
    new WorkspaceModal(workspace, {
      occlude: occludeOverlay,
      remainingOcclusion: videoOccluded,
      afterRender: async () => {
        await tick();
        await videoLayout.flush();
      },
      captureFocus(identity) {
        const restore = captureFocus();
        if (
          identity === 'plugins' ||
          identity === 'commands' ||
          identity === 'actionMenu'
        ) {
          subtitles.pluginSelection.capture(subtitles, textEditor);
          return () => {
            restore();
            subtitles.pluginSelection.restore(subtitles, textEditor);
          };
        }
        return restore;
      },
    }),
  );

  const directGesture = new DirectGesture(workspace, subtitles, plugins, () =>
    workspace.disposed ||
    workspaceModal.active ||
    timeline.interacting ||
    cueMenu.context
      ? null
      : {
          session: media.status.session,
          quality: `${preferences.qualityContext}/${scenes.sceneState.qualityKey}`,
          playhead: media.pausedCursorMs,
          cursor: media.editCursorSeconds,
          paused: media.status.paused,
          transport: media.transportRevision,
          pointCurrent: media.waveformPointCurrent,
        },
  );

  setContext(
    LiveFeedback,
    new LiveFeedback(
      subtitles,
      () => media.status.session,
      () => `${preferences.qualityContext}/${scenes.sceneState.qualityKey}`,
      () =>
        directGesture.running ||
        workspaceModal.identity === 'plugins' ||
        workspace.disposed,
    ),
  );

  const subtitleDecision = disposeWithComponent(
    new WorkspaceDecision<UnsavedChoice, UnsavedScope>(
      'cancel',
      workspace,
      decisionEffects(media, videoOccluded, () => confirmation!.close()),
    ),
  );

  const legacyDecision = disposeWithComponent(
    new LegacyImportDecision(workspace, media, videoOccluded),
  );

  const createDecision = disposeWithComponent(
    new WorkspaceDecision<CreateChoice, CreateProjectPrompt>(
      'cancel',
      workspace,
      decisionEffects(media, videoOccluded),
    ),
  );
  const projectExitDecision = disposeWithComponent(
    new WorkspaceDecision<ProjectExitChoice, ProjectSaveFailure>(
      'cancel',
      workspace,
      decisionEffects(media, videoOccluded),
    ),
  );

  const subtitleReferenceDecision = disposeWithComponent(
    new WorkspaceDecision<ReferenceChoice, ReferencePrompt>(
      'cancel',
      workspace,
      decisionEffects(media, videoOccluded),
    ),
  );
  const projectReferenceDecision = disposeWithComponent(
    new WorkspaceDecision<
      'cancel' | 'choose' | 'reload' | 'skip',
      ProjectReferenceIssue
    >('cancel', workspace, decisionEffects(media, videoOccluded)),
  );

  const unsaved = disposeWithComponent(
    new UnsavedChanges(
      workspace,
      subtitles,
      subtitleDecision,
      () => confirmation!.showModal(),
      (timing) => preferences.restoreTiming(timing),
      () => review.drafts.size,
      {
        dirty: (): boolean => projects.releaseDirty,
        bindsStudioText: (): boolean => projects.bindsStudioText,
        saveSubtitles: (): Promise<boolean> => projects.saveSubtitles(false),
        discard: (): void => projects.discardRelease(),
      },
    ),
  );

  // Timeline and cue interactions, then their mutual connections.

  const reviewEncodingDecision = disposeWithComponent(
    new WorkspaceDecision<ReviewEncodingAnswer, ReviewEncodingPrompt>(
      null,
      workspace,
      decisionEffects(media, videoOccluded),
    ),
  );
  const reviewDecision = disposeWithComponent(
    new WorkspaceDecision<'swap' | 'keep' | 'cancel', string>(
      'cancel',
      workspace,
      decisionEffects(media, videoOccluded),
    ),
  );
  const exchangeDecision = disposeWithComponent(
    new WorkspaceDecision<ExchangeAnswer, ExchangePrompt>(
      'cancel',
      workspace,
      decisionEffects(media, videoOccluded),
    ),
  );
  const reviewProjectDecision = disposeWithComponent(
    new WorkspaceDecision<'save' | 'later', boolean>(
      'later',
      workspace,
      decisionEffects(media, videoOccluded),
    ),
  );
  const review: ReviewSession = disposeWithComponent(
    new ReviewSession(
      subtitles,
      workspace,
      view,
      unsaved,
      () => projects.save(false),
      (path) => reviewDecision.request(path),
    ),
  );

  const tableView = disposeWithComponent(
    new CueTableView({
      cues: () => doc.cues,
      columns: () => layout.columns,
      attached: () => review.attached,
      reviewFilter: () => review.tableFilter,
      reviewIds: () =>
        review.attached && review.tableFilter !== 'all'
          ? review.tableFilter === 'changed'
            ? review.index.changed
            : review.index.threaded
          : undefined,
      styled: () => subtitles.styled,
      issues: () => quality.displayedIssues,
      selected: () => subtitles.selected,
      indexAvailable: () =>
        quality.retainingIndex || quality.issueIndexComplete,
      indexCurrent: () => quality.issueIndexComplete && !quality.retainingIndex,
      position: () =>
        status.loaded && !media.pending && !status.seeking
          ? status.positionSeconds
          : null,
    }),
  );

  const issueReview = disposeWithComponent(
    new IssueReview(subtitles, quality, () => tableView.filteredScopeIds),
  );
  $effect.pre(() => {
    // A failed write may temporarily clear stateConfirmed while the document
    // is read back. Keep the rejection visible until Check again.
    if (issueReview.plan.accepting) return;
    issueReview.configure(
      media.status.session,
      JSON.stringify([
        preferences.qualityContext,
        scenes.sceneState.qualityKey,
        plugins.automaticKey,
      ]),
      workspace.ready &&
        doc.loaded &&
        !!doc.cues.length &&
        subtitles.stateConfirmed,
      preferences.preferences.timingRepair,
    );
  });

  const timeline = disposeWithComponent(
    new TimelineView({
      status: () => status,
      settledPosition: () => media.settledPosition,
      mediaPath: () => media.path,
      pending: () => media.pending,
      cues: () => doc.cues,
      gap: () => preferences.timingSettings.cueGapMs,
      selectRange: (session, next) => media.loop.update(session, next),
    }),
  );

  const cueEditing = disposeWithComponent(
    new CueEditing(subtitles, media, timeline, {
      canCommit: () => workspace.canAct,
      leaveEditor: () => waveHost?.querySelector('canvas')?.focus(),
    }),
  );

  const gestures = disposeWithComponent(
    new TimingGesture(subtitles, media, timeline, workspace, {
      cuts: () => scenes.sceneCuts,
      settings: () => preferences.timingSettings,
      metrics: {
        read: readTimingMetric,
        enabled: () => preferences.showQualityMetrics,
        context: () => preferences.qualityContext,
      },
      fitEvidence: () => {
        const session = media.status.session;
        const observed = scenes.sceneState.snapshot;
        const checked = quality.view?.sceneSnapshot;
        const waveform = observed?.session === session ? observed : null;
        return {
          profileContext: preferences.qualityContext,
          profileEpoch: quality.view?.key.epoch,
          scene:
            checked?.session === session &&
            (!waveform || checked.revision > waveform.revision)
              ? checked
              : waveform,
        };
      },
      operationContext: () => cueEditing.context,
      command: (action, plan) =>
        subtitles.command(action, plan ? { plan } : {}),
    }),
  );

  const navigation: CueNavigation = disposeWithComponent(
    new CueNavigation(
      workspace,
      subtitles,
      media,
      timeline,
      tableView,
      gestures,
      {
        userSelectedCue: () => quality.userSelectedCue(),
        zoomToCue: () => preferences.preferences.zoomWaveformToCue ?? true,
        readList: () =>
          list
            ? { scrollTop: list.scrollTop, height: list.clientHeight }
            : null,
        scrollList: (top) => {
          if (!list) return 0;
          list.scrollTop = top;
          return list.scrollTop;
        },
        focusCue: (id) =>
          list
            ?.querySelector<HTMLButtonElement>(`[data-cue-id="${id}"]`)
            ?.focus(),
        focusText: () => textEditor?.focus(),
        focusWaveform: () => waveHost?.querySelector('canvas')?.focus(),
      },
    ),
  );

  const clipboard = new CueClipboard(
    workspace,
    subtitles,
    media,
    cueEditing,
    navigation,
  );
  const cueMenu = disposeWithComponent(
    new CueMenu(workspace, subtitles, media, timeline, gestures, navigation, {
      clipboard,
      openGroups: (ids) => workspaceModal.open('timingGroups', ids),
      openShift: (ids) => dialogs.openShift(ids),
      markers,
      snapDistancePx: () => preferences.timingSettings.snapDistancePx,
      retireTooltip: () => tooltips.hide(),
      occlude: (value) => media.occlude(value),
      remainingOcclusion: videoOccluded,
      afterRender: tick,
      captureFocus,
      overlaps: () => videoLayout.overlaps(document.querySelector('.cue-menu')),
      splitMidpoint: cueEditing.splitMidpoint,
      operationContext: () => cueEditing.context,
    }),
  );

  gestures.connect(navigation, cueMenu);
  navigation.connectMenu(cueMenu);
  timeline.connectPreview(() => gestures.edit?.preview ?? null);
  // Bound intervals track accepted retimes and history. A numerically equal free range stays free.
  let rangeGeneration = subtitles.snapshot.generation;
  $effect(() => {
    const generation = subtitles.snapshot.generation;
    if (generation !== rangeGeneration) {
      rangeGeneration = generation;
      timeline.clearRange();
      return;
    }
    if (gestures.edit || timeline.boundCueId === null) return;
    const cue = subtitles.snapshot.cues.find(
      (cue) => cue.id === timeline.boundCueId,
    );
    if (!cue) timeline.clearRange();
    else if (
      timeline.range?.[0] !== cue.startMs / 1000 ||
      timeline.range[1] !== cue.endMs / 1000
    )
      timeline.selectRange([cue.startMs / 1000, cue.endMs / 1000], cue.id);
  });

  // Feature workflows and projections.

  const dialogs: WorkspaceDialogsState = disposeWithComponent(
    new WorkspaceDialogsState(
      workspace,
      workspaceModal,
      subtitles,
      quality,
      cueMenu,
      view,
      preferences,
      timeline,
      {
        integratedTiming: (kind) => issueReview.openTiming(kind, false),
        pluginQuality: () =>
          `${preferences.qualityContext}/${scenes.sceneState.qualityKey}`,
        shiftMedia: () => ({
          session: media.status.session,
          playhead: media.pausedCursorMs,
        }),
        requestProblem: navigation.requestProblem,
        selectCue: navigation.selectCue,
        suspendFollowing: navigation.suspendFollowing,
        hasCueList: () =>
          !layout.custom ||
          layout.custom.rows.some((row) => row.panels.includes('cues')),
        hasTextEditor: () => !!textEditor,
        selectText: (start, end) => {
          textEditor?.focus();
          textEditor?.setSelectionRange(start, end);
        },
      },
    ),
  );

  const projectViewOwners = {
    get layout() {
      return layout;
    },
    media,
    preferences,
    scenes,
    timeline,
    navigation,
  };

  const projects = disposeWithComponent(
    new ProjectWorkflow(subtitles, media, {
      read: () => readProjectView(projectViewOwners),
      beginRestore: () => beginProjectRestore(projectViewOwners),
      mediaOpened: (path) => projectMediaOpened(projectViewOwners, path),
      restoreOptions: (options, check) =>
        restoreProjectOptions(projectViewOwners, options, check),
      detachLayout: async (check) => {
        preferences.restoreTiming();
        await layout.restoreProject(null, check);
      },
      restoreScenes: (session, generation) =>
        scenes.restore(session, generation),
      markersDirty: () => !!markers.status?.dirty,
      reviewEncoding: async (): Promise<void> => {
        workspace.notice = interfaceText().t('workspace:confirmEncoding');
        await workspaceModal.open('encoding');
      },
      refreshMarkers: (attaching) => markers.refresh(attaching),
      protect: unsaved.protect,
      createProject: (prompt) => createDecision.request(prompt),
      saveFailed: (failure) => projectExitDecision.request(failure),
      confirmReference: (prompt) => subtitleReferenceDecision.request(prompt),
      referenceIssue: (issue) => projectReferenceDecision.request(issue),
      notify: (message) => {
        workspace.notice = message;
      },
    }),
  );

  const reference = disposeWithComponent(
    new TranslationReference(
      workspace,
      subtitles,
      translation,
      unsaved,
      preferences,
      () => projects.save(false),
    ),
  );

  const recovery = disposeWithComponent(
    new Recovery(workspace, subtitles, {
      protect: () =>
        projects.replaceSubtitle('recover', null, null, () =>
          unsaved.protect(() => projects.save(false)),
        ),
      suspendFollowing: () => navigation.suspendFollowing(),
    }),
  );

  const workspaceQuality = new WorkspaceQuality(
    workspace,
    subtitles,
    media,
    quality,
    tableView,
    preferences,
    scenes,
  );

  let shiftPreview = $state.raw<TimingPreview | null>(null);
  let dockPreview = $state.raw<TimingPreview | null>(null);
  const timingContext = () => String(preferences.qualityContext);
  const shiftContext = () =>
    `${timingContext()}/${scenes.sceneState.qualityKey}`;
  const reviewPreviewIds = () => [
    ...new Set(
      [...tableView.visibleCues, ...timeline.waveCues].map((cue) => cue.id),
    ),
  ];
  const timingPreview = $derived(
    workspaceModal.identity === 'shift'
      ? shiftPreview
      : view.repairOpen
        ? dockPreview
        : view.problemsOpen && view.reviewTab === 'issues'
          ? issueReview.ghosts(reviewPreviewIds())
          : null,
  );
  const reviewGhosts = $derived(
    timingPreview &&
      (timingPreview.retained
        ? timingPreview.document.generation === subtitles.snapshot.generation &&
          timingPreview.retained.session === media.status.session &&
          timingPreview.retained.context ===
            (workspaceModal.identity === 'shift'
              ? shiftContext()
              : timingContext())
        : timingPreview.document === subtitles.snapshot && !subtitles.dirty)
      ? timingPreview.ghosts
      : [],
  );
  review.lineLimit = () => quality.view?.profile.rules.lines.maximumCharacters;
  review.name = () => preferences.preferences.reviewName ?? '';
  review.savedDisplay = () => preferences.preferences.reviewDisplay;
  review.saveDisplay = (display) =>
    saveReviewPreference({ reviewDisplay: display });
  review.saveName = (name) => saveReviewPreference({ reviewName: name });
  async function saveReviewPreference(
    update:
      | Pick<typeof preferences.preferences, 'reviewDisplay'>
      | Pick<typeof preferences.preferences, 'reviewName'>,
  ) {
    const session = new SettingsSession(
      preferences.preferences,
      (p, projectOwned) => preferences.accept(p, projectOwned),
      () => null,
    );
    try {
      await session.load();
      if (session.ready) Object.assign(session.draft, update);
      if (!session.ready || !(await session.flush()))
        throw session.actionFailure(
          interfaceText().t(
            'reviewName' in update
              ? 'comments:nameSaveFailed'
              : 'changes:displayFailed',
          ),
        );
    } finally {
      session.dispose();
    }
  }
  review.goToTime = (startMs) =>
    timeline.frameCue({ id: 0, startMs, endMs: startMs + 1, text: '' });
  review.decideEncoding = (prompt) => reviewEncodingDecision.request(prompt);
  review.decideExchange = (prompt) => exchangeDecision.request(prompt);
  review.replaceSubtitle = (action, path, protect) =>
    projects.replaceSubtitle(action, path, null, protect);
  review.detachProject = () => projects.detach();
  review.projectAttached = () => !!projects.path;
  review.decideProject = () => reviewProjectDecision.request(true);
  review.projectionInput = () => ({
    ids: [
      ...new Set([
        ...(subtitles.selected ? [subtitles.selected] : []),
        ...reviewPreviewIds(),
      ]),
    ].slice(0, 200),
    startMs: timeline.start * 1000,
    endMs: (timeline.start + timeline.span) * 1000,
  });
  review.navigateTo = async (change, block) => {
    const expected = subtitles.snapshot;
    const first = change.revised[0];
    if (first) {
      if (
        !(await navigation.selectCue(first.cue_id, 'replace', expected)) ||
        subtitles.snapshot !== expected
      )
        return false;
      if (block) {
        const ordered = [...expected.cues].sort(
          (a, b) => a.startMs - b.startMs || a.endMs - b.endMs,
        );
        const start = ordered.findIndex((c) => c.id === block.firstCue);
        const end = ordered.findIndex((c) => c.id === block.lastCue);
        subtitles.selectAll(ordered.slice(start, end + 1));
        const { start_ms: startMs, end_ms: endMs } = block.block;
        timeline.selectRange([startMs / 1000, endMs / 1000]);
        timeline.frameCue({
          id: first.cue_id,
          startMs,
          endMs,
          text: first.text,
        });
        return true;
      }
      for (const cue of change.revised.slice(1))
        subtitles.select(cue.cue_id, 'toggle');
      const startMs = Math.min(...change.revised.map((c) => c.start_ms));
      const endMs = Math.max(...change.revised.map((c) => c.end_ms));
      timeline.selectRange([startMs / 1000, endMs / 1000]);
      timeline.frameCue({ id: first.cue_id, startMs, endMs, text: first.text });
    } else {
      if (!(await subtitles.apply()) || subtitles.snapshot !== expected)
        return false;
      const original = change.original[0];
      if (original)
        timeline.frameCue({
          id: 0,
          startMs: original.start_ms,
          endMs: original.end_ms,
          text: original.text,
        });
    }
    return true;
  };
  $effect(() => {
    if (review.page?.statistics) void review.projectVisible();
  });
  const originalGhosts = $derived(
    review.showOriginal && status.loaded
      ? review.projection
          .filter((c) => c.kind !== 'unchanged')
          .flatMap((change) =>
            change.original.map((cue) => ({
              id: -(cue.source_index + 1),
              startMs: cue.start_ms,
              endMs: cue.end_ms,
              oldStartMs: cue.start_ms,
              oldEndMs: cue.end_ms,
            })),
          )
      : [],
  );

  function fixCurrentCue(source: 'editor' | 'issues') {
    if (source === 'editor') textEditor?.focus();
    void workspace.task(async () => {
      if (await cueFixes.accept()) {
        workspace.notice = interfaceText().t('issues:fixesApplied');
        if (
          source === 'issues' &&
          view.problemsOpen &&
          view.reviewTab === 'issues' &&
          !view.reviewingFixes
        )
          quality.followAfterRepair(
            subtitles.snapshot,
            subtitles.selected,
            subtitles.selected,
          );
      }
    });
  }

  function reviewCueIssue(rule: QualityRule) {
    const family = timingFamily(rule);
    if (family) void dialogs.openTimingReview(family, true);
    else if (rule === 'line_count' || rule === 'line_length')
      void dialogs.openText({ kind: 'reflow' });
    else {
      quality.rule = rule;
      quality.offset = 0;
      view.openReview('issues');
    }
  }

  const cueFixes = disposeWithComponent(
    new CueFixes(() => {
      const issues = quality.view?.selectedIssues;
      if (
        !workspace.ready ||
        workspaceModal.active ||
        view.repairOpen ||
        workspace.confirming ||
        !subtitles.stateConfirmed ||
        quality.paused ||
        quality.view?.phase !== 'ready' ||
        !subtitles.cue ||
        issues?.cueId !== String(subtitles.selected) ||
        !issues.count
      )
        return null;
      return {
        document: subtitles.snapshot,
        canApply: !subtitles.dirty && !quality.stale,
        cueId: subtitles.cue.id,
        session: media.status.session,
        context: `${preferences.qualityContext}/${scenes.sceneState.qualityKey}`,
        epoch: quality.view.key.epoch,
      };
    }, subtitles),
  );

  const paneMeasurements = setPaneMeasurements(new PaneMeasurements());
  const layout: WorkspaceLayout = disposeWithComponent(
    new WorkspaceLayout(preferences, subtitles, {
      occlude: occludeOverlay,
      remainingOcclusion: videoOccluded,
      afterRender: async () => {
        await tick();
        // Swapping panels can wrap a toolbar. Commit its new minimum before
        // acknowledging native bounds or enabling Done, even without a player.
        if (layout.custom) {
          paneMeasurements.flush();
          await tick();
        }
        await videoLayout.flush();
      },
      error: (error) => {
        workspace.report(error);
      },
      visiblePanels: () => ({
        review: view.problemsOpen,
        translation: view.translationOpen,
      }),
      arranged: (panels) => {
        view.problemsOpen = panels.includes('review');
        view.translationOpen = panels.includes('translation');
      },
      preset: (preset) => {
        view.problemsOpen = preset === 'review';
        view.translationOpen = preset === 'translation';
      },
    }),
  );
  $effect(() => {
    if (workspace.ready) layout.initialize(preferences.preferences.layout);
  });

  $effect(() => {
    if (workspace.ready && !layout.active && layout.custom) {
      void layout
        .synchronizeDocks(
          view.problemsOpen,
          view.translationOpen,
          view.reviewTab === 'changes',
        )
        .catch(() => {});
    }
  });

  // Action wiring and native platform lifetimes.

  const fileActions = {
    workspace,
    subtitles,
    projects,
    gestures,
    tableView,
    legacyDecision,
    protect: () => unsaved.protect(() => projects.save(false)),
    saveAs: async () => {
      const saved = await projects.saveSubtitles(true);
      if (saved) await review.afterSave();
      return saved;
    },
    resetScroll: () => {
      if (list) list.scrollTop = 0;
    },
  };

  const matches = new MatchingSubtitles(
    workspace,
    media,
    subtitles,
    () =>
      !!projects.path ||
      !recovery.ready ||
      recovery.active ||
      !!recovery.status.entries.length ||
      !!recovery.warning,
    () => tooltips.hide(),
    (path) => {
      gestures.cancelHeld();
      return openSubtitlePath(fileActions, path);
    },
  );

  const mediaActions = {
    onVideoOpen: () => void matches.discover(),
    workspace,
    media,
    projects,
    gestures,
    timeline,
    preferences,
    scenes,
  };

  const extraction = disposeWithComponent(
    new ExtractionSession(
      workspace,
      subtitles,
      workspaceModal,
      () => unsaved.protect(() => projects.save(false)),
      async (path) => {
        if (
          media.status.available &&
          (!media.status.loaded || (!projects.path && media.path !== path))
        )
          await openMediaPath(
            mediaActions,
            path,
            await projects.keepForExtractionMedia(path),
          );
      },
      (path) =>
        projects.replaceSubtitle('extract', null, path, async () => true),
      () => !!projects.path,
    ),
  );
  const extractionPath = $derived(media.status.loaded ? media.path : '');
  const extractionSession = $derived(media.status.session);
  const currentVideoTracks = $derived(
    extraction.trackCommand(extractionPath, extractionSession),
  );
  const subtitlesLoaded = $derived(subtitles.snapshot.loaded);
  const extractionActive = $derived(
    extraction.busy || workspaceModal.identity === 'extraction',
  );
  $effect(() => {
    const path = extractionPath;
    const session = extractionSession;
    const loaded = subtitlesLoaded;
    // The background probe shares the chooser's worker. Defer until any
    // extraction (including its acceptance and media open) is finished.
    if (extractionActive) return;
    untrack(() => {
      void extraction.observe(path, loaded, session);
    });
  });

  let {
    launchFiles = [],
    launchError,
  }: {
    launchFiles?: string[];
    launchError?: unknown;
  } = $props();
  let launching = $state(untrack(() => launchFiles.length > 0));
  const launchProgress = settled(() => launching);
  let launchClaimed = false;
  const opener = disposeWithComponent(
    new WorkspaceOpen(
      workspace,
      async (file, pairedMedia, single) => {
        gestures.cancelHeld();
        if (file.kind === 'subtitles') {
          const opened = await openSubtitlePath(
            fileActions,
            file.path,
            pairedMedia,
          );
          if (opened && pairedMedia && projects.path) {
            // Rust verified the pair uses the attached project's own video.
            if (!media.status.loaded)
              await openMediaPath(mediaActions, pairedMedia, true);
            return false;
          }
          return opened;
        }
        if (file.kind === 'media') {
          const standalone = single && !projects.path;
          const opened = await openMediaPath(mediaActions, file.path);
          if (opened && standalone) mediaActions.onVideoOpen();
          // The open acknowledgment can precede the first loaded status.
          if (opened && launching)
            await media.waitUntilLoaded(media.status.session);
          return opened;
        }
        if (file.kind === 'project') await projects.openPath(file.path);
        else await legacyDecision.openImport(file.path);
        return false; // Projects/imports are exclusive; never continue a file pair.
      },
      () => tooltips.hide(),
    ),
  );
  $effect(() => {
    if (!launching || launchClaimed || !workspace.canAct) return;
    launchClaimed = true;
    untrack(() => {
      void opener.launch(launchFiles).finally(() => {
        if (!workspace.disposed) launching = false;
      });
    });
  });
  const waveformVisible = $derived(
    !layout.custom ||
      layout.custom.rows.some((row) => row.panels.includes('waveform')),
  );
  const transportVisible = $derived(
    !layout.custom ||
      layout.custom.rows.some((row) => row.panels.includes('transport')),
  );
  const timingHint = $derived(
    preferences.preferences.shortcuts.bindings.some(
      (binding) =>
        binding.action === 'play' &&
        binding.mode === 'workspace' &&
        platformKey(binding) === 'Space',
    )
      ? interfaceText().t('playback:holdHelp', { ms: timingHoldThresholdMs })
      : interfaceText().t('playback:spaceHelp'),
  );
  const startVisible = $derived(!doc.loaded && !status.loaded);
  // Keep the status in the same row for the first Start session, even if a
  // retry clears the startup error while the pointer is over Open.
  let showStartupStatus = $state(untrack(() => launchError !== undefined));
  $effect(() => {
    if (!startVisible) showStartupStatus = false;
  });
  const recent = disposeWithComponent(new RecentWork());
  let recentSavedIdentity = '';
  let recentSavedRevision = '';
  $effect(() => {
    if (!workspace.ready || workspace.busy || workspace.confirming) return;
    const request = {
      session: status.session,
      generation: doc.generation,
      revision: doc.revision,
      projectToken: projects.token,
    };
    const hasPath = projects.path || doc.path || (status.loaded && media.path);
    const report = quality.view;
    if (!doc.dirty)
      recentSavedRevision = JSON.stringify([
        doc.generation,
        doc.revision,
        doc.path,
      ]);
    if (!doc.dirty)
      recentSavedIdentity = JSON.stringify([
        doc.generation,
        doc.revision,
        report?.phase === 'ready' ? report.id : null,
        report?.profileHash,
      ]);
    recent.configure(
      hasPath
        ? {
            request,
            resources: [
              projects.path,
              doc.path,
              status.loaded ? media.path : null,
            ].filter((path): path is string => !!path),
            saved: recentSavedRevision,
            identity: JSON.stringify([
              request.session,
              request.generation,
              request.projectToken,
              doc.path,
              media.path,
              recentSavedIdentity,
            ]),
          }
        : null,
    );
  });

  function formatText(style: TextFormat) {
    return formatCueText(
      {
        workspace,
        subtitles,
        alive: () => !workspace.disposed,
        editor: () => textEditor,
      },
      style,
    );
  }

  const cueActions = {
    markerRevision: () => markers.status?.revision,
    refreshMarkers: () => markers.refresh(),
    splitMidpoint: cueEditing.splitMidpoint,
    timeline,
    workspace,
    subtitles,
    gestures,
    get operationContext() {
      return cueEditing.context;
    },
    suspendFollowing: navigation.suspendFollowing,
    revealSelection: navigation.revealSelection,
    focusText: navigation.focusText,
  };

  const viewActions = {
    workspace,
    subtitles,
    media,
    gestures,
    workspaceModal,
    openAuthoring: (kind: AuthoringModal) => dialogs.openAuthoring(kind),
    view,
    scenes,
    layout,
    remainingOcclusion: videoOccluded,
  };

  async function run(action: WorkspaceAction, event?: Event) {
    // Pin the VSS split target before any tooltip/video hide can move it.
    if (action === 'splitCue') {
      const handler = plugins.handler('OnSplitSubtitle');
      if (handler) {
        if (!workspace.canAct || cueMenu.context || timeline.interacting)
          return;
        return previewPlugin(handler);
      }
    }
    // Preserve synchronous admission when no tooltip is presenting. A pending
    // delay is cancelled immediately; only an active native hide needs waiting.
    const tooltipActive = tooltips.active;
    const tooltipClosed = tooltips.hide();
    if (tooltipActive) await tooltipClosed;
    if (!workspace.canAct || cueMenu.context || timeline.interacting) return;
    switch (action) {
      case 'copyCues':
      case 'pasteCues':
      case 'pasteCuesAtCursor':
        return clipboard.run(action);
      case 'exportVariants':
      case 'placeSubtitle':
      case 'editMotion':
      case 'editLyrics':
      case 'importSequence': {
        if (cueEditing.composing || cueEditing.discarding) return;
        const kind = (
          {
            exportVariants: 'variants',
            placeSubtitle: 'placement',
            editMotion: 'motion',
            editLyrics: 'lyrics',
            importSequence: 'block',
          } as const
        )[action];
        gestures.cancelHeld();
        return workspace
          .task(async () => {
            const id = subtitles.selected;
            if (!(await subtitles.apply()) || subtitles.dirty) return;
            const doc = subtitles.snapshot;
            if (!doc.loaded || doc.format?.name === 'vtt') return;
            if (kind === 'variants') {
              if (doc.cues.length) await workspaceModal.open(kind);
              return;
            }
            if (
              kind === 'placement'
                ? media.pending || status.seeking
                : doc.format?.name !== 'ass'
            )
              return;
            if (
              kind !== 'block' &&
              (!subtitles.cue || subtitles.selected !== id)
            )
              return;
            if (
              status.loaded &&
              !status.paused &&
              !(await commandMedia(mediaActions, {
                kind: 'pause',
                paused: true,
              }))
            )
              return;
            if (
              subtitles.snapshot === doc &&
              subtitles.selected === id &&
              !subtitles.dirty
            )
              await workspaceModal.open(kind);
          })
          .then(() => {});
      }
      case 'extractCurrentVideo':
        if (!media.status.loaded || currentVideoTracks !== 'enabled') return;
        return workspace.task(() => extraction.open(media.path)).then(() => {});
      case 'extractSubtitles':
        return workspace.task(() => extraction.open()).then(() => {});
      case 'closeSubtitles':
      case 'importLegacyProject':
      case 'openProject':
      case 'openSubtitles':
      case 'quit':
      case 'save':
      case 'saveAs':
      case 'saveProject':
      case 'saveProjectAs':
        return runFileAction(action, fileActions);
      case 'previousOpenThread':
        return review.navigateThread(false);
      case 'nextOpenThread':
        return review.navigateThread(true);
      case 'previousChange':
        return review.navigate(false);
      case 'nextChange':
        return review.navigate(true);
      case 'showOriginalTiming':
        review.showOriginal = !review.showOriginal;
        return;
      case 'checkUpdates':
        return updates.check(true);
      case 'exportReviewPackage':
        return review.exportReport('package');
      case 'openReviewPackage':
        return review.openPackage();
      case 'exportComparisonReport':
        return review.exportReport();
      case 'startReview':
      case 'compareOriginal':
      case 'compareFiles':
      case 'endReview':
        return review.run(action);
      case 'playPreviousCue':
      case 'playNextCue':
        return navigation.playAdjacent(action === 'playNextCue');
      case 'restartPlayback':
      case 'stopPlayback':
      case 'playSelectionStart':
      case 'playSelectionEnd':
      case 'clearLoop':
      case 'closeMedia':
      case 'nextFrame':
      case 'openMedia':
      case 'play':
      case 'playRange':
      case 'previousFrame':
        return runMediaAction(action, mediaActions);
      case 'apply':
      case 'createCue':
      case 'deleteCue':
      case 'mergeAsDialog':
      case 'mergeNext':
      case 'mergePrevious':
      case 'redo':
      case 'splitInHalf':
      case 'splitCue':
        return runCueAction(action, cueActions, event);
      case 'undo': {
        const before = subtitles.snapshot.revision;
        await runCueAction(action, cueActions, event);
        if (subtitles.snapshot.revision !== before) {
          await tick();
          subtitles.pluginSelection.restore(subtitles, textEditor, before);
        }
        return;
      }
      case 'cancelSceneScan':
      case 'convertSubtitles':
      case 'diagnostics':
      case 'nextScene':
      case 'plugins':
      case 'previousScene':
      case 'arrangePanels':
      case 'resetLayout':
      case 'resync':
      case 'scanScenes':
      case 'settings':
      case 'showScenes':
      case 'timingSettings':
      case 'translationReference':
        return runViewAction(action, viewActions);
      default:
        return commands.run(action, true);
    }
  }

  function previewEdge(boundary: 'start' | 'end', id: number) {
    const handler = plugins.handler(
      boundary === 'start' ? 'OnRangeStartDblClick' : 'OnRangeStopDblClick',
    );
    if (!handler) return;
    if (subtitles.soleSelectedId !== id) {
      workspace.notice = interfaceText().t('plugins:gestureSelect');
      return;
    }
    subtitles.pluginSelection.enter(null);
    if (handler.gesture === 'direct') {
      gestures.cancelHeld();
      navigation.suspendFollowing();
      void directGesture.apply(handler);
    } else void previewPlugin(handler);
  }
  function browserAction(id: Parameters<WorkspaceCommands['run']>[0]) {
    const split = id === 'splitCue' && plugins.handler('OnSplitSubtitle');
    return split ? previewPlugin(split) : commands.run(id);
  }
  async function previewPlugin(action: PluginAction) {
    if (!plugins.available(action)) return;
    gestures.cancelHeld();
    await dialogs.previewPlugin(action);
  }
  function pluginShortcut(event: KeyboardEvent) {
    if (
      !plugins.actions.length ||
      workspaceModal.active ||
      !workspace.canAct ||
      event.repeat ||
      event.isComposing ||
      event.getModifierState('AltGraph') ||
      (navigator.platform.startsWith('Mac') ? event.ctrlKey : event.metaKey)
    )
      return false;
    const key = shortcutFromEvent(event);
    const action = key && plugins.actions.find((item) => item.key === key);
    if (
      !action ||
      pluginConflict(
        action.key,
        action,
        plugins.actions,
        preferences.preferences.shortcuts,
      )
    )
      return false;
    event.preventDefault();
    void previewPlugin(action);
    return true;
  }
  const keys = {
    interfaceText,
    pluginShortcut,
    workspace,
    gestures,
    subtitles,
    media,
    timeline,
    quality,
    navigation,
    get menu() {
      return !!cueMenu.context;
    },
    get waveformGesture() {
      return timeline.interacting;
    },
    get problemsOpen() {
      return view.problemsOpen;
    },
    windows: __WINDOWS__,
    get shortcuts() {
      return preferences.preferences.shortcuts;
    },
    runCommand: (id: Parameters<WorkspaceCommands['run']>[0]) =>
      commands.run(id),
    openCommands: (mode: 'commands' | 'shortcuts') => commands.open(mode),
    openText: (mode: 'find' | 'replace') => dialogs.openText(mode),
    requestProblem: navigation.requestProblem,
    focusWaveform: navigation.focusWaveform,
    focusText: navigation.focusText,
    revealSelection: navigation.revealSelection,
    seek: (time: number) => seekMedia(mediaActions, time),
  };

  const commands: WorkspaceCommands = new WorkspaceCommands({
    currentVideoTracks: () => currentVideoTracks,
    projectAttached: () => !!projects.path,
    issueReview,
    clipboard,
    review,
    preferences,
    layout,
    workspace,
    subtitles,
    media,
    scenes,
    timeline,
    view,
    quality,
    cueEditing,
    navigation,
    dialogs,
    workspaceModal,
    gestures,
    cueMenu,
    keys: () => keys,
  });
  const commandMode = $derived(
    workspaceModal.identity === 'commands' ||
      workspaceModal.identity === 'shortcuts' ||
      workspaceModal.identity === 'actionMenu'
      ? workspaceModal.identity
      : null,
  );

  const actionContext = $derived(commands.context);
  const menus = disposeWithComponent(
    new WorkspaceMenus(workspace, () => actionContext),
  );

  const startup = disposeWithComponent(
    new WorkspaceStartup(workspace, subtitles, preferences, () => {
      showStartupStatus = true;
    }),
  );
  const videoLayout = disposeWithComponent(
    new NativeVideoLayout(workspace, media),
  );
  const chrome = disposeWithComponent(
    new WindowChrome(workspace, {
      occlude: occludeOverlay,
      remainingOcclusion: videoOccluded,
      afterRender: async () => {
        await tick();
        await videoLayout.flush();
      },
    }),
  );
  $effect(() => {
    if (workspace.ready && workspace.canAct)
      void chrome.start(preferences.preferences.appearance.customTitleBar);
  });
  workspace.connect({
    activity: () =>
      directGesture.committing ||
      updates.saving ||
      layout.active ||
      view.reviewBusy ||
      extraction.busy ||
      workspaceModal.opening ||
      gestures.active ||
      cueMenu.active ||
      recovery.active,
    confirming: () =>
      // Legacy opening is task-gated; preserve its visible/closing confirmation gate.
      legacyDecision.visible ||
      legacyDecision.closing ||
      subtitleDecision.active ||
      createDecision.active ||
      projectExitDecision.active ||
      subtitleReferenceDecision.active ||
      projectReferenceDecision.active ||
      exchangeDecision.active ||
      reviewDecision.active ||
      reviewEncodingDecision.active ||
      reviewProjectDecision.active ||
      workspaceModal.active,
    run,
  });
  onMount(() => {
    const initialMedia = media.startPolling();
    startup.start(launching ? initialMedia : undefined, launchError);
    void recent.load();
    menus.startListening();
    if (nativeMenus) void opener.startListening();
    timeline.startPolling();
    videoLayout.mount(video!);
    recovery.startPolling();
    return on(
      document,
      'pointerdown',
      (event) => {
        subtitles.pluginSelection.enter(event.target, textEditor);
      },
      { capture: true },
    );
  });
</script>

<svelte:window
  bind:innerWidth={layout.workspaceWidth}
  bind:innerHeight={layout.viewportHeight}
  onblur={() => gestures.cancelHeld()}
  onkeyup={(event) => workspaceKeyup(event, gestures)}
  onfocusin={(event) => {
    subtitles.pluginSelection.enter(event.target, textEditor);
    navigation.focusEntered(event);
  }}
  onfocusout={() => (navigation.textFocused = false)}
  oncopy={(event) => workspaceClipboardEvent(event, keys)}
  onpaste={(event) => workspaceClipboardEvent(event, keys)}
  onkeydown={(event) => {
    if (
      event.key === 'Escape' &&
      !event.isComposing &&
      !workspaceModal.active &&
      directGesture.cancel()
    )
      event.preventDefault();
    else workspaceKeydown(event, keys);
  }}
/>
{#snippet mediaPrompt(video: boolean)}
  {#if !status.available}
    {interfaceText().t('playback:noVideo')}
  {:else if projects.path}
    {#if video}
      {interfaceText().t('playback:moved')}
    {:else}
      {interfaceText().t('playback:noMedia')}
    {/if}
  {:else}
    {#if video && nativeMenus}<span>
        {interfaceText().t('playback:drop')}
      </span>{/if}
    <button
      class={['open-media', { compact: !video }]}
      disabled={!workspace.canAct || media.pending}
      onclick={() => void workspace.run('openMedia')}
    >
      {interfaceText().t('playback:mediaAction')}
    </button>
  {/if}
{/snippet}
<main
  aria-busy={!workspace.canAct}
  class={{ 'start-visible': startVisible, 'startup-status': showStartupStatus }}
  style:--workspace-height={`${layout.workspaceHeight}px`}
  style:--workspace-min-height={`${layout.panes.minimum + 16}px`}
  style:--table-min-height={`${layout.panes.tableMinimum}px`}
>
  <WorkspaceToolbar
    onchanges={() => view.openReview('changes')}
    issueCount={!quality.stale && quality.view?.phase === 'ready'
      ? (issueReview.plan.view?.findings.length ?? quality.view.findingsCount)
      : null}
    onissues={() => view.openReview('issues')}
    recoveryAvailable={!startVisible &&
      (recovery.status.entries.length > 0 || !!recovery.warning)}
    onrecovery={() => void workspaceModal.open('recovery')}
    {chrome}
    ongroup={(group) => {
      commandGroup = group;
      void commands.open('actionMenu');
    }}
    {workspace}
    {media}
    {subtitles}
    {projects}
    {nativeMenus}
    diagnostics={view.diagnostics}
    bind:showScenes={scenes.showScenes}
    sceneState={scenes.sceneState}
    markersDirty={!!markers.status?.dirty}
  />
  {#if startVisible && launching}
    <div class="opening" role="status">
      {launchProgress.showUpdating ? interfaceText().t('start:opening') : ''}
    </div>
  {:else if startVisible}
    <StartScreen
      shortcuts={preferences.preferences.shortcuts}
      {workspace}
      {recovery}
      {recent}
      onrecent={(entry) => opener.recent(entry)}
      onopen={() => opener.pick()}
      onnew={() => workspace.run('createCue')}
      onimport={() => workspace.run('importLegacyProject')}
    />
  {/if}

  <div
    class={[
      'workspace',
      {
        'start-hidden': startVisible,
        custom: !!layout.custom,
        'editor-above': layout.preset === 'editorAbove',
      },
    ]}
    inert={startVisible}
    style:--custom-rows={layout.geometry.rows
      .flatMap((value, index) =>
        index < layout.geometry.gaps.length
          ? [`${value}px`, `${layout.geometry.gaps[index]}px`]
          : [`${value}px`],
      )
      .join(' ')}
    style:min-width={layout.custom
      ? `${layout.geometry.width + 16}px`
      : undefined}
    style:min-height={layout.custom
      ? `${layout.geometry.height + 16}px`
      : undefined}
    data-preset={layout.preset}
    bind:clientHeight={layout.workspaceHeight}
    style:--top-height={`${layout.panes.topPixels}px`}
    style:--editor-height={`${layout.panes.editorPixels}px`}
    style:--transport-height={`${layout.panes.transportPixels}px`}
  >
    <div class="top" style:--wave-width={`${layout.wavePct}%`}>
      <div
        class={['slot slot-waveform', { concealed: !waveformVisible }]}
        style={layout.panelStyle('waveform')}
        inert={!waveformVisible}
      >
        <WaveformPanel
          onToolbarHeight={(height) => (layout.waveToolbarHeight = height)}
          {mediaPrompt}
          ghosts={[...reviewGhosts, ...originalGhosts]}
          issues={quality.displayedIssues}
          qualityTiming={quality.view?.profile.timing ??
            preferences.timingSettings}
          {timeline}
          {gestures}
          {subtitles}
          {media}
          {workspace}
          preferences={preferences.preferences}
          timingSettings={preferences.timingSettings}
          markerStatus={markers.status}
          restoredScenes={scenes.restoredScenes}
          mediaPath={media.path}
          bind:showScenes={scenes.showScenes}
          bind:follow={timeline.follow}
          bind:sceneCuts={scenes.sceneCuts}
          bind:sceneControls={scenes.sceneControls}
          bind:waveHost
          onstate={(value) => {
            scenes.sceneState = value;
          }}
          ongesture={(active) => (timeline.interacting = active)}
          edgeActions={{
            start: plugins.handlerLabel('OnRangeStartDblClick'),
            end: plugins.handlerLabel('OnRangeStopDblClick'),
            preview: previewEdge,
          }}
          actions={{
            seek: (time: number) => seekMedia(mediaActions, time),
            selectCue: navigation.activateCue,
            openCueMenu: (x, y, id, inRange, clickedMs) =>
              cueMenu.open(x, y, id, inRange, { clickedMs }),
          }}
        />
      </div>
      <Splitter
        onstart={() => layout.beginDrag()}
        onend={() => layout.endDrag()}
        pane="waveform"
        value={layout.wavePct}
        onchange={(v) => layout.resizeWaveform(v)}
      />
      <div
        class={[
          'slot slot-video',
          {
            concealed:
              !!layout.custom &&
              !layout.custom.rows.some((row) => row.panels.includes('video')),
          },
        ]}
        style={layout.panelStyle('video')}
        inert={!!layout.custom &&
          !layout.custom.rows.some((row) => row.panels.includes('video'))}
      >
        <VideoPreview
          {subtitles}
          {formatText}
          editingBlocked={workspaceModal.active ||
            cueEditing.composing ||
            cueEditing.discarding}
          {mediaPrompt}
          {media}
          bind:video
          generation={subtitles.snapshot.generation}
          revision={subtitles.snapshot.revision}
          {timeline}
          cues={subtitles.snapshot.cues}
          selected={subtitles.selected}
          cuts={scenes.sceneCuts}
          disabled={workspace.busy ||
            workspace.confirming ||
            media.pending ||
            !workspace.ready}
          previousCut={scenes.sceneState.previous}
          nextCut={scenes.sceneState.next}
          oncut={(backwards) => scenes.sceneControls?.navigate(backwards)}
          onseek={(seconds) => void seekMedia(mediaActions, seconds)}
        />
      </div>
    </div>
    <Splitter
      onstart={() => layout.beginDrag()}
      onend={() => layout.endDrag()}
      pane="preview"
      value={(layout.panes.topPixels / layout.panes.paneHeight) * 100}
      onchange={(v) => layout.resizePreview(v)}
    />
    <div
      class={['slot slot-transport', { concealed: !transportVisible }]}
      style={layout.panelStyle('transport')}
      inert={!transportVisible}
    >
      <TransportBar
        {timingHint}
        context={actionContext}
        {workspace}
        {media}
        {timeline}
        {layout}
        {mediaActions}
        {gestures}
        {navigation}
        {cueEditing}
        {preferences}
        {scenes}
      />
    </div>
    <section
      class="subtitle-panel panel"
      aria-label={interfaceText().t('table:region')}
    >
      <div
        class={[
          'subtitle-review',
          { 'with-problems': view.problemsOpen || view.translationOpen },
        ]}
        style:--review-size={layout.reviewDivider
          ? `calc(${100 - layout.reviewDivider.value}% - 3px)`
          : undefined}
      >
        <div class="slot slot-cues" style={layout.panelStyle('cues')}>
          <CueTable
            findMatch={dialogs.findMatch}
            {review}
            ghosts={reviewGhosts}
            {subtitles}
            {quality}
            {tableView}
            {workspace}
            {layout}
            bind:list
            actions={{
              listScrolled: navigation.listScrolled,
              columns: () => void workspaceModal.open('columns'),
              openCueMenu: (x, y, id, row) =>
                cueMenu.open(x, y, id, false, { row }),
              selectCue: navigation.selectListRow,
              keepVisibleOnly: navigation.keepVisibleOnly,
              cueSelectionKey: (event, id) => {
                workspaceKeydown(event, keys);
                if (!event.defaultPrevented)
                  navigation.cueSelectionKey(event, id);
              },
              activateCue: (id) => navigation.activateCue(id, true),
            }}
          >
            {#snippet empty()}
              <FirstCue
                {matches}
                {workspace}
                editing={cueEditing}
                mediaLoaded={status.loaded}
                {waveformVisible}
                timingHint={transportVisible ? timingHint : ''}
                {extraction}
              />
            {/snippet}
            {#snippet controls()}
              <SubtitleToolbar
                {workspace}
                {subtitles}
                {preferences}
                {navigation}
              />
            {/snippet}
            {#snippet search()}
              {#if dialogs.finding}
                <FindBar
                  {workspace}
                  {dialogs}
                  {subtitles}
                  {navigation}
                  editor={textEditor}
                  playing={media.status.runState === 'running'}
                />
              {/if}
            {/snippet}
          </CueTable>
        </div>
        {#if view.problemsOpen}
          {#if layout.reviewDivider}
            <Splitter
              pane="review"
              value={layout.reviewDivider.value}
              divider={layout.reviewDivider}
              onchange={(v) => layout.resizeReview(v)}
              onreset={() => layout.resizeReview()}
            />
          {/if}
          <div class="slot slot-review" style={layout.panelStyle('review')}>
            <ReviewDock
              activity={workspace.activity}
              options={preferences.preferences.timingRepair}
              onoptions={(o) => {
                void preferences.saveRepair(o).catch((e) => {
                  workspace.notice = interfaceText().t('repair:saveFailed', {
                    message: String(e),
                  });
                });
              }}
              issueCount={issueReview.plan.view?.findings.length ??
                quality.view?.findingsCount ??
                0}
              {view}
              {subtitles}
              {tableView}
              mediaSession={() => media.status.session}
              context={timingContext}
              sceneKey={() => scenes.sceneState.qualityKey}
              previewIds={reviewPreviewIds}
              enabled={() =>
                (workspace.canAct || view.reviewBusy) &&
                !workspaceModal.active &&
                !timeline.interacting}
              onpreview={(value) => (dockPreview = value)}
              onaccepted={() => {
                workspace.notice = interfaceText().t('timing:accepted');
                quality.restart();
                if (view.reviewingFixes) {
                  const origin =
                    view.fixScope !== 'current' &&
                    view.returnCue?.generation === subtitles.snapshot.generation
                      ? view.returnCue.id
                      : subtitles.selected;
                  view.openReview('issues');
                  quality.followAfterRepair(
                    subtitles.snapshot,
                    origin,
                    subtitles.selected,
                  );
                }
              }}
              onclose={() => view.closeProblems()}
              onnavigate={(id, inspect) =>
                navigation.requestProblem(
                  id,
                  inspect,
                  view.reviewTab === 'issues' &&
                    (view.reviewingFixes
                      ? view.fixScope
                      : issueReview.scope) === 'selected',
                )}
              navigating={() =>
                navigation.reviewNavigating &&
                !workspace.confirming &&
                !timeline.interacting}
            >
              {#snippet issues(navigate)}
                <ProblemsPanel
                  ongroups={(id) => {
                    if (doc.cues.length)
                      void workspaceModal.open(
                        'timingGroups',
                        id ? [id] : null,
                      );
                  }}
                  groupConflict={!!doc.groupsConflict}
                  batch={issueReview}
                  policy={preferences.preferences.timingRepair}
                  cues={doc.cues}
                  onfixtiming={() => {
                    void dialogs.openTimingReview(
                      issueReview.timing ?? 'all',
                      false,
                      true,
                    );
                    if (view.reviewingFixes) view.fixScope = issueReview.scope;
                  }}
                  onapply={async (ids, origin) => {
                    if (
                      !workspace.canAct ||
                      subtitles.dirty ||
                      timeline.interacting ||
                      !subtitles.stateConfirmed
                    )
                      return;
                    const before = subtitles.snapshot;
                    const current = subtitles.selected;
                    let moved = false;
                    const mark = () => {
                      moved = true;
                    };
                    document.addEventListener('pointerdown', mark, true);
                    document.addEventListener('keydown', mark, true);
                    try {
                      await workspace.task(async () => {
                        if (!(await issueReview.plan.apply(ids, subtitles)))
                          return;
                        workspace.notice =
                          interfaceText().t('findings:applied');
                        quality.restart();
                        if (
                          !moved &&
                          view.problemsOpen &&
                          view.reviewTab === 'issues' &&
                          subtitles.selected === current &&
                          before.generation === subtitles.snapshot.generation
                        )
                          quality.followAfterRepair(
                            subtitles.snapshot,
                            origin,
                            current,
                          );
                      });
                    } finally {
                      document.removeEventListener('pointerdown', mark, true);
                      document.removeEventListener('keydown', mark, true);
                    }
                  }}
                  onedit={() => textEditor?.focus()}
                  fixes={cueFixes}
                  blockFix={subtitles.dirty}
                  onfixcue={() => fixCurrentCue('issues')}
                  onreviewcue={(rule, id) => {
                    if (id === subtitles.selected) {
                      const family = timingFamily(rule);
                      if (family)
                        void dialogs.openTimingReview(family, true, true);
                    }
                  }}
                  session={quality}
                  selected={subtitles.selected}
                  documentLoaded={doc.loaded}
                  disabled={workspace.busy ||
                    workspace.confirming ||
                    timeline.interacting}
                  onnavigate={navigate}
                  onlanguage={(operation) => void dialogs.openText(operation)}
                />
              {/snippet}
              {#snippet changes()}<ChangesPanel
                  {review}
                  frameRate={status.loaded ? status.nominalFrameRate : null}
                />{/snippet}
            </ReviewDock>
          </div>{/if}
        {#if view.translationOpen}<div
            class="slot slot-translation"
            style={layout.panelStyle('translation')}
          >
            <TranslationPanel
              {subtitles}
              session={translation}
              disabled={!workspace.canAct}
              onload={(copy) => void reference.run(copy ? 'copy' : 'attach')}
              onencoding={() => void reference.run('encoding')}
              onoffset={(offsetMs) => reference.run({ offsetMs })}
              onlanguages={(languages) => reference.run({ languages })}
              onmemory={(memory) => reference.run({ memory })}
              ondetach={() => void reference.run('detach')}
              onclose={() => (view.translationOpen = false)}
            />
          </div>{/if}
      </div>
    </section>
    <Splitter
      onstart={() => layout.beginDrag()}
      onend={() => layout.endDrag()}
      pane="editor"
      value={layout.preset === 'editorAbove'
        ? (layout.panes.editorPixels / layout.panes.paneHeight) * 100
        : 100 - (layout.panes.editorPixels / layout.panes.paneHeight) * 100}
      onchange={(v) =>
        layout.resizeEditor(layout.preset === 'editorAbove' ? 100 - v : v)}
    />
    <div
      class={[
        'slot slot-editor',
        {
          concealed:
            !!layout.custom &&
            !layout.custom.rows.some((row) => row.panels.includes('editor')),
        },
      ]}
      style={layout.panelStyle('editor')}
      inert={!!layout.custom &&
        !layout.custom.rows.some((row) => row.panels.includes('editor'))}
    >
      <CueEditor
        {review}
        reviewChange={review.selectedChange}
        shortcuts={preferences.preferences.shortcuts}
        editing={cueEditing}
        fixes={cueFixes}
        editorAbove={layout.preset === 'editorAbove'}
        onmove={() =>
          void layout.select(
            layout.preset === 'editorAbove' ? 'timing' : 'editorAbove',
          )}
        {subtitles}
        {media}
        {quality}
        {workspace}
        metrics={preferences.showQualityMetrics}
        draftTimeError={workspaceQuality.draft.error}
        bind:textEditor
        oneditorfocus={(value) => (navigation.editorFocused = value)}
        onmeasure={(part, height) => layout.measureEditor(part, height)}
        actions={{
          showCueIssues: () => void workspaceModal.open('cueIssues'),
          reviewIssue: reviewCueIssue,
          fixCurrentCue: () => fixCurrentCue('editor'),
          openAuthoring: (kind: AuthoringModal) => dialogs.openAuthoring(kind),
          chooseEncoding: () =>
            void workspace.task(async () => {
              if (
                (await subtitles.apply()) &&
                !subtitles.dirty &&
                subtitles.snapshot.decoding
              )
                await workspaceModal.open('encoding');
            }),
          formatSelection: () => void workspaceModal.open('selection'),
          formatText,
        }}
      />
    </div>
  </div>
  <FontDiagnostics {media} />
  <TooltipLayer owner={tooltips} context={actionContext} />
  {#if workspaceModal.identity === 'motion' && subtitles.cue}
    <MotionDialog
      {doc}
      cue={subtitles.cue}
      {status}
      settled={media.settledPosition}
      cuts={scenes.sceneCuts}
      onseek={(seconds) =>
        commandMedia(mediaActions, { kind: 'seek', seconds })}
      onapply={(version, id, motion, links) =>
        subtitles.applyMotion(version, id, motion, links)}
      onclose={() => workspaceModal.close()}
    />
  {/if}
  {#if workspaceModal.identity === 'lyrics' && subtitles.cue}
    <LyricsDialog
      waveformGeneration={timeline.wave &&
      !timeline.wave.running &&
      !timeline.wave.error
        ? timeline.wave.generation
        : null}
      {doc}
      cue={subtitles.cue}
      {status}
      settled={media.settledPosition}
      oncommand={(action) => commandMedia(mediaActions, action)}
      onapply={(version, cue, text) =>
        subtitles.command(
          {
            kind: 'edit',
            cueId: cue.id,
            startMs: cue.startMs,
            endMs: cue.endMs,
            text,
          },
          { version },
        )}
      onclose={() => workspaceModal.close()}
    />
  {/if}
  {#if workspaceModal.identity === 'block'}
    <BlockDialog
      {doc}
      {status}
      settled={media.settledPosition}
      cuts={scenes.sceneCuts}
      onseek={(seconds) =>
        commandMedia(mediaActions, { kind: 'seek', seconds })}
      onaccept={(id, version, keep) => subtitles.acceptBlock(id, version, keep)}
      onclose={() => workspaceModal.close()}
    />
  {/if}
  {#if workspaceModal.identity === 'variants'}
    <ReleaseDialog
      {doc}
      selected={subtitles.selected}
      saved={projects.release ?? null}
      projectPath={projects.path || undefined}
      onremember={projects.path
        ? (recipe) => {
            if (projects.path) projects.release = recipe;
          }
        : undefined}
      onclose={() => workspaceModal.close()}
    />
  {/if}
  {#if workspaceModal.identity === 'encoding' && doc.decoding}
    <EncodingDialog
      {doc}
      onchange={(version, change) =>
        subtitles.command(
          { kind: 'changeEncoding', change },
          { version, preserveDraft: change.kind === 'confirm' },
        )}
      onclose={() => workspaceModal.close()}
    />
  {/if}
  {#if workspaceModal.identity === 'placement' && subtitles.selected !== null}
    <PlacementDialog
      {doc}
      selected={subtitles.selected}
      {status}
      onapply={(version, cueId, placement) =>
        subtitles.command({ kind: 'placeCue', cueId, placement }, { version })}
      onclose={() => workspaceModal.close()}
    />
  {/if}
  {#if workspaceModal.identity === 'selection' && textEditor && subtitles.cue}
    <SelectionDialog
      {subtitles}
      editor={textEditor}
      onclose={() => workspaceModal.close()}
    />
  {/if}
  {#if workspaceModal.identity === 'timingGroups' && doc.cues.length}
    <TimingGroups
      {doc}
      selected={workspaceModal.groupIds?.[0] ?? subtitles.selected}
      groupIds={workspaceModal.groupIds}
      playhead={status.loaded && status.positionSeconds !== null
        ? Math.floor(status.positionSeconds * 1000)
        : null}
      frameRate={status.loaded ? status.nominalFrameRate : null}
      onapply={(target, rows) =>
        subtitles.command(
          { kind: 'assignGroups', rows, replaceStale: !!target.groupsConflict },
          { version: target, preserveDraft: true },
        )}
      onclose={() => workspaceModal.close()}
      onjump={async (target, id, start, end) => {
        await workspaceModal.close();
        if (
          subtitles.snapshot !== target ||
          !(await navigation.selectCue(id, 'replace', target)) ||
          subtitles.snapshot !== target
        )
          return;
        timeline.selectRange([start / 1000, end / 1000]);
        timeline.frameCue({ id, startMs: start, endMs: end, text: '' });
        if (status.loaded) await seekMedia(mediaActions, start / 1000);
      }}
    />
  {/if}
  {#if workspaceModal.identity === 'cueIssues'}<CueIssuesDialog
      {quality}
      cueId={subtitles.selected}
      onclose={async (showFile) => {
        await workspaceModal.close();
        quality.selectedOffset = 0;
        if (showFile) view.openReview('issues');
      }}
    />{/if}
  {#if workspaceModal.identity === 'columns'}<ColumnChooser
      {layout}
      styled={subtitles.styled}
      review={review.attached}
      onclose={() => workspaceModal.close()}
    />{/if}
  {#if workspaceModal.identity === 'arrange'}
    <ArrangePanels
      {layout}
      projectPath={projects.path}
      onsave={() => projects.saveView()}
      onclose={async () => {
        try {
          await videoLayout.flush();
        } catch (error) {
          workspace.report(error);
        }
        await workspaceModal.close();
      }}
    />
  {/if}
  {#if workspaceModal.identity === 'layout'}
    <LayoutPicker
      active={layout.preset}
      onclose={() => workspaceModal.close()}
      onselect={async (preset) => {
        await workspaceModal.close();
        if (workspace.canAct) await layout.select(preset);
      }}
    />
  {/if}
  {#if commandMode}
    <ActionBrowser
      shortcuts={preferences.preferences.shortcuts}
      mode={commandMode}
      group={commandMode === 'actionMenu' ? commandGroup : null}
      context={actionContext}
      cues={doc.cues}
      onaction={browserAction}
      pluginActions={plugins.actions}
      onplugin={previewPlugin}
      oncue={(id) => commands.selectCue(id)}
      onclose={() => workspaceModal.close()}
    />
  {/if}
  <WorkspaceFooter
    {launching}
    markersDirty={!!markers.status?.dirty}
    checkError={quality.error || quality.projectionError}
    checkDetail={quality.error ? quality.detail : quality.projectionDetail}
    {workspace}
    {media}
    {gestures}
    {timeline}
    {extraction}
    documentGeneration={subtitles.snapshot.generation}
    saveWarning={subtitles.snapshot.saveWarning ?? null}
    {matches}
    showExtraction={!subtitles.snapshot.loaded &&
      !!layout.custom &&
      !layout.custom.rows.some((row) => row.panels.includes('cues'))}
  />
  {#if workspace.ready && preferences.recovery.showNotice}
    <SettingsNotice
      recovery={preferences.recovery}
      disabled={!workspace.canAct}
      review={() => {
        preferences.recovery.requested = true;
        void run('settings');
      }}
    />
  {:else if workspace.ready}
    <UpdateNotice
      session={updates}
      askForConsent={startVisible &&
        !launching &&
        !preferences.recovery.blocksUpdates &&
        automaticUpdates == null}
      disabled={!workspace.canAct}
    />
  {/if}
  <PlaybackDiagnostics
    {workspace}
    {media}
    {timeline}
    diagnostics={view.diagnostics}
    bind:hardware={media.hardware}
  />
  {#if createDecision.visible && createDecision.payload}<CreateProjectDialog
      prompt={createDecision.payload}
      onclose={(choice) => void createDecision.answer(choice)}
    />{/if}
  {#if subtitleReferenceDecision.payload}
    <SubtitleReferenceDialog
      prompt={subtitleReferenceDecision.payload}
      onchoose={(choice) => void subtitleReferenceDecision.answer(choice)}
    />
  {/if}
  <WorkspaceDecisions
    mediaLoaded={media.status.loaded}
    {subtitles}
    {subtitleDecision}
    {projectExitDecision}
    {projectReferenceDecision}
    bind:confirmation
  />
  {#if workspaceModal.identity === 'shift' && dialogs.shiftTarget}
    <ReviewShift
      target={dialogs.shiftTarget}
      {subtitles}
      activity={workspace.activity}
      filteredIds={() => tableView.filteredScopeIds}
      playhead={() => media.pausedCursorMs}
      mediaSession={() => media.status.session}
      context={shiftContext}
      previewIds={reviewPreviewIds}
      onpreview={(value) => (shiftPreview = value)}
      onclose={(accepted) => void dialogs.closeShift(accepted)}
    />
  {/if}
  <WorkspaceDialogs
    recovery={preferences.recovery}
    {plugins}
    {updates}
    {quality}
    {dialogs}
    {subtitles}
    {media}
    mediaPath={media.path}
    qualityContext={preferences.qualityContext}
    sceneState={scenes.sceneState}
    preferences={preferences.preferences}
  />
  <WorkspaceLegacyImport {legacyDecision} {media} {projects} />
  {#if workspaceModal.identity === 'recovery'}
    <RecoveryDialog
      {recovery}
      {workspace}
      onclose={() => workspaceModal.close()}
      onchoose={async (id, copy) => {
        await workspaceModal.close();
        await recovery.choose(id, copy);
      }}
    />
  {/if}
  {#if cueMenu.context && cueMenu.items.length}
    {#key cueMenu.context.invocation}
      <CueContextMenu
        x={cueMenu.context.x}
        y={cueMenu.context.y}
        items={cueMenu.items}
        scope={cueMenu.context.group && cueMenu.context.tableIds
          ? tableView.selectionScope(new Set(cueMenu.context.tableIds))
          : null}
        onchoose={(action) => void cueMenu.choose(action)}
        onclose={() => void cueMenu.close()}
      />
    {/key}
  {/if}
</main>

{#if workspaceModal.identity === 'extraction'}<ExtractionDialog
    session={extraction}
  />{/if}
{#if exchangeDecision.visible && exchangeDecision.payload}<ExchangeDialog
    prompt={exchangeDecision.payload}
    onchoose={(answer) => void exchangeDecision.answer(answer)}
  />{/if}
{#if reviewEncodingDecision.visible && reviewEncodingDecision.payload}
  {#key reviewEncodingDecision.payload.path}
    <ReviewEncodingDialog
      prompt={reviewEncodingDecision.payload}
      onchoose={(answer) => void reviewEncodingDecision.answer(answer)}
    />
  {/key}
{/if}
{#if reviewDecision.visible && reviewDecision.payload}<SwapDialog
    path={reviewDecision.payload}
    onchoose={(choice) => void reviewDecision.answer(choice)}
  />{/if}

{#if reviewProjectDecision.visible}<SaveReviewDialog
    onchoose={(choice) => void reviewProjectDecision.answer(choice)}
  />{/if}

<style>
  .open-media {
    font-size: var(--font-size-sm);
    color: var(--text);
  }
  .open-media.compact {
    padding: 1px 8px;
  }
  main {
    height: 100dvh;
    min-height: 610px;
    display: grid;
    grid-template-rows:
      minmax(40px, auto) minmax(var(--workspace-min-height), 1fr)
      max-content auto;
    isolation: isolate;
    overflow: auto;
  }

  .opening {
    /* Like Start, paint above the zero-size video surface's shadow. */
    z-index: 2;
    overflow-wrap: anywhere;
    align-self: center;
    text-align: center;
    color: var(--text-muted);
  }
  main.start-visible {
    grid-template-rows:
      minmax(40px, auto) minmax(0, 1fr) max-content
      auto;
  }
  .workspace.start-hidden {
    position: absolute;
    width: 0;
    height: 0;
    min-width: 0 !important;
    min-height: 0 !important;
    visibility: hidden;
    pointer-events: none;
  }
  /* The zero-size surface paints the window backdrop while Start is open. */
  .workspace.start-hidden :global(.video-space) {
    visibility: visible;
    position: fixed;
    width: 0;
    height: 0;
  }
  .workspace.start-hidden :global(.video-space > *) {
    visibility: hidden;
  }

  .workspace {
    display: grid;
    grid-template-areas: 'preview' 'previewResize' 'transport' 'cues' 'editorResize' 'editor';
    grid-template-rows:
      var(--top-height) 6px var(--transport-height) minmax(
        var(--table-min-height),
        1fr
      )
      6px var(--editor-height);
    min-height: 0;
    padding: 8px;
    gap: 0;
  }

  .workspace.editor-above {
    grid-template-areas: 'preview' 'previewResize' 'transport' 'editor' 'editorResize' 'cues';
    grid-template-rows:
      var(--top-height) 6px var(--transport-height) var(--editor-height)
      6px minmax(var(--table-min-height), 1fr);
  }
  .workspace :global(.transport) {
    grid-area: transport;
  }
  .workspace :global(.editor) {
    grid-area: editor;
  }
  .workspace > :global([data-splitter='preview']) {
    grid-area: previewResize;
  }
  .workspace > :global([data-splitter='editor']) {
    grid-area: editorResize;
  }
  .top {
    grid-area: preview;
    display: grid;
    grid-template-columns: var(--wave-width) 6px minmax(150px, 1fr);
    min-height: 0;
  }

  .panel {
    background: var(--surface-panel);
    position: relative;
    z-index: 2;
    min-width: 0;
    min-height: 0;
    overflow: hidden;
  }

  .subtitle-panel {
    grid-area: cues;
    display: flex;
    flex-direction: column;
  }

  .subtitle-review {
    display: flex;
    flex: 1;
    min-height: 0;
  }

  /* A scaled desktop can be smaller than the normal three-pane workspace.
     Keep every control reachable by scrolling instead of clipping fixed rows.
     This changes presentation only; drafts and accepted state stay mounted. */
  @media (max-width: 799px), (max-height: 609px) {
    main,
    main.start-visible {
      height: auto;
      min-height: 100dvh;
      grid-template-rows: auto;
      overflow: visible;
    }

    /* The footer would otherwise be below the entire recent work list. */
    main.start-visible.startup-status > :global(footer) {
      grid-row: 2;
    }
    main.start-visible.startup-status > :global(footer .message) {
      min-height: 3lh;
    }

    .workspace {
      grid-template-areas: 'preview' 'transport' 'cues' 'editor';
      grid-template-rows: auto auto minmax(320px, auto) minmax(210px, auto);
      gap: 8px;
    }

    .workspace.editor-above {
      grid-template-areas: 'preview' 'transport' 'editor' 'cues';
      grid-template-rows: auto auto minmax(210px, auto) minmax(320px, auto);
    }

    .workspace > :global(.splitter) {
      display: none;
    }

    .top {
      height: 200px;
    }

    .subtitle-panel {
      height: 360px;
    }

    /* The stacked review dock needs its own scrollable space below the table. */
    .subtitle-panel:has(.slot-review, .slot-translation) {
      height: 544px;
    }
    /* Loading a reference or expanding a cue must not resize the cue list. */
    .workspace:not(.custom) .slot-translation > :global(.translation) {
      flex: 0 0 264px;
      min-width: 0;
      width: 100%;
    }
    .workspace:not(.custom) .subtitle-review :global([data-splitter='review']) {
      display: none;
    }
    .subtitle-review {
      --review-stacked: 264px;
      flex-direction: column;
    }
  }

  @media (max-width: 799px) {
    .top {
      height: auto;
      grid-template-columns: minmax(0, 1fr);
      grid-template-rows: 180px 180px;
      gap: 8px;
    }

    .top > :global(.splitter) {
      display: none;
    }
  }

  .slot {
    display: contents;
  }
  .workspace.custom {
    grid-template-columns: repeat(100, minmax(0, 1fr));
    grid-template-rows: var(--custom-rows);
    grid-template-areas: none;
    row-gap: 0;
    position: relative;
  }
  .custom .top,
  .custom .subtitle-panel,
  .custom .subtitle-review {
    display: contents;
  }
  .custom :global(.splitter:not([data-splitter='review'])) {
    display: none;
  }
  .custom .slot {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
  }
  .custom .slot:not(.slot-video) {
    background: var(--surface-panel);
    position: relative;
    z-index: 2;
    overflow: hidden;
  }
  .custom .slot > :global(*) {
    flex: 1;
    min-width: 0;
    min-height: 0;
    width: auto;
  }
  .custom .slot.slot-transport > :global(.transport) {
    flex: none;
  }
  .custom
    .slot.slot-video.concealed
    :global(.video-panel > :not(.video-space)) {
    display: none;
  }
  .custom .slot.slot-video.concealed :global(.video-space) {
    position: absolute;
    width: 0;
    height: 0;
  }
</style>
