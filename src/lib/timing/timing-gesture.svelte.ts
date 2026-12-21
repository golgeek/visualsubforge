import { errorMessage } from '../ui/error-message';
import { interfaceText } from '../i18n/interface.svelte';
import type { CueNavigation } from '../cues/cue-navigation.svelte';
import type { CueMenu } from '../cues/cue-menu.svelte';
import type { Workspace } from '../workspace/workspace.svelte';
import {
  beginHeldTiming,
  advanceHeldTiming,
  resolveTimingRelease,
  type HeldTiming,
} from './hold-timing';
import {
  beginTimingEdit,
  previewBoundary,
  timingAction,
  type TimingEdit,
  type CueBoundary,
} from './cue-timing';
import {
  buildSnapIndex,
  snapBoundary,
  type SnapIndex,
  snapGuide,
  type SnapGuide,
  type TimingSettings,
} from './magnetic-timing';
import {
  planCueOperation,
  type CueOperationPlan,
} from '../cues/cue-operations';
import { sceneSnapshotKey } from '../quality/quality-display';
import type {
  CueEndFitConfirmation,
  DocumentAction,
  DocumentSnapshot,
  readTimingMetric,
  SceneSnapshot,
  TimingMetric,
} from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
import type { MediaSession } from '../media/media-session.svelte';
import type { TimelineView } from '../timeline/timeline-view.svelte';

interface GestureEffects {
  cuts: () => number[];
  settings: () => TimingSettings;
  operationContext: () => Parameters<typeof planCueOperation>[1];
  command: (action: DocumentAction, plan: CueOperationPlan) => Promise<boolean>;
  metrics?: {
    read: typeof readTimingMetric;
    enabled: () => boolean;
    context: () => number;
  };
  fitEvidence?: () => {
    profileContext: number;
    profileEpoch: number | undefined;
    scene: SceneSnapshot | null;
  };
}

interface CueEndFitPreview {
  cueId: number;
  document: DocumentSnapshot;
  session: number;
  profileContext: number | undefined;
  confirmation: CueEndFitConfirmation;
  message: string;
}

// Activity describes an in-progress commit or boundary preview. Workspace owns busy.
export class TimingGesture {
  // Connected once after navigation/menu construction, before effects or input.
  private navigation!: Pick<
    CueNavigation,
    'suspendFollowing' | 'revealSelection' | 'focusWaveform'
  >;
  private menu!: Pick<CueMenu, 'context'>;
  connect(navigation: typeof this.navigation, menu: typeof this.menu) {
    this.navigation = navigation;
    this.menu = menu;
  }
  mode = $state(false);
  held = $state<HeldTiming | null>(null);
  edit = $state.raw<TimingEdit | null>(null);
  fitPreview = $state.raw<CueEndFitPreview | null>(null);
  active = $state(false);
  snapHint = $state('');
  snap = $state.raw<SnapGuide | null>(null);
  private alive = true;
  private pressedAt = 0;
  private magnets: {
    index: SnapIndex | null;
    distancePx: number;
    cueNumbers: ReadonlyMap<number, number>;
  } | null = null;
  private boundCueBefore: number | null = null;
  private rangeBefore: [number, number] | null = null;
  private metricBoundary = $state<CueBoundary | null>(null);
  private metricResult = $state.raw<{
    edit: TimingEdit;
    value: TimingMetric;
  } | null>(null);
  private metricContext: number | undefined;
  private metricFrame = 0;
  private metricPending = false;
  constructor(
    private subtitles: DocumentSession,
    private media: MediaSession,
    private timeline: TimelineView,
    private workspace: Workspace,
    private effects: GestureEffects,
  ) {
    $effect(() => {
      const preview = this.fitPreview;
      if (
        preview &&
        (preview.document !== this.subtitles.snapshot ||
          preview.session !== this.media.status.session ||
          this.subtitles.dirty ||
          this.media.pending ||
          this.workspace.confirming)
      )
        this.fitPreview = null;
      else if (preview && this.fitEvidenceChanged(preview))
        this.retireFitPreview();
    });
    $effect(() => {
      if (!this.alive || !this.held) return;
      const next =
        this.mode && !this.media.pending
          ? advanceHeldTiming(
              this.held,
              this.subtitles.snapshot,
              this.media.status,
            )
          : null;
      if (!next || next.last !== this.held.last) this.held = next;
    });
  }
  beginHeld() {
    if (!this.alive) return;
    this.fitPreview = null;
    this.navigation.suspendFollowing();
    this.pressedAt = performance.now();
    this.held = beginHeldTiming(this.subtitles.snapshot, this.media.status);
    this.workspace.notice = this.held
      ? interfaceText().t('waveform:hold')
      : interfaceText().t('waveform:startPlayback');
  }
  cancelHeld() {
    this.held = null;
  }
  async releaseHeld() {
    const held = this.held;
    this.held = null;
    if (
      !this.alive ||
      !held ||
      this.workspace.busy ||
      this.workspace.confirming ||
      this.menu.context
    )
      return;
    const result = resolveTimingRelease(
      held,
      this.subtitles.snapshot,
      this.media.status,
      performance.now() - this.pressedAt,
    );
    if (!result) {
      this.workspace.notice = interfaceText().t('waveform:cancelledPlayback');
      return;
    }
    if (result.kind === 'pause') {
      await this.workspace.run('play');
      return;
    }
    const marked = result.range;
    this.active = true;
    this.workspace.error = '';
    try {
      if (!(await this.subtitles.apply()) || !this.alive) return;
      const plan = planCueOperation(
        'createCue',
        {
          ...this.effects.operationContext(),
          range: marked,
          draftDirty: false,
        },
        interfaceText(),
      );
      this.navigation.suspendFollowing();
      const accepted = await this.effects.command(plan.action, plan);
      if (!accepted || !this.alive) return;
      this.timeline.selectRange(marked, this.subtitles.selected);
      await this.navigation.revealSelection();
      if (!this.alive) return;
      this.navigation.focusWaveform();
      this.workspace.notice = interfaceText().t('waveform:created');
    } catch (e) {
      if (this.alive) this.workspace.error = errorMessage(e);
    } finally {
      if (this.alive) this.active = false;
    }
  }
  beginBoundary(): boolean {
    this.cancelHeld();
    if (
      !this.alive ||
      !this.workspace.canAct ||
      !this.media.status.loaded ||
      this.media.pending
    )
      return false;
    try {
      this.fitPreview = null;
      this.edit = beginTimingEdit(
        this.subtitles.snapshot,
        this.subtitles.selected,
        this.media.status.session,
        this.subtitles.dirty,
        interfaceText(),
      );
      this.rangeBefore = this.timeline.range;
      this.boundCueBefore = this.timeline.boundCueId;
      this.metricContext = this.effects.metrics?.context();
      const settings = this.effects.settings();
      this.magnets = {
        index: buildSnapIndex(
          this.subtitles.snapshot.cues,
          this.effects.cuts(),
          settings,
          this.edit.original.id,
          this.edit.timeStepMs,
        ),
        distancePx: settings.snapDistancePx,
        // Immutable index captured with the gesture, not a reactive collection.
        // eslint-disable-next-line svelte/prefer-svelte-reactivity
        cueNumbers: new Map(
          settings.enabled && settings.snapCues
            ? this.subtitles.snapshot.cues.map(
                (cue, index) => [cue.id, index + 1] as const,
              )
            : [],
        ),
      };
      this.active = true;
      this.navigation.suspendFollowing();
      this.workspace.error = '';
      this.workspace.notice = interfaceText().t('waveform:preview');
      return true;
    } catch (e) {
      if (this.alive) this.workspace.error = errorMessage(e);
      return false;
    }
  }

  async fitEnd(cueId: number, restoreBoundRange = false) {
    if (!this.alive || !this.workspace.canAct || this.menu.context) return;
    if (restoreBoundRange && this.timeline.range === null) {
      const cue = this.subtitles.snapshot.cues.find((cue) => cue.id === cueId);
      if (cue)
        this.timeline.selectRange(
          [cue.startMs / 1000, cue.endMs / 1000],
          cueId,
        );
    }
    const generation = this.subtitles.snapshot.generation;
    const session = this.media.status.session;
    await this.workspace.task(async () => {
      if (!(await this.subtitles.apply()) || !this.alive) return;
      if (
        this.subtitles.snapshot.generation !== generation ||
        this.media.status.session !== session ||
        this.media.pending
      )
        throw new Error(interfaceText().t('waveform:changed'));
      await this.fitSettledEnd(cueId);
    });
  }

  async fitSettledEnd(cueId: number, preview: CueEndFitPreview | null = null) {
    const document = preview?.document ?? this.subtitles.snapshot;
    const session = preview?.session ?? this.media.status.session;
    const profileContext = this.effects.fitEvidence?.().profileContext;
    this.fitPreview = null;
    if (
      !this.alive ||
      this.media.pending ||
      session !== this.media.status.session
    )
      return;
    const reply = await this.subtitles.fitCueEnd(
      document,
      session,
      cueId,
      preview?.confirmation ?? null,
    );
    if (!this.alive || !reply || session !== this.media.status.session) return;
    if (
      reply.confirmation &&
      document === this.subtitles.snapshot &&
      !this.subtitles.dirty
    ) {
      const pending = {
        cueId,
        document,
        session,
        profileContext,
        confirmation: reply.confirmation,
        message: reply.message,
      };
      if (this.fitEvidenceChanged(pending)) this.retireFitPreview();
      else this.fitPreview = pending;
    } else if (!reply.confirmation) this.workspace.notice = reply.message;
  }

  private fitEvidenceChanged(preview: CueEndFitPreview) {
    const evidence = this.effects.fitEvidence?.();
    if (!evidence) return false;
    if (
      evidence.profileContext !== preview.profileContext ||
      (evidence.profileEpoch !== undefined &&
        evidence.profileEpoch > preview.confirmation.profileEpoch)
    )
      return true;
    const captured = preview.confirmation.sceneSnapshot;
    const scene = evidence.scene;
    // The waveform or checker can still be displaying an older capture when
    // the planner replies. Progress-only updates retain the same evidence key.
    return (
      scene !== null &&
      scene.session === captured.session &&
      scene.revision >= captured.revision &&
      sceneSnapshotKey(scene) !== sceneSnapshotKey(captured)
    );
  }

  private retireFitPreview() {
    this.fitPreview = null;
    this.workspace.notice = interfaceText().t('waveform:evidenceChanged');
  }

  async confirmFitEnd() {
    const preview = this.fitPreview;
    if (!preview || !this.workspace.canAct || this.menu.context) return;
    if (this.fitEvidenceChanged(preview)) {
      this.retireFitPreview();
      this.navigation.focusWaveform();
      return;
    }
    await this.workspace.task(() => this.fitSettledEnd(preview.cueId, preview));
    if (this.alive && !this.fitPreview) this.navigation.focusWaveform();
  }

  cancelFitEnd() {
    this.fitPreview = null;
    this.workspace.notice = interfaceText().t('waveform:fitCancelled');
    this.navigation.focusWaveform();
  }
  preview(
    boundary: CueBoundary,
    milliseconds: number,
    pointer?: { bypass: boolean; millisecondsPerPixel: number },
  ) {
    if (this.alive && this.edit && this.magnets) {
      const result = snapBoundary(
        this.magnets.index,
        milliseconds,
        boundary,
        boundary === 'start'
          ? this.edit.preview.endMs
          : this.edit.preview.startMs,
        (pointer?.millisecondsPerPixel ?? 0) * this.magnets.distancePx,
        Math.floor(this.timeline.duration * 1000),
        !pointer || pointer.bypass,
      );
      this.snap = snapGuide(result, this.magnets.cueNumbers, interfaceText());
      this.snapHint = this.snap
        ? interfaceText().t('waveform:snapped', { target: this.snap.label })
        : '';
      const next = previewBoundary(
        this.edit,
        boundary,
        result.milliseconds,
        interfaceText(),
      );
      const changed = this.edit !== next || this.metricBoundary !== boundary;
      this.edit = next;
      this.metricBoundary = boundary;
      if (changed) this.scheduleMetric();
      // A one-shot can stop outside new bounds. Wait for acceptance before
      // retargeting it. An explicit loop with known original bounds is reversible.
      if (this.rangeBefore && this.media.status.loopActive)
        this.timeline.selectRange(
          [this.edit.preview.startMs / 1000, this.edit.preview.endMs / 1000],
          this.edit.original.id,
        );
    }
  }
  private isMetricCurrent(edit: TimingEdit) {
    const snapshot = this.subtitles.snapshot;
    return (
      this.alive &&
      this.metricBoundary !== null &&
      this.edit === edit &&
      edit.generation === snapshot.generation &&
      edit.revision === snapshot.revision &&
      edit.original.id === this.subtitles.selected &&
      edit.mediaSession === this.media.status.session &&
      this.effects.metrics?.enabled() &&
      this.metricContext === this.effects.metrics.context()
    );
  }
  get liveMetrics() {
    const { edit, metricBoundary, metricResult } = this;
    if (!edit || !metricBoundary || !this.isMetricCurrent(edit)) return null;
    return {
      durationMs: edit.preview.endMs - edit.preview.startMs,
      boundary: metricBoundary,
      value: metricResult?.value ?? null,
      updating: metricResult?.edit !== edit,
    };
  }
  private scheduleMetric() {
    const metrics = this.effects.metrics;
    if (this.metricFrame || this.metricPending || !metrics?.enabled()) return;
    this.metricFrame = requestAnimationFrame(() => {
      this.metricFrame = 0;
      const edit = this.edit;
      if (!edit || !this.isMetricCurrent(edit)) return;
      this.metricPending = true;
      void metrics
        .read({
          session: edit.mediaSession,
          generation: edit.generation,
          revision: edit.revision,
          cueId: edit.original.id,
          startMs: edit.preview.startMs,
          endMs: edit.preview.endMs,
        })
        .then((value) => {
          if (this.isMetricCurrent(edit)) this.metricResult = { edit, value };
        })
        .catch(() => {
          // Metrics are advisory. The timing gesture can still complete.
        })
        .finally(() => {
          this.metricPending = false;
          if (
            this.edit &&
            this.edit !== edit &&
            this.isMetricCurrent(this.edit)
          )
            this.scheduleMetric();
        });
    });
  }
  private clearMetric() {
    if (this.metricFrame) cancelAnimationFrame(this.metricFrame);
    this.metricFrame = 0;
    this.metricBoundary = null;
    this.metricResult = null;
  }
  async finish(commit: boolean) {
    const edit = this.edit;
    if (!this.alive || !edit) return;
    this.clearMetric();
    let accepted = false;
    try {
      const action = commit
        ? timingAction(
            edit,
            this.subtitles.snapshot,
            this.media.status.session,
            this.subtitles.selected,
            interfaceText(),
          )
        : null;
      if (action) {
        // Send the gesture's captured version, never substitute the latest one.
        if (
          !(await this.subtitles.command(action, {
            version: edit,
            preferred: edit.original.id,
          }))
        )
          return;
      }
      if (!this.alive) return;
      accepted = commit;
      this.workspace.notice = interfaceText().t(
        commit ? 'waveform:applied' : 'waveform:cancelled',
      );
    } catch (e) {
      if (this.alive) this.workspace.error = errorMessage(e);
    } finally {
      if (this.alive) {
        const finalCue = accepted ? edit.preview : edit.original;
        if (
          this.media.status.session === edit.mediaSession &&
          this.subtitles.snapshot.generation === edit.generation
        ) {
          if (accepted)
            this.timeline.selectRange(
              [finalCue.startMs / 1000, finalCue.endMs / 1000],
              finalCue.id,
            );
          else if (this.rangeBefore)
            this.timeline.selectRange(this.rangeBefore, this.boundCueBefore);
          else this.timeline.clearRange();
        }
        await this.media.loop.flush();
        if (this.alive) {
          this.edit = null;
          this.magnets = null;
          this.snapHint = '';
          this.snap = null;
          this.active = false;
        }
      }
    }
  }

  dispose() {
    this.alive = false;
    this.clearMetric();
    this.fitPreview = null;
    this.snap = null;
    this.snapHint = '';
    this.held = null;
    this.edit = null;
    this.magnets = null;
    this.active = false;
  }
}
