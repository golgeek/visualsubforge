import { tick, untrack } from 'svelte';
import { clamp } from '../timeline/timeline';
import { commandMedia } from '../media/media-actions';
import {
  changeFollowing,
  followedSelection,
  revealCueRow,
  type CueFollowing,
} from './cue-following';
import type { SelectionMode } from './cue-selection';
import type { DocumentSnapshot } from '../client';
import type { Workspace } from '../workspace/workspace.svelte';
import type { DocumentSession } from '../document/document-session.svelte';
import type { MediaSession } from '../media/media-session.svelte';
import type { TimelineView } from '../timeline/timeline-view.svelte';
import type { CueTableView } from './cue-table-view.svelte';
import type { TimingGesture } from '../timing/timing-gesture.svelte';
import type { CueMenu } from './cue-menu.svelte';
interface Effects {
  userSelectedCue?: () => void;
  zoomToCue?: () => boolean;
  readList: () => { scrollTop: number; height: number } | null;
  scrollList: (top: number) => number;
  focusCue: (id: number) => void;
  focusText: () => void;
  focusWaveform: () => void;
}
export class CueNavigation {
  following = $state<CueFollowing>('following');
  editorFocused = $state(false);
  textFocused = $state(false);
  private lastRevealedCue = '';
  private alive = true;
  private cueMenu: Pick<CueMenu, 'context'> | null = null;
  connectMenu(menu: Pick<CueMenu, 'context'>) {
    this.cueMenu = menu;
  }
  constructor(
    private workspace: Workspace,
    private subtitles: DocumentSession,
    private media: MediaSession,
    private timeline: TimelineView,
    private tableView: CueTableView,
    private gestures: TimingGesture,
    private effects: Effects,
  ) {
    $effect(() => {
      if (!this.alive) return;
      // Includes timing buttons and other draft changes that do not focus an input.
      if (this.subtitles.dirty || this.editorFocused) this.suspendFollowing();
    });
    $effect(() => {
      if (!this.alive) return;
      const protectedEdit =
        this.subtitles.dirty ||
        this.editorFocused ||
        !this.workspace.canAct ||
        this.media.pending ||
        this.media.awaitingSeekPosition;
      const next = followedSelection(
        this.tableView.activeIds,
        this.subtitles.selected,
        this.following,
        protectedEdit,
      );
      if (this.following !== 'following') this.lastRevealedCue = '';
      if (
        protectedEdit ||
        this.following !== 'following' ||
        next === null ||
        !this.tableView.activeIds.includes(next)
      )
        return;
      const index = this.tableView.indexOf(next);
      const key = `${this.subtitles.snapshot.generation}:${next}:${this.tableView.height}:${this.tableView.filterKey}:${index}`;
      untrack(() => {
        // Automatic selection never calls selectCue: that path commits and seeks.
        if (next !== this.subtitles.selected) {
          this.subtitles.select(next);
        }
        const viewport = this.effects.readList();
        if (viewport && index >= 0 && key !== this.lastRevealedCue) {
          this.tableView.scrollTop = this.effects.scrollList(
            revealCueRow(
              index,
              viewport.scrollTop,
              this.tableView.height,
              this.tableView.rowHeight,
            ),
          );
          this.lastRevealedCue = key;
        }
      });
    });
  }
  private lastDraftField: HTMLElement | null = null;
  focusDraftField = async () => {
    await tick();
    if (!this.alive) return;
    if (this.lastDraftField?.isConnected) this.lastDraftField.focus();
    else await this.focusText();
  };
  focusEntered = (event: FocusEvent) => {
    if (
      event.target instanceof HTMLElement &&
      event.target.matches('.editor input,.editor textarea,.editor select')
    )
      this.lastDraftField = event.target;
    this.textFocused =
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLTextAreaElement;
  };
  focusWaveform = () => {
    this.effects.focusWaveform();
  };
  focusText = async () => {
    this.suspendFollowing();
    await tick();
    if (this.alive && this.subtitles.cue) this.effects.focusText();
  };
  selectCue = async (
    id: number,
    mode: SelectionMode = 'replace',
    expected?: DocumentSnapshot,
    presentation: 'frame' | 'inspect' = 'frame',
  ): Promise<boolean> => {
    // True means selection and its presentation completed for the captured
    // target. Workspace.task also resolves after an early exit.
    if (
      !this.alive ||
      this.workspace.busy ||
      this.cueMenu?.context ||
      (expected && this.subtitles.snapshot !== expected) ||
      !this.subtitles.snapshot.cues.some((c) => c.id === id)
    )
      return false;
    const filter = this.tableView.filterKey;
    const visible = this.tableView.indexOf(id) >= 0;
    const session = this.media.status.session;
    this.following = changeFollowing(
      this.following,
      'select',
      this.subtitles.dirty,
    );
    this.gestures.cancelHeld();
    let selected = false;
    await this.workspace.task(async () => {
      if (
        !(await this.subtitles.apply()) ||
        this.subtitles.dirty ||
        !this.alive ||
        (expected && this.subtitles.snapshot !== expected) ||
        this.media.status.session !== session ||
        this.tableView.filterKey !== filter ||
        (visible && this.tableView.indexOf(id) < 0) ||
        !this.subtitles.snapshot.cues.some((c) => c.id === id)
      )
        return;
      if (id !== this.subtitles.selected) this.effects.userSelectedCue?.();
      if (presentation === 'inspect') {
        const snapshot = this.subtitles.snapshot;
        this.subtitles.inspectCue(id);
        this.timeline.frameCue(
          this.subtitles.cue!,
          this.effects.zoomToCue?.() ?? true,
        );
        await this.revealSelection();
        selected =
          this.alive &&
          this.subtitles.snapshot === snapshot &&
          this.subtitles.selected === id &&
          this.media.status.session === session;
        return;
      }
      this.subtitles.select(
        id,
        mode,
        visible ? this.tableView.order : undefined,
      );
      selected = await this.presentSelection();
    });
    return selected;
  };
  private async presentSelection() {
    const snapshot = this.subtitles.snapshot;
    const cue = this.subtitles.cue;
    const session = this.media.status.session;
    if (cue) {
      this.timeline.frameCue(cue, this.effects.zoomToCue?.() ?? true);
      this.timeline.selectRange([cue.startMs / 1000, cue.endMs / 1000]);
    }
    await this.revealSelection();
    const current = () =>
      this.alive &&
      this.subtitles.snapshot === snapshot &&
      this.subtitles.cue === cue &&
      this.media.status.session === session;
    if (!current()) return false;
    if (cue && this.media.status.loaded)
      await commandMedia(
        { media: this.media, gestures: this.gestures },
        this.media.status.paused ||
          this.media.status.loopActive ||
          cue.endMs <= cue.startMs
          ? { kind: 'seek', seconds: cue.startMs / 1000 }
          : {
              kind: 'seekToCue',
              start: cue.startMs / 1000,
              end: cue.endMs / 1000,
            },
      );
    return current();
  }
  cueSelectionKey = (e: KeyboardEvent, id: number) => {
    if (e.isComposing || e.altKey || e.defaultPrevented) return;
    const modifier = e.ctrlKey || e.metaKey;
    const order = this.tableView.order;
    const index = this.tableView.indexOf(id);
    const targetIndex =
      e.key === 'ArrowUp'
        ? index - 1
        : e.key === 'ArrowDown'
          ? index + 1
          : e.key === 'Home'
            ? 0
            : e.key === 'End'
              ? order.length - 1
              : null;
    if (modifier && e.key.toLowerCase() === 'a') {
      e.preventDefault();
      void this.selectAllCues();
    } else if (modifier && e.code === 'Space') {
      e.preventDefault();
      void this.selectCue(id, 'toggle');
    } else if (targetIndex !== null) {
      e.preventDefault();
      const next = order[clamp(targetIndex, 0, order.length - 1)];
      if (next && !this.workspace.busy && !this.workspace.confirming)
        void this.moveCueFocus(next.id, modifier, e.shiftKey);
    }
  };
  moveCueFocus = async (id: number, modifier: boolean, extend: boolean) => {
    if (
      (!modifier || extend) &&
      !(await this.selectCue(
        id,
        extend ? (modifier ? 'addRange' : 'range') : 'replace',
      ))
    )
      return;
    await this.revealSelection(id);
    await tick();
    if (this.alive) this.effects.focusCue(id);
  };
  selectAllCues = async (): Promise<boolean> => {
    if (
      this.workspace.busy ||
      this.workspace.confirming ||
      this.cueMenu?.context
    )
      return false;
    const order = this.tableView.order;
    let selected = false;
    await this.workspace.task(async () => {
      this.suspendFollowing();
      if (
        !(await this.subtitles.apply()) ||
        this.subtitles.dirty ||
        !this.alive
      )
        return;
      const current = this.tableView.order;
      if (
        !current.length ||
        current.length !== order.length ||
        current.some((cue, i) => cue.id !== order[i]?.id)
      )
        return;
      this.subtitles.selectAll(current);
      selected = true;
    });
    return selected;
  };
  reviewNavigating = $state(false);
  requestProblem = async (id: string, inspect = true) => {
    if (
      this.workspace.busy ||
      this.workspace.confirming ||
      this.cueMenu?.context ||
      !this.subtitles.snapshot.cues.some((c) => String(c.id) === id)
    )
      return false;
    this.suspendFollowing();
    this.reviewNavigating = true;
    try {
      return await this.selectCue(
        Number(id),
        'replace',
        undefined,
        inspect ? 'inspect' : 'frame',
      );
    } finally {
      this.reviewNavigating = false;
    }
  };
  revealSelection = async (id: number | null = this.subtitles.selected) => {
    await tick();
    const viewport = this.effects.readList();
    if (!this.alive || !viewport) return;
    const index = this.tableView.indexOf(id);
    if (index >= 0)
      this.tableView.scrollTop = this.effects.scrollList(
        revealCueRow(
          index,
          viewport.scrollTop,
          viewport.height,
          this.tableView.rowHeight,
        ),
      );
  };
  listScrolled = (top: number) => {
    // Programmatic reveals set the acknowledged/clamped offset synchronously,
    // before the browser delivers its scroll event. Other movement is manual.
    if (Math.abs(top - this.tableView.scrollTop) > 1)
      this.following = changeFollowing(
        this.following,
        'scroll',
        this.subtitles.dirty,
      );
    this.tableView.scrollTop = top;
  };
  suspendFollowing = () => {
    this.following = changeFollowing(
      this.following,
      'suspend',
      this.subtitles.dirty,
    );
  };

  setFollowing = (enabled: boolean) => {
    if (enabled) this.media.allowFollowingCurrentPosition();
    this.following = changeFollowing(
      this.following,
      enabled ? 'enable' : 'disable',
      this.subtitles.dirty || this.editorFocused || this.workspace.busy,
    );
  };
  resumeFollowing = () => {
    this.media.allowFollowingCurrentPosition();
    this.tableView.clearFilter();
    this.lastRevealedCue = '';
    this.following = changeFollowing(
      this.following,
      'resume',
      this.subtitles.dirty || this.editorFocused,
    );
  };
  editAdjacent = async (action: 'nextCue' | 'previousCue') => {
    const cues = this.subtitles.snapshot.cues;
    const index = cues.findIndex((cue) => cue.id === this.subtitles.selected);
    const next =
      cues[clamp(index + (action === 'nextCue' ? 1 : -1), 0, cues.length - 1)];
    if (!next || !(await this.selectCue(next.id))) return false;
    await this.focusText();
    return true;
  };
  dispose = () => {
    this.alive = false;
  };
}
