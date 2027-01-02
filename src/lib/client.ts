import { localizePluginReview } from './authoring/plugin-messages';
import { cueRefusal } from './cues/cue-refusal';
import { DiagnosticError } from './ui/error-message';
import { createFailureText, projectFailureText } from './project/save-failure';
import { ExtractionError } from './extraction/failure';
import { reconcileEdit, type EditBase } from './document/reconcile-edit';
import { documentFailureText } from './document/failure-text';
import { FileDialogError, fileDialogLabels } from './i18n/file-dialogs';
import { interfaceLocale, interfaceText } from './i18n/interface.svelte';
import { documentDir } from '@tauri-apps/api/path';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { shortcutPreset } from './workspace/shortcut-settings';
import { defaultLayout } from './layout/layout-presets';
import { commands, events } from './generated/ipc';
import type * as IPC from './generated/ipc';
import { convertFileSrc, isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { defaultTiming } from './timing/magnetic-timing';
import { defaultQualityProfile } from './generated/quality-defaults';

export type DocumentAction = IPC.visualsubforge_document_Action_Deserialize;
export type DocumentCommandError =
  IPC.visualsubforge_document_CommandError_Serialize;
/** Retain the wire details when presenting localized recovery guidance. */
export class DocumentFailure extends Error {
  constructor(readonly detail: DocumentCommandError) {
    super(documentFailureText(detail, interfaceText()));
    this.name = 'DocumentFailure';
  }
}
function documentFailure(value: unknown): unknown {
  if (typeof value !== 'object' || value === null) return value;
  const error = value as Partial<DocumentCommandError>;
  if (
    (error.kind === 'staleRevision' ||
      error.kind === 'documentReplaced' ||
      error.kind === 'rejected' ||
      error.kind === 'outcomeUnknown') &&
    typeof error.message === 'string'
  )
    return new DocumentFailure(error as DocumentCommandError);
  return value;
}
export type DocumentSnapshot = IPC.visualsubforge_document_Snapshot_Serialize;
export type ClipboardPlacement = Parameters<typeof commands.pasteCues>[2];
export type CuePasteReply = Awaited<ReturnType<typeof commands.pasteCues>>;
function transferFailure(error: unknown): never {
  const failure = documentFailure(error);
  if (failure instanceof DocumentFailure) throw failure;
  throw new DocumentFailure({ kind: 'outcomeUnknown', message: String(error) });
}
export const copyReviewChange = commands.copyReviewChange;
export function copyCues(
  doc: Pick<DocumentSnapshot, 'generation' | 'revision'>,
  ids: number[],
) {
  return commands
    .copyCues(doc.generation, doc.revision, ids)
    .catch(transferFailure);
}
export function pasteCues(
  doc: Pick<DocumentSnapshot, 'generation' | 'revision'>,
  placement: ClipboardPlacement,
) {
  return commands
    .pasteCues(doc.generation, doc.revision, placement)
    .catch(transferFailure);
}
export type CueEndFitConfirmation = NonNullable<
  Parameters<typeof commands.fitCueEnd>[4]
>;
export function fitCueEnd(
  doc: Pick<DocumentSnapshot, 'generation' | 'revision'>,
  session: number,
  cueId: number,
  confirmation: CueEndFitConfirmation | null,
) {
  return commands
    .fitCueEnd(session, doc.generation, doc.revision, cueId, confirmation)
    .catch(transferFailure);
}
export const cueGroupActions = async (
  document: Pick<DocumentSnapshot, 'generation' | 'revision'>,
  ids: number[],
) => {
  const result = await commands
    .cueGroupActions(document.generation, document.revision, ids)
    .catch((cause: unknown) => {
      throw new DiagnosticError(
        interfaceText().t('cueMenu:groupFailed'),
        cause,
      );
    });
  const translate = (reason: typeof result.mergeRun) =>
    reason === null ? null : cueRefusal(reason, interfaceText());
  return {
    mergeRun: translate(result.mergeRun),
    mergeAsDialog: translate(result.mergeAsDialog),
    deleteMany: translate(result.deleteMany),
  };
};
export type CueGroupActions = Awaited<ReturnType<typeof cueGroupActions>>;
export const cueSplitMidpoint = (
  document: Pick<DocumentSnapshot, 'generation' | 'revision'>,
  id: number,
) =>
  commands
    .cueSplitMidpoint(document.generation, document.revision, id)
    .catch((cause: unknown) => {
      throw cueRefusal(cause, interfaceText());
    });
export type Cue = IPC.visualsubforge_document_CueView_Serialize;
export type RecoveryStatus =
  IPC.visualsubforge_document_RecoveryStatus_Serialize;
export type TranslationAction = Parameters<
  typeof commands.translationAction
>[0];
export type TranslationReply = Awaited<
  ReturnType<typeof commands.translationAction>
>;
export type TranslationKey = TranslationReply['key'];
export type TranslationLanguages = NonNullable<
  TranslationReply['context']
>['languages'];
export const translationAction = (action: TranslationAction) =>
  commands.translationAction(action);
export type TimingPreset = IPC.visualsubforge_timing_preset_Preset;
export type TimingSettings = IPC.visualsubforge_timing_preset_Settings;
export type MediaAction = IPC.visualsubforge_media_Action;
export type MediaStatus = IPC.visualsubforge_media_Status_Serialize;
export type WorkspaceAction = IPC.visualsubforge_desktop_WorkspaceAction;
export type FileChoice = IPC.visualsubforge_desktop_FileChoice;
export type MenuState = IPC.visualsubforge_desktop_MenuState;
export type WaveformView = IPC.visualsubforge_waveform_WaveformView_Serialize;
export type SceneMode = IPC.visualsubforge_scenes_Mode;
export const projectRestoreMediaMarkers = (token: number, session: number) =>
  commands.projectRestoreMediaMarkers(token, session);
export const sceneMarkerStatus = (session: number) =>
  commands.sceneMarkerStatus(session);
export type MarkerStatus = Awaited<ReturnType<typeof sceneMarkerStatus>>;
export type MarkerSource = Parameters<typeof commands.sceneMarkerTarget>[2];
export const sceneMarkerTarget = (
  session: number,
  anchorMs: number,
  source: MarkerSource,
  snapMs: number,
) => commands.sceneMarkerTarget(session, anchorMs, source, snapMs);
export type MarkerTarget = Awaited<ReturnType<typeof sceneMarkerTarget>>;
export const sceneMarkerEdit = (
  target: MarkerTarget,
  action: 'add' | 'remove',
  document: Pick<DocumentSnapshot, 'generation' | 'revision'>,
) =>
  commands.sceneMarkerEdit(
    target,
    action,
    document.generation,
    document.revision,
  );
export type SceneView = IPC.visualsubforge_scenes_SceneView_Serialize;
export type SceneSnapshot = SceneView['snapshot'];
export type ResyncView = Awaited<ReturnType<typeof commands.resyncView>>;
export type TimingFixView = Awaited<ReturnType<typeof commands.timingFixView>>;
export type TimingFixInput = Parameters<typeof commands.timingFixStart>[3];
export type TimingFixOptions = TimingFixInput['options'];
export type TimingFamilies = TimingFixInput['families'];
export type StatisticsView = Awaited<
  ReturnType<typeof commands.statisticsView>
>;
export type StatisticsSelection = Parameters<
  typeof commands.statisticsStart
>[3];
export type StatisticsSummary = NonNullable<StatisticsView['summary']>;
export const statisticsStart = (
  session: number,
  document: Pick<DocumentSnapshot, 'generation' | 'revision'>,
  selection: StatisticsSelection,
) =>
  commands.statisticsStart(
    session,
    document.generation,
    document.revision,
    selection,
  );
type SceneReadError =
  | IPC.visualsubforge_statistics_StatisticsViewError
  | IPC.visualsubforge_timing_review_TimingApplyError;
export class SceneReviewFailure extends Error {
  constructor(
    readonly kind: SceneReadError['kind'],
    message: string,
  ) {
    super(message);
  }
}
function sceneReviewFailure(value: unknown): never {
  if (
    value &&
    typeof value === 'object' &&
    'kind' in value &&
    'message' in value &&
    typeof value.message === 'string' &&
    (value.kind === 'sceneSuperseded' ||
      value.kind === 'sceneChanged' ||
      value.kind === 'publicationRace' ||
      value.kind === 'other')
  ) {
    throw new SceneReviewFailure(value.kind, value.message);
  }
  throw value;
}
export const statisticsView = (id: number, offset = 0, limit = 100) =>
  commands.statisticsView(id, offset, limit).catch(sceneReviewFailure);
export async function statisticsCancel(id: number): Promise<void> {
  await commands.statisticsCancel(id);
}

// A rejected command is a VSF failure. Plugin-supplied results and messages
// travel in successful replies and must remain literal.
function pluginCommandFailure(
  key:
    | 'inspectFailed'
    | 'startFailed'
    | 'viewFailed'
    | 'textFailed'
    | 'cancelFailed',
) {
  return (cause: unknown): never => {
    throw new DiagnosticError(interfaceText().t(key, { ns: 'plugins' }), cause);
  };
}
export const pluginInspect = (root: string) =>
  commands.pluginInspect(root).catch(pluginCommandFailure('inspectFailed'));
export const automaticChoices = commands.automaticChoices;
export const automaticChoicesSave = commands.automaticChoicesSave;
export type AutomaticChoice = Awaited<
  ReturnType<typeof automaticChoices>
>[number];
export const pluginChoices = commands.pluginChoices;
export const pluginChoicesSave = commands.pluginChoicesSave;
export type PluginChoice = Awaited<ReturnType<typeof pluginChoices>>[number];
export type PluginInput = Parameters<typeof commands.pluginStart>[4];
type PluginPage = Awaited<ReturnType<typeof commands.pluginView>>;
export type PluginReview = Omit<PluginPage, 'general'> & {
  general:
    | (NonNullable<PluginPage['general']> & {
        originalActions?: Record<string, string>;
        columnLabels?: string[];
      })
    | null;
};
export type PluginTextChunk = Awaited<ReturnType<typeof commands.pluginText>>;
export const pluginStart = (
  session: number,
  document: Pick<DocumentSnapshot, 'generation' | 'revision'>,
  path: string,
  input: PluginInput,
) =>
  commands
    .pluginStart(session, document.generation, document.revision, path, input)
    .catch(pluginCommandFailure('startFailed'));
export const pluginView = (
  id: number,
  findingsOffset = 0,
  changesOffset = 0,
  limit = 100,
) =>
  commands
    .pluginView(id, findingsOffset, changesOffset, limit)
    .then((view) => localizePluginReview(view, interfaceLocale()))
    .catch(pluginCommandFailure('viewFailed'));
export const pluginText = (
  id: number,
  row: number,
  after: boolean,
  offset = 0,
  limit = 65536,
) =>
  commands
    .pluginText(id, row, after, offset, limit)
    .catch(pluginCommandFailure('textFailed'));
export const pluginAccept = (id: number, input: PluginInput) =>
  commands.pluginAccept(id, input).catch((cause: unknown) => {
    const t = interfaceText().getFixedT(null, 'plugins');
    if (
      cause &&
      typeof cause === 'object' &&
      'kind' in cause &&
      'detail' in cause &&
      typeof cause.detail === 'string'
    ) {
      if (cause.kind === 'packageChanged')
        throw new DiagnosticError(t('acceptChanged'), cause);
      if (cause.kind === 'refused')
        throw new DiagnosticError(t('acceptRefused'), cause);
    }
    throw new DiagnosticError(t('acceptFailed'), cause);
  });
export async function pluginCancel(id: number): Promise<void> {
  await commands.pluginCancel(id).catch(pluginCommandFailure('cancelFailed'));
}

export type StyleForm = Awaited<ReturnType<typeof commands.styleForm>>;
export type StyleReview = Awaited<ReturnType<typeof commands.styleView>>;
export type StyleOperation = Parameters<typeof commands.styleStart>[2];
export const fontFamilies = () => commands.fontFamilies();
export const styleForm = (
  document: Pick<DocumentSnapshot, 'generation' | 'revision'>,
  name: string | null,
) => commands.styleForm(document.generation, document.revision, name);
export const styleStart = (
  document: Pick<DocumentSnapshot, 'generation' | 'revision'>,
  operation: StyleOperation,
) => commands.styleStart(document.generation, document.revision, operation);
export const styleView = (id: number) => commands.styleView(id);
export async function styleCancel(id: number): Promise<void> {
  await commands.styleCancel(id);
}
export const styleAccept = (id: number) => commands.styleAccept(id);

export type FontReview = Awaited<ReturnType<typeof commands.fontView>>;
export type FontOperation = Parameters<typeof commands.fontStart>[2];
export type FontInventory = NonNullable<FontReview['inventory']>;
export type FontEntry = FontInventory['entries'][number];
export const fontStart = (
  document: Pick<DocumentSnapshot, 'generation' | 'revision'>,
  operation: FontOperation,
) => commands.fontStart(document.generation, document.revision, operation);
export const fontView = (id: number) => commands.fontView(id);
export async function fontCancel(id: number): Promise<void> {
  await commands.fontCancel(id);
}
export const fontAccept = (id: number) => commands.fontAccept(id);

export type ConversionReview = Awaited<
  ReturnType<typeof commands.conversionView>
>;
export type ConversionOptions = Parameters<typeof commands.conversionStart>[2];
export const conversionStart = (
  document: Pick<DocumentSnapshot, 'generation' | 'revision'>,
  options: ConversionOptions,
  studio: StlRequest | null = null,
) =>
  commands.conversionStart(
    document.generation,
    document.revision,
    options,
    studio,
  );
export type StlRequest = NonNullable<
  Parameters<typeof commands.conversionStart>[3]
>;
export type StlProof = Awaited<ReturnType<typeof commands.stlProof>>;
export const stlCueLayout = (
  generation: number,
  revision: number,
  cueId: number,
) => commands.stlCueLayout(generation, revision, cueId);
export const stlProof = (id: number) => commands.stlProof(id);
export const stlSave = (id: number, path: string) => commands.stlSave(id, path);
export const conversionView = (id: number) => commands.conversionView(id);
export async function conversionCancel(id: number): Promise<void> {
  await commands.conversionCancel(id);
}
export async function conversionPublish(
  id: number,
  path: string,
): Promise<void> {
  await commands.conversionPublish(id, path);
}

export type TextView = Awaited<ReturnType<typeof commands.textView>>;
export type TextOperation = Parameters<typeof commands.textStart>[2];
export type TextTarget = Parameters<typeof commands.textAccept>[1];
export type TextFormat = Parameters<typeof commands.textFormat>[3];
export type TextFormattingContext = Parameters<typeof commands.textFormat>[4];

export const textStart = (
  document: Pick<DocumentSnapshot, 'generation' | 'revision'>,
  operation: TextOperation,
) => commands.textStart(document.generation, document.revision, operation);
export const textView = (id: number, offset = 0, limit = 100) =>
  commands.textView(id, offset, limit);
export const textMatches = (
  id: number,
  cueIndex: number,
  offset = 0,
  limit = 100,
) => commands.textMatches(id, cueIndex, offset, limit);
export async function textCancel(id: number): Promise<void> {
  await commands.textCancel(id);
}
export const textAccept = (id: number, target: TextTarget = null) =>
  commands.textAccept(id, target);
export function placementFrame(session: number, clock: number) {
  return convertFileSrc(String(session) + '-' + String(clock), 'vsfframe');
}
export const { blockStart, blockView, blockAccept, blockCancel } = commands;
export type BlockSummary = NonNullable<Awaited<ReturnType<typeof blockView>>>;
export const releasePrepare = commands.releasePrepare;
export const releaseCancel = commands.releaseCancel;
export const releasePublish = commands.releasePublish;
export type ReleaseRequest = Parameters<typeof releasePrepare>[3];
export type ReleaseRecipe = ReleaseRequest['recipe'];
export type ReleaseSummary = Awaited<ReturnType<typeof releasePrepare>>;
export type ReleaseWrite = Awaited<ReturnType<typeof releasePublish>>[number];
export async function chooseReleaseFolder(current: string) {
  const text = interfaceText();
  try {
    return await commands.chooseFile('projectFolder', current || null, {
      title: text.t('conversion:releaseFolder'),
      filter: '',
    });
  } catch (cause) {
    throw new FileDialogError(cause, text);
  }
}
export const encodingSamples = commands.encodingSamples;
export type EncodingSample = Awaited<
  ReturnType<typeof encodingSamples>
>[number];
export type Codec = EncodingSample['codec'];
export const { motionApply } = commands;
type WireMotionView = NonNullable<
  Awaited<ReturnType<typeof commands.motionView>>[number]
>;
export type Motion = Omit<WireMotionView['motion'], 'start' | 'end'> & {
  start: [number, number] | null;
  end: [number, number] | null;
};
export type MotionView = Omit<WireMotionView, 'motion'> & { motion: Motion };
export async function motionView(
  ...args: Parameters<typeof commands.motionView>
): Promise<(MotionView | null)[]> {
  const views = await commands.motionView(...args);
  function point(value: WireMotionView['motion']['start']): Motion['start'] {
    if (!value) return null;
    if (!value.every(Number.isFinite)) throw new Error('Invalid motion');
    return [value[0]!, value[1]!];
  }
  return views.map(
    (v) =>
      v && {
        ...v,
        motion: {
          ...v.motion,
          start: point(v.motion.start),
          end: point(v.motion.end),
        },
      },
  );
}
export const lyricReview = commands.lyricReview;
export type LyricSegment = Awaited<
  ReturnType<typeof lyricReview>
>['segments'][number];
type WirePlacement = Awaited<ReturnType<typeof commands.cuePlacement>>;
export type Placement = Omit<WirePlacement['placement'], 'point'> & {
  point: [number, number] | null;
};
export type PlacementView = Omit<WirePlacement, 'placement'> & {
  placement: Placement;
};
export async function cuePlacement(
  ...args: Parameters<typeof commands.cuePlacement>
): Promise<PlacementView> {
  const data = await commands.cuePlacement(...args);
  const point = data.placement.point;
  // Serde represents non-finite floats as null. Never draw one at (0,0).
  if (
    point &&
    (point[0] === null || point[1] === null || !point.every(Number.isFinite))
  )
    throw new Error('Invalid placement');
  return {
    ...data,
    placement: {
      ...data.placement,
      point: point ? [point[0]!, point[1]!] : null,
    },
  };
}
export const textSelection = commands.textSelection;
export type SelectionView = Awaited<ReturnType<typeof textSelection>>;
export type SelectionProperty = NonNullable<
  Parameters<typeof textSelection>[5]
>[0];
export const textFormat = (
  text: string,
  start: number,
  end: number,
  style: TextFormat,
  context: TextFormattingContext = null,
) => commands.textFormat(text, start, end, style, context);
export type ProjectOptions = IPC.visualsubforge_project_Options_Deserialize;
export type LegacyImportReview = Awaited<
  ReturnType<typeof commands.projectImportView>
>;
export type LegacyImportRequest = Parameters<
  typeof commands.projectImportStart
>[0];
export const projectImportStart = (request: LegacyImportRequest) =>
  commands.projectImportStart(request);
export const projectImportView = (id: number) => commands.projectImportView(id);
export async function projectImportCancel(id: number): Promise<void> {
  await commands.projectImportCancel(id);
}
export async function projectImportPublish(
  id: number,
  path: string,
): Promise<void> {
  await commands.projectImportPublish(id, path);
}
export type ProjectData = IPC.visualsubforge_project_Project_Serialize;
export type SavedScenes = IPC.visualsubforge_scenes_Saved_Deserialize;
export type OpenedProject = IPC.visualsubforge_project_store_Opened_Serialize;
export type ProjectAttachment =
  IPC.visualsubforge_project_store_Attachment_Serialize;
export type SaveProjectRequest =
  IPC.visualsubforge_project_SaveRequest_Deserialize;
export type ShortcutPreferences =
  IPC.visualsubforge_preferences_shortcuts_Shortcuts;
export type ShortcutBinding = IPC.visualsubforge_preferences_shortcuts_Binding;
export type ShortcutMode = IPC.visualsubforge_preferences_shortcuts_Mode;
export type Preferences = IPC.visualsubforge_preferences_Preferences_Serialize;
export type QualityProfile =
  IPC.vsf_application_quality_profile_Profile_Serialize;
export type QualityView = IPC.visualsubforge_quality_check_View_Serialize;
export type QualityRequest = IPC.visualsubforge_quality_check_Request;
export type QualityMetric = QualityView['metrics'][number];
export type TimingMetric = Awaited<ReturnType<typeof commands.timingMetric>>;
export const readTimingMetric = commands.timingMetric;
export type QualityDraft = IPC.visualsubforge_quality_check_Draft;
export type QualityRule = NonNullable<QualityRequest['rule']>;
export type QualitySettingsData = Awaited<
  ReturnType<typeof commands.qualitySettings>
>;
export type SceneDetail = IPC.media_analysis_scenes_Detail;
type ImportedTimingPreset = IPC.visualsubforge_timing_preset_Imported;
type TraceInput = IPC.visualsubforge_workflow_trace_InputEvent_Deserialize;

// Read once; diagnostics never delay a document request or alter its result.
// The native process explicitly opts in with VSF_WORKFLOW_TRACE=1.
let traceWorkflow = false;
if (isTauri()) {
  void commands
    .workflowTraceEnabled()
    .then((enabled) => (traceWorkflow = enabled))
    .catch(() => {});
}

// Observe only explicit Apply inputs; never retain the DOM event or cue text.
// Event creation, handler delivery and wall-clock correlation remain distinct.
export function traceApplyInput(
  event: Event,
  document: Pick<DocumentSnapshot, 'generation' | 'revision'>,
): void {
  if (!traceWorkflow || (event.type !== 'click' && event.type !== 'keydown'))
    return;
  const monoBeforeMs = performance.now();
  const wallUnixMs = Date.now();
  const monoAfterMs = performance.now();
  const sample: TraceInput = {
    generation: document.generation,
    beforeRevision: document.revision,
    eventType: event.type,
    trusted: event.isTrusted,
    eventMonoMs: event.timeStamp,
    timeOriginMs: performance.timeOrigin,
    monoBeforeMs,
    wallUnixMs,
    monoAfterMs,
  };
  // Submit after the synchronous action handler has dispatched its real work.
  // Diagnostic failure must never change whether that edit succeeds.
  queueMicrotask(() => {
    void commands.workflowTraceInput(sample).catch(() => {});
  });
}

export const emptyStatus: MediaStatus = {
  session: 0,
  available: false,
  loaded: false,
  paused: true,
  loopActive: false,
  runState: 'idle',
  displayedFrameSeconds: null,
  framePreviewAvailable: false,
  videoStream: null,
  seeking: false,
  queuedAudioClock: false,
  positionSeconds: null,
  durationSeconds: null,
  nominalFrameRate: null,
  audioTrack: null,
  audioTracks: [],
  avSyncSeconds: null,
  renderedFrames: 0,
  swapCounterAvailable: false,
  videoOutputConfigured: false,
  surfaceAboveWebview: false,
  hardwareDecoder: null,
  videoColorWarning: null,
  decoderDrops: null,
  outputDrops: null,
  error: null,
  subtitlePreviewError: null,
  subtitleFontDiagnostics: [],
  previewFontsOmitted: false,
  previewDocumentGeneration: null,
  previewDocumentRevision: null,
};
// Browser preview stays inert; production calls use the generated JSON boundary.
export async function mediaAction(
  action: MediaAction,
  session: number,
  discardMarkerRevision: number | null = null,
): Promise<MediaStatus> {
  if (!isTauri()) return emptyStatus;
  return commands.mediaAction(action, session, discardMarkerRevision);
}

export const emptyDocument: DocumentSnapshot = {
  generation: 0,
  revision: 0,
  loaded: false,
  path: null,
  dirty: false,
  requiresSaveAs: false,
  canUndo: false,
  canRedo: false,
  cues: [],
};
export interface EditQuality {
  request: QualityRequest;
  receive: (cues: readonly Cue[], view: QualityView) => void;
}

export async function documentAction(
  action: DocumentAction,
  document: EditBase,
  textSession: string | null = null,
  quality?: EditQuality,
): Promise<DocumentSnapshot> {
  const started = traceWorkflow ? performance.now() : null;
  const startedUnixMs = traceWorkflow ? Date.now() : null;
  const target =
    action.kind === 'edit' || action.kind === 'editStyled'
      ? action.cueId
      : undefined;
  const reply = await commands
    .documentAction(
      action,
      document.generation,
      document.revision,
      textSession,
      target !== undefined && document.cues
        ? { quality: quality?.request ?? null }
        : null,
    )
    .catch((error: unknown) => {
      throw documentFailure(error);
    });
  const result =
    'edited' in reply ? reconcileEdit(document, target, reply.edited) : reply;
  if (!result) {
    // The session reconciles unknown outcomes via Status, never a retry.
    throw new DocumentFailure({
      kind: 'outcomeUnknown',
      message: 'Unexpected cue edit reply',
    });
  }
  if ('edited' in reply && reply.quality)
    quality?.receive(result.cues, reply.quality);
  if (started !== null && startedUnixMs !== null && action.kind !== 'status') {
    // Measure IPC through response decoding, before optional diagnostic IO.
    // Rendering the accepted UI and native subtitle presentation are separate.
    void commands
      .workflowTraceAcknowledgment({
        operation: action.kind,
        generation: result.generation,
        revision: result.revision,
        elapsedMs: performance.now() - started,
        startedUnixMs,
      })
      .catch(() => {});
  }
  return result;
}
export async function workspaceActions(
  callback: (action: WorkspaceAction) => void,
): Promise<() => void> {
  if (!isTauri()) return () => {};
  return events.workspaceAction.listen((event) => callback(event.payload));
}
// Some Linux desktops have no configured Documents directory. The folder
// field and picker stay available if a system default cannot be resolved.
export const defaultProjectFolder = () => documentDir().catch(() => '');
export const matchingSubtitles = (session: number) =>
  commands.matchingSubtitles(session);
export function chooseFile(
  kind: FileChoice,
  current: string | null = null,
): Promise<string | null> {
  const text = interfaceText();
  return commands
    .chooseFile(kind, current, fileDialogLabels(kind, text))
    .catch((cause: unknown) => {
      throw new FileDialogError(cause, text);
    });
}
export async function updateMenu(state: MenuState): Promise<void> {
  if (isTauri()) await commands.updateMenu(state);
}
export async function finishExit(
  document: DocumentSnapshot,
  discard: boolean,
): Promise<void> {
  await commands.finishExit(document.generation, document.revision, discard);
}
export function waveformStart(
  path: string,
  audioOrdinal: number,
  session: number,
): Promise<number> {
  return commands.waveformStart(path, audioOrdinal, session);
}
export function waveformView(
  generation: number,
  start: number,
  end: number,
  pixels: number,
): Promise<WaveformView> {
  return commands.waveformView(
    generation,
    start,
    end,
    Math.min(4096, Math.max(1, Math.ceil(pixels))),
  );
}

export function recoveryStatus(): Promise<RecoveryStatus> {
  return commands.recoveryStatus();
}
export async function discardRecovery(id: string): Promise<void> {
  await commands.recoveryDiscard(id);
}

export function scenesStart(
  path: string,
  session: number,
  mode: SceneMode,
  detail: SceneDetail = 'standard',
  automatic = false,
): Promise<number> {
  return commands.scenesStart(path, session, mode, detail, automatic);
}
export function scenesCancel(session: number): Promise<number> {
  return commands.scenesCancel(session);
}
export function resyncStart(
  source: string,
  session: number,
  document: Pick<DocumentSnapshot, 'generation' | 'revision'>,
): Promise<number> {
  return commands.resyncStart(
    source,
    session,
    document.generation,
    document.revision,
  );
}
export function resyncView(
  id: number,
  cueOffset = 0,
  sectionOffset = 0,
): Promise<ResyncView> {
  return commands.resyncView(id, cueOffset, sectionOffset);
}
export async function resyncCancel(id: number): Promise<void> {
  await commands.resyncCancel(id);
}
export function resyncAccept(id: number): Promise<DocumentSnapshot> {
  return commands.resyncAccept(id);
}
export type ReviewSelection = NonNullable<
  Parameters<typeof commands.batchTimingStart>[4]
>;
type TimingStartError =
  IPC.visualsubforge_document_timing_repairs_TimingStartError;
export function timingStartError(value: unknown): TimingStartError | null {
  if (typeof value !== 'object' || value === null) return null;
  const error = value as Partial<TimingStartError>;
  if (
    typeof error.message === 'string' &&
    (error.kind === 'workerBusy' ||
      error.kind === 'policyChanged' ||
      error.kind === 'selectionEvidenceChanged' ||
      error.kind === 'reviewOpen' ||
      error.kind === 'rejected')
  )
    return {
      kind: error.kind,
      message: error.message,
      waitId: typeof error.waitId === 'number' ? error.waitId : null,
    };
  return null;
}
export function timingProposalWatch(
  id: number,
  purpose: 'fix' | 'batch',
  signal: 'released' | 'finished',
) {
  return commands.timingProposalWatch(id, purpose, signal);
}
export async function timingSlotWait(id: number) {
  await commands.timingSlotWait(id);
}
export async function timingSlotCancelWait(id: number) {
  await commands.timingSlotCancelWait(id);
}
export function timingFixStart(
  session: number,
  document: Pick<DocumentSnapshot, 'generation' | 'revision'>,
  input: TimingFixInput,
) {
  return commands.timingFixStart(
    session,
    document.generation,
    document.revision,
    input,
  );
}
export function timingFixView(
  id: number,
  offset = 0,
  limit = 100,
  section: 'changes' | 'manual' = 'changes',
  previewIds: readonly number[] | null = null,
) {
  return commands.timingFixView(
    id,
    offset,
    limit,
    section,
    previewIds ? [...previewIds] : null,
  );
}
export const timingFixAccept = (id: number) =>
  commands.timingFixAccept(id).catch(sceneReviewFailure);
export async function timingFixCancel(id: number) {
  await commands.timingFixCancel(id);
}
export const saveTimingRepairOptions = commands.timingRepairOptionsSave;
export function scenesView(
  generation: number,
  start: number,
  end: number,
  position: number,
): Promise<SceneView> {
  return commands.scenesView(generation, start, end, position);
}

export type ProjectReferenceOverride = NonNullable<
  Parameters<typeof commands.projectOpen>[1]
>;
export type ProjectReferenceIssue = NonNullable<
  OpenedProject['referenceIssue']
> & { reviewOriginal?: boolean; media?: boolean; detail?: string };
export type ProjectMediaChoice = Parameters<typeof commands.projectOpen>[3];
export function openProject(
  path: string,
  reference: ProjectReferenceOverride | null = null,
  review: Parameters<typeof commands.projectOpen>[2] = null,
  media: ProjectMediaChoice = null,
): Promise<OpenedProject> {
  return commands
    .projectOpen(path, reference, review, media)
    .catch((cause: unknown) => {
      const t = interfaceText().getFixedT(null, 'project');
      const messages = {
        read: 'openRead',
        tooLarge: 'tooLarge',
        invalid: 'openInvalid',
        readSubtitles: 'openReadSubtitles',
        invalidSubtitles: 'openInvalidSubtitles',
        protectedSource: 'openProtected',
        replaced: 'openReplaced',
        detail: 'openFailed',
      } as const satisfies Record<
        IPC.visualsubforge_project_ProjectOpenFailure['kind'],
        string
      >;
      const kind =
        cause && typeof cause === 'object' && 'kind' in cause
          ? cause.kind
          : null;
      const message =
        typeof kind === 'string' && Object.hasOwn(messages, kind)
          ? messages[kind as keyof typeof messages]
          : 'openFailed';
      throw new DiagnosticError(t(message), cause);
    });
}
export function attachProject(
  token: number,
  session: number,
  document: Pick<
    DocumentSnapshot,
    'generation' | 'revision' | 'translation' | 'review'
  >,
): Promise<ProjectAttachment> {
  return commands.projectAttach(
    token,
    session,
    document.generation,
    document.revision,
    document.translation?.epoch ?? 0,
    document.review?.epoch ?? 0,
  );
}
export const abortProjectRestore = commands.projectAbortRestore;
export const detachProject = commands.projectDetach;
export type CreateProjectResponse = Awaited<
  ReturnType<typeof commands.createProject>
>;
export async function createProject(
  request: Parameters<typeof commands.createProject>[0],
) {
  let result: CreateProjectResponse;
  try {
    result = await commands.createProject(request);
  } catch (cause) {
    throw new Error(createFailureText(cause, interfaceText()), { cause });
  }
  if (result.kind === 'created' || result.kind === 'markerMediaChanged')
    return result;
  return { ...result, error: createFailureText(result.error, interfaceText()) };
}
export type CreateProjectOutcome = Awaited<ReturnType<typeof createProject>>;
export function saveProject(
  request: Parameters<typeof commands.projectSave>[0],
  operation: 'save' | 'afterSubtitleSave' = 'save',
) {
  return commands.projectSave(request).catch((cause: unknown) => {
    throw new Error(projectFailureText(cause, interfaceText(), operation), {
      cause,
    });
  });
}
export function projectSubtitleReference(
  ...args: Parameters<typeof commands.projectSubtitleReference>
) {
  return commands.projectSubtitleReference(...args).catch((cause: unknown) => {
    throw new Error(projectFailureText(cause, interfaceText(), 'reference'), {
      cause,
    });
  });
}
export function restoreScenes(
  path: string,
  session: number,
  saved: SavedScenes,
): Promise<number> {
  return commands.scenesRestore(path, session, saved);
}

export function importTimingPreset(
  path: string,
): Promise<ImportedTimingPreset> {
  return commands.timingPresetOpen(path);
}
export async function exportTimingPreset(
  path: string,
  preset: TimingPreset,
): Promise<void> {
  await commands.timingPresetSave(path, preset);
}

export const defaultPreferences: Preferences = {
  reviewName: '',
  reviewDisplay: {
    inline: false,
    highlight: true,
    identifiers: true,
    characters: true,
    speed: true,
    reference: true,
  },
  automaticUpdates: null,
  version: 6,
  appearance: {
    theme: 'dark',
    density: 'compact',
    customTitleBar: false,
    uiLanguage: null,
  },
  shortcuts: shortcutPreset('current'),
  layout: defaultLayout(),
  autoScanScenes: true,
  sceneDetail: 'standard',
  timing: defaultTiming,
  quality: defaultQualityProfile,
  showQualityMetrics: true,
  zoomWaveformToCue: true,
  timingRepair: {
    priority: 'readingSpeed',
    startToleranceMs: 0,
    sceneEdges: 'inward',
  },
  personalWords: { englishUs: [], french: [] },
};
export const buildIdentity = () => commands.buildIdentity();
export type UpdateOutcome = Awaited<ReturnType<typeof commands.updateCheck>>;
export const checkUpdates = (manual: boolean) => commands.updateCheck(manual);
export const setUpdateConsent = (enabled: boolean) =>
  commands.updateConsent(enabled);
export const dismissUpdate = (version: string) =>
  commands.updateDismiss(version);
export const openUpdate = (version: string) => commands.updateOpen(version);

export async function saveLayout(layout: Preferences['layout']): Promise<void> {
  await commands.layoutSave(layout);
}
export function getSystemRegion(): Promise<string | null> {
  return isTauri() ? commands.systemRegion() : Promise.resolve(null);
}
export function getSystemLanguages(): Promise<string[]> {
  return isTauri() ? commands.systemLanguages() : Promise.resolve([]);
}
export type SettingsReport = IPC.visualsubforge_preferences_SettingsReport;
export function getStartupPreferences() {
  return commands.preferencesGet(true);
}
export function getPreferences(): Promise<Preferences> {
  return commands.preferencesGet(null);
}
export async function resolveSettings(token: string, takeBeta: string[]) {
  await commands.preferencesResolve(token, takeBeta);
}
export async function savePreferences(
  baseline: Preferences,
  draft: Preferences,
  epoch: number,
  saveId: string,
) {
  return commands.preferencesSave(baseline, draft, saveId, epoch);
}
export function applyProjectRules(
  epoch: number,
  profile: QualityProfile,
  timing: TimingSettings,
): Promise<DocumentSnapshot> {
  return commands.projectQualityApply(epoch, profile, timing);
}
export function getQualitySettings(
  recoverSave: string | null = null,
): Promise<QualitySettingsData> {
  return commands.qualitySettings(recoverSave);
}
export type LanguageWords = Awaited<ReturnType<typeof commands.languageWords>>;
export type LanguageWordChange = Parameters<
  typeof commands.languageWordsChange
>[1];
export type LanguageNotices =
  ReturnType<typeof commands.languageNotices> extends Promise<infer T>
    ? T
    : never;
export const getLanguageWords = () => commands.languageWords();
export const changeLanguageWords = (
  epoch: number,
  change: LanguageWordChange,
) => commands.languageWordsChange(epoch, change);
export const getLanguageNotices = () => commands.languageNotices();
export function readQuality(request: QualityRequest): Promise<QualityView> {
  return commands.qualityRead(request);
}
export async function cancelQuality(id: number): Promise<void> {
  await commands.qualityCancel(id);
}
export function importQualityProfile(path: string): Promise<QualityProfile> {
  return commands.qualityProfileOpen(path);
}
export async function exportQualityProfile(
  path: string,
  profile: QualityProfile,
): Promise<void> {
  await commands.qualityProfileSave(path, profile);
}

export type BatchTimingView = Awaited<
  ReturnType<typeof commands.batchTimingView>
>;
export type BatchTimingRequest = Parameters<
  typeof commands.batchTimingStart
>[3];
export function batchTimingStart(
  session: number,
  document: DocumentSnapshot,
  request: BatchTimingRequest,
  selection: ReviewSelection | null = null,
) {
  return commands.batchTimingStart(
    session,
    document.generation,
    document.revision,
    request,
    selection,
  );
}
export function batchTimingView(
  id: number,
  offset = 0,
  limit = 100,
  previewIds: readonly number[] | null = null,
) {
  return commands.batchTimingView(
    id,
    offset,
    limit,
    previewIds ? [...previewIds] : null,
  );
}
export async function batchTimingCancel(id: number): Promise<void> {
  await commands.batchTimingCancel(id);
}
export function batchTimingAccept(id: number): Promise<DocumentSnapshot> {
  return commands.batchTimingAccept(id);
}

export type CueFixesView = Awaited<ReturnType<typeof commands.cueFixesView>>;
export type CueFixOrigin = NonNullable<
  Parameters<typeof commands.cueFixesStart>[4]
>;
export function cueFixesStart(
  session: number,
  document: DocumentSnapshot,
  cueId: number,
  origin: CueFixOrigin,
) {
  return commands.cueFixesStart(
    session,
    document.generation,
    document.revision,
    cueId,
    origin,
  );
}
export function cueFixesView(id: number) {
  return commands.cueFixesView(id);
}
export async function cueFixesCancel(id: number): Promise<void> {
  await commands.cueFixesCancel(id);
}
export function cueFixesAccept(id: number): Promise<DocumentSnapshot> {
  return commands.cueFixesAccept(id).catch(sceneReviewFailure);
}

export type LaunchFailure = IPC.visualsubforge_launch_LaunchFailure;
export async function takeLaunchFiles(): Promise<string[]> {
  return isTauri() ? commands.takeLaunchFiles() : [];
}

/** Native drop paths are metadata only; opening still enters protected owners. */
export function listenFileDrop(receive: (paths: string[]) => void) {
  return listen<{ paths: string[] }>('tauri://drag-drop', (event) =>
    receive(event.payload.paths),
  );
}

export type RecentFailure = IPC.visualsubforge_recent_RecentFailure;
export type RecentEntry = Awaited<
  ReturnType<typeof commands.recentList>
>[number];
export type RecentRequest = Parameters<typeof commands.recentCapture>[0];
export const listRecent = () => commands.recentList();
export const captureRecent = (request: RecentRequest) =>
  commands.recentCapture(request);
export const forgetRecent = (entry: Pick<RecentEntry, 'kind' | 'path'>) =>
  commands.recentForget(entry.kind, entry.path);

export type WindowPlatform = 'macos' | 'windows' | 'linux' | 'other';
export function windowPlatform(platform = navigator.platform): WindowPlatform {
  if (platform.startsWith('Mac')) return 'macos';
  if (platform.startsWith('Win')) return 'windows';
  if (platform.startsWith('Linux')) return 'linux';
  return 'other';
}
// Native window operations stay in the typed client. Quit uses ProjectWorkflow.
export const setWindowDecorations = (value: boolean) =>
  getCurrentWindow().setDecorations(value);
export const windowIsDecorated = () => getCurrentWindow().isDecorated();
export const dragWindow = () => getCurrentWindow().startDragging();
export const minimizeWindow = () => getCurrentWindow().minimize();
export const toggleWindowMaximized = () => getCurrentWindow().toggleMaximize();

export { isTauri };

// Accessibility delivery is best effort. Keep visible status and focus
// descriptions available even when the native bridge is unavailable.
export const announceStatus = (message: string) =>
  commands.announceStatus(message).catch(() => undefined);

export type ExtractionAction = Parameters<typeof commands.extractionAction>[0];
export type ExtractionReply = Awaited<
  ReturnType<typeof commands.extractionAction>
>;
export const extractionAction = (action: ExtractionAction) =>
  commands.extractionAction(action).catch((cause: unknown) => {
    throw new ExtractionError(cause, interfaceText());
  });
export type ReviewAction = Parameters<typeof commands.reviewAction>[0];
export type ReviewReply = Awaited<ReturnType<typeof commands.reviewAction>>;
export type ReviewChange = ReviewReply['rows'][number];
export type ReviewThread = NonNullable<
  ReviewReply['discussion']
>['detached'][number];
export type CommentEdit = Extract<ReviewAction, { kind: 'comment' }>['edit'];
export const reviewAction = (action: ReviewAction) =>
  commands.reviewAction(action).catch((cause: unknown) => {
    if (action.kind === 'comment')
      throw new DiagnosticError(commentFailureText(cause), cause);
    const message = reviewFailureText(action.kind, cause);
    if (!message) throw cause; // Read failures are presented in Changes.
    throw new DiagnosticError(message, cause);
  });

function reviewFailureText(action: ReviewAction['kind'], cause: unknown) {
  const t = interfaceText().getFixedT(null, 'changes');
  if (cause && typeof cause === 'object' && 'kind' in cause) {
    const failure =
      cause as IPC.visualsubforge_document_review_ReviewFileFailure;
    switch (failure.kind) {
      case 'sameFile':
      case 'originalChanged':
      case 'wrongExtension':
      case 'saveFirst':
        return t(failure.kind);
      case 'packageChanged':
        return interfaceText().t('exchange:changed');
      case 'reviewChanged':
        return t('changed');
    }
  }
  switch (action) {
    case 'sceneChanges':
      return t('sceneFailed');
    case 'inspect':
    case 'attach':
      return t('openFailed');
    case 'start':
      return t('startFailed');
    case 'inspectPackage':
    case 'importPackage':
      return t('packageFailed');
    case 'export':
      return t('exportFailed');
    case 'revert':
    case 'revertBlock':
    case 'options':
    case 'detach':
      return t('editFailed');
    default:
      return null;
  }
}

function commentFailureText(cause: unknown) {
  const t = interfaceText().getFixedT(null, 'comments');
  if (cause && typeof cause === 'object' && 'kind' in cause) {
    const failure =
      cause as IPC.visualsubforge_document_review_discussion_CommentFailure;
    switch (failure.kind) {
      case 'changed':
        return t('discussionChanged');
      case 'invalid':
      case 'exported':
      case 'hasReplies':
        return t(failure.kind);
      case 'tooLong':
        if (Number.isSafeInteger(failure.limit) && failure.limit > 0)
          return t('tooLong', { limit: failure.limit });
    }
  }
  // An interrupted response may follow a successful write. Don't tell the
  // author to repost until they have checked the refreshed discussion.
  return t('unconfirmed');
}

export const issueBegin = commands.issueBegin;
type WireIssuePlan = Awaited<ReturnType<typeof commands.issuePrepare>>;
type WireProposal = WireIssuePlan['proposals'][number];
type WireChange = WireProposal['changes'][number];
type IssueValue = { text: string; startMs: number; endMs: number };
export type IssueProposal = Omit<WireProposal, 'changes'> & {
  changes: (Omit<WireChange, 'before' | 'after'> & {
    before: IssueValue;
    after: IssueValue;
  })[];
};
export type IssuePlanView = Omit<WireIssuePlan, 'proposals'> & {
  proposals: IssueProposal[];
};

// Serialized floating-point schema accepts null. A proposed subtitle time
// must always be integral milliseconds, including for a text-only change.
function checkedIssuePlan(view: WireIssuePlan): IssuePlanView {
  for (const p of view.proposals) {
    for (const c of p.changes) {
      for (const v of [c.before, c.after]) {
        if (
          v.startMs === null ||
          v.endMs === null ||
          !Number.isSafeInteger(v.startMs) ||
          !Number.isSafeInteger(v.endMs) ||
          v.startMs < 0 ||
          v.endMs < v.startMs
        )
          throw new Error('Invalid issue proposal time');
      }
    }
  }
  return view as IssuePlanView;
}
export async function issuePrepare(
  ...args: Parameters<typeof commands.issuePrepare>
) {
  return checkedIssuePlan(await commands.issuePrepare(...args));
}
export async function issuePage(
  ...args: Parameters<typeof commands.issuePage>
) {
  return checkedIssuePlan(await commands.issuePage(...args));
}
export const issuePreview = commands.issuePreview;
export const issueAccept = commands.issueAccept;
export const issueCancel = commands.issueCancel;
export type IssueFinding = IssuePlanView['findings'][number];
