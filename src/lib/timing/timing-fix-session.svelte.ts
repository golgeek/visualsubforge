import {
  timingFixStart,
  timingFixView,
  timingFixCancel,
  type TimingFixInput,
  type TimingFixView,
} from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
import {
  TimingRepairSession,
  type LiveTimingReview,
} from './timing-repair-session.svelte';

import { sceneSnapshotKey } from '../quality/quality-display';

const backend = { timingFixStart, timingFixView, timingFixCancel };
export class TimingFixSession extends TimingRepairSession<
  TimingFixView,
  TimingFixInput
> {
  get changedDefaults() {
    const input = this.input();
    if (this.selectionEvidenceChanged || this.applyFailed) return true;
    if (!input.toggled?.length || !this.view) return false;
    return (
      (this.view.phase === 'reviewing' || this.view.phase === 'failed') &&
      (sceneSnapshotKey(input.toggledAgainst) !==
        sceneSnapshotKey(this.view.sceneSnapshot) ||
        this.view.error?.includes('Unknown timing unit') === true)
    );
  }

  override get canAccept() {
    return !this.changedDefaults && super.canAccept;
  }

  constructor(
    subtitles: DocumentSession,
    mediaSession: () => number,
    private input: () => TimingFixInput,
    live?: LiveTimingReview,
    api = backend,
  ) {
    super(
      subtitles,
      mediaSession,
      {
        purpose: 'fix',
        start: api.timingFixStart,
        view: (id, offset, limit, ids) =>
          api.timingFixView(id, offset, limit, 'changes', ids),
        cancel: api.timingFixCancel,
        accept: (id, doc) => subtitles.acceptTimingFix(id, doc),
      },
      input,
      [
        'checked',
        'reduced',
        'notRequired',
        'noMedia',
        'partial',
        'unavailable',
      ],
      (a, b) => JSON.stringify(a) === JSON.stringify(b),
      live,
    );
  }
}
