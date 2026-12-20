import { interfaceText } from '../i18n/interface.svelte';
import {
  cueGroupActions,
  cueSplitMidpoint,
  type DocumentSnapshot,
} from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
import type { MediaSession } from '../media/media-session.svelte';
import type { TimelineView } from '../timeline/timeline-view.svelte';
import { errorMessage } from '../ui/error-message';
import {
  cueOperations,
  planCueOperation,
  orderedGroupIds,
} from './cue-operations';
export const AUTOCOMMIT_DELAY_MS = 700;

export class CueEditing {
  textSession = $state<string | null>(null);
  composing = $state(false);
  discarding = $state(false);
  private timer: ReturnType<typeof setTimeout> | null = null;
  private alive = true;
  private blurPending = false;
  private focusEpoch = 0;
  private observed = '';
  private lastInputAt = 0;
  private allowed = false;
  constructor(
    private subtitles: DocumentSession,
    private media: Pick<MediaSession, 'status' | 'settledPosition'>,
    private timeline: Pick<TimelineView, 'range'>,
    private effects: {
      canCommit: () => boolean;
      leaveEditor: () => void;
    },
  ) {
    $effect(() => {
      const target = this.selectionTarget;
      if (!target) return;
      let current = true;
      const reason =
        target.ids.length === 1
          ? this.splitMidpoint(target, target.ids[0]!).then(() => null)
          : cueGroupActions(target, target.ids).then(
              (actions) => actions.mergeAsDialog?.message ?? null,
            );
      void reason.then(
        (reason) => {
          if (current && this.alive) this.selectionReply = { target, reason };
        },
        (error: unknown) => {
          if (current && this.alive)
            this.selectionReply = { target, reason: errorMessage(error) };
        },
      );
      return () => {
        current = false;
      };
    });
    subtitles.connectCommitSession(() => this.textSession);
    $effect(() => {
      const signature = JSON.stringify([
        subtitles.snapshot.generation,
        subtitles.selected,
        subtitles.text,
        subtitles.start,
        subtitles.end,
        subtitles.style,
      ]);
      if (signature !== this.observed) {
        this.observed = signature;
        this.lastInputAt = performance.now();
        if (subtitles.stateConfirmed) subtitles.editError = '';
      }
      const allowed = effects.canCommit();
      if (allowed && !this.allowed) this.lastInputAt = performance.now();
      this.allowed = allowed;
      this.clearTimer();
      if (
        !this.alive ||
        this.composing ||
        this.discarding ||
        !allowed ||
        !subtitles.cue ||
        !subtitles.dirty ||
        subtitles.committing ||
        subtitles.editError ||
        !subtitles.stateConfirmed
      )
        return;
      this.timer = setTimeout(
        () => {
          this.timer = null;
          if (this.alive)
            void subtitles.commitAutomatically(this.textSession).catch(() => {
              // DocumentSession retains the fields and publishes the inline error.
            });
        },
        Math.max(
          0,
          AUTOCOMMIT_DELAY_MS - (performance.now() - this.lastInputAt),
        ),
      );
    });
  }
  private clearTimer() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
  focusText() {
    if (this.alive && this.textSession === null)
      this.textSession = crypto.randomUUID();
  }
  composition(active: boolean) {
    if (!this.alive) return;
    this.composing = active;
    if (active) this.clearTimer();
    else {
      this.lastInputAt = performance.now();
      if (this.blurPending) {
        this.blurPending = false;
        this.blur();
      }
    }
  }
  blur() {
    if (!this.alive || this.discarding) return;
    this.focusEpoch++;
    if (this.composing) {
      this.blurPending = true;
      return;
    }
    // Modal/decision focus transfer already owns draft protection. Do not
    // mutate underneath a newly mounted review or a Save/Discard decision.
    this.clearTimer();
    // Tabbing to Retry must not resubmit a rejected draft before activation.
    if (this.effects.canCommit() && !this.subtitles.editError)
      void this.subtitles.commitAutomatically(this.textSession).catch(() => {});
    this.textSession = null;
  }
  async flush(): Promise<boolean> {
    this.clearTimer();
    if (!this.alive || this.composing) return false;
    return this.subtitles.apply(this.textSession);
  }
  async escape() {
    if (!this.effects.canCommit() || !this.subtitles.stateConfirmed) return;
    // Keep the text history group through the last edit. A later focus
    // change, composition or modal takes precedence over returning to timing.
    const focus = this.focusEpoch;
    if (!(await this.flush().catch(() => false))) return;
    if (
      this.alive &&
      focus === this.focusEpoch &&
      this.effects.canCommit() &&
      !this.composing &&
      !this.subtitles.dirty
    ) {
      this.textSession = null;
      this.effects.leaveEditor();
    }
  }
  async discard() {
    if (!this.alive || this.composing || !this.effects.canCommit()) return;
    this.clearTimer();
    this.textSession = null;
    this.discarding = true;
    try {
      // A rejected edit can be discarded if its target is still current.
      if (
        this.subtitles.committing &&
        !(await this.subtitles.waitForCommit().catch(() => true))
      )
        return;
      if (
        !this.alive ||
        !this.subtitles.stateConfirmed ||
        (!this.subtitles.cue && this.subtitles.dirty)
      )
        return;
      this.subtitles.revert();
      this.subtitles.editError = '';
      this.effects.leaveEditor();
    } finally {
      if (this.alive) this.discarding = false;
    }
  }
  dispose() {
    this.alive = false;
    this.clearTimer();
    this.textSession = null;
  }
  context = $derived.by(() => {
    const doc = this.subtitles.snapshot;
    const selected = this.subtitles.selected;
    const draftDirty = this.subtitles.dirty;
    const status = this.media.status;
    return {
      timeStepMs: doc.format?.timeStepMs ?? 1,
      cues: doc.cues,
      selected,
      loaded: doc.loaded,
      draftDirty,
      positionSeconds: this.media.settledPosition,
      waitingForPlayhead: status.loaded && this.media.settledPosition === null,
      range: this.timeline.range,
    };
  });
  // Both menus and dispatch can share one read for this accepted cue version.
  private midpointRead: {
    generation: number;
    revision: number;
    id: number;
    result: Promise<number>;
  } | null = null;
  splitMidpoint = (
    version: Pick<DocumentSnapshot, 'generation' | 'revision'>,
    id: number,
  ) => {
    const { generation, revision } = version;
    const last = this.midpointRead;
    if (
      last &&
      last.generation === generation &&
      last.revision === revision &&
      last.id === id
    )
      return last.result;
    const result = cueSplitMidpoint(version, id).catch((error: unknown) => {
      if (this.midpointRead?.result === result) this.midpointRead = null;
      throw error;
    });
    this.midpointRead = { generation, revision, id, result };
    return result;
  };
  private selectionTarget = $derived.by(() => {
    const selected = this.subtitles.selectedIds;
    if (selected.size !== 1 && selected.size !== 2) return null;
    const { generation, revision, cues } = this.subtitles.snapshot;
    return {
      generation,
      revision,
      ids:
        selected.size === 1
          ? [...selected]
          : orderedGroupIds([...selected], cues, interfaceText()),
    };
  });
  private selectionReply = $state.raw<{
    target: { generation: number; revision: number; ids: number[] };
    reason: string | null;
  } | null>(null);
  private selectionReason = $derived(
    this.selectionReply && this.selectionReply.target === this.selectionTarget
      ? this.selectionReply.reason
      : interfaceText().getFixedT(null, 'availability')('checking'),
  );
  dialogueReason = $derived(
    this.selectionTarget?.ids.length === 2
      ? this.selectionReason
      : interfaceText().getFixedT(null, 'availability')('two'),
  );
  midpointReason = $derived(
    this.selectionTarget?.ids.length === 1
      ? this.selectionReason
      : interfaceText().getFixedT(null, 'availability')('one'),
  );
  operations = $derived.by(() => {
    const context = this.context;
    return cueOperations.map((operation) => {
      const label = interfaceText().t(`operations:${operation}`);
      try {
        return {
          operation,
          label,
          plan: planCueOperation(
            operation,
            {
              ...context,
              draftDirty: false,
            },
            interfaceText(),
          ),
          reason: '',
        };
      } catch (error) {
        return {
          operation,
          label,
          plan: null,
          reason: errorMessage(error),
        };
      }
    });
  });
}
