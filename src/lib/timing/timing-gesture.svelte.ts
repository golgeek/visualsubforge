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
import type { DocumentAction } from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
import type { MediaSession } from '../media/media-session.svelte';
import type { TimelineView } from '../timeline/timeline-view.svelte';

interface GestureEffects {
  cuts: () => number[];
  settings: () => TimingSettings;
  operationContext: () => Parameters<typeof planCueOperation>[1];
  command: (action: DocumentAction, plan: CueOperationPlan) => Promise<boolean>;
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
  edit = $state<TimingEdit | null>(null);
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
  constructor(
    private subtitles: DocumentSession,
    private media: MediaSession,
    private timeline: TimelineView,
    private workspace: Workspace,
    private effects: GestureEffects,
  ) {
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
    this.navigation.suspendFollowing();
    this.pressedAt = performance.now();
    this.held = beginHeldTiming(this.subtitles.snapshot, this.media.status);
    this.workspace.notice = this.held
      ? 'Tap Space to pause; hold at least 400 ms to create a cue. Escape cancels.'
      : 'Start playback, then hold Space to mark a cue.';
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
      this.workspace.notice =
        'Timing cancelled: playback changed or the interval was empty.';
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
      const plan = planCueOperation('createCue', {
        ...this.effects.operationContext(),
        range: marked,
        draftDirty: false,
      });
      this.navigation.suspendFollowing();
      await this.effects.command(plan.action, plan);
      if (!this.alive) return;
      this.timeline.selectRange(marked, this.subtitles.selected);
      await this.navigation.revealSelection();
      if (!this.alive) return;
      this.navigation.focusWaveform();
      this.workspace.notice =
        'Cue created · hold Space for the next cue; Enter edits text.';
    } catch (e) {
      if (this.alive) this.workspace.error = String(e);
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
      this.edit = beginTimingEdit(
        this.subtitles.snapshot,
        this.subtitles.selected,
        this.media.status.session,
        this.subtitles.dirty,
      );
      this.rangeBefore = this.timeline.range;
      this.boundCueBefore = this.timeline.boundCueId;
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
      this.workspace.notice =
        'Timing preview · release to apply, Escape to cancel';
      return true;
    } catch (e) {
      if (this.alive) this.workspace.error = String(e);
      return false;
    }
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
      this.snap = snapGuide(result, this.magnets.cueNumbers);
      this.snapHint = this.snap ? `Snapped to ${this.snap.label}` : '';
      this.edit = previewBoundary(this.edit, boundary, result.milliseconds);
      // A one-shot can stop outside new bounds. Wait for acceptance before
      // retargeting it. An explicit loop with known original bounds is reversible.
      if (this.rangeBefore && this.media.status.loopActive)
        this.timeline.selectRange(
          [this.edit.preview.startMs / 1000, this.edit.preview.endMs / 1000],
          this.edit.original.id,
        );
    }
  }
  async finish(commit: boolean) {
    const edit = this.edit;
    if (!this.alive || !edit) return;
    let accepted = false;
    try {
      const action = commit
        ? timingAction(
            edit,
            this.subtitles.snapshot,
            this.media.status.session,
            this.subtitles.selected,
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
      this.workspace.notice = commit ? 'Timing applied' : 'Timing cancelled';
    } catch (e) {
      if (this.alive) this.workspace.error = String(e);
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
    this.snap = null;
    this.snapHint = '';
    this.held = null;
    this.edit = null;
    this.magnets = null;
    this.active = false;
  }
}
