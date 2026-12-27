import { tick, untrack } from 'svelte';
import { clamp } from '../timeline/timeline';
import {
  changeFollowing,
  followedSelection,
  revealCueRow,
  type CueFollowing,
} from './cue-following';
import type { CueSelection, SelectionMode } from './cue-selection';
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
  private listClick: {
    id: number;
    generation: number;
    result: Promise<boolean>;
    group: CueSelection | undefined;
  } | null = null;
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
      if (
        this.following !== 'following' ||
        this.media.status.runState !== 'running'
      ) {
        this.lastRevealedCue = '';
        return;
      }
      if (
        !this.workspace.canAct ||
        this.media.pending ||
        this.media.awaitingSeekPosition ||
        this.media.status.seeking
      )
        return;
      const activeIds = this.tableView.activeIds;
      const selected = untrack(() => this.subtitles.selected);
      const next = activeIds.length
        ? followedSelection(activeIds, selected, 'following', false)
        : null;
      const protectDraft =
        this.editorFocused || this.subtitles.dirty || this.subtitles.committing;
      const index = this.tableView.indexOf(next);
      const key = `${this.subtitles.snapshot.generation}:${next}:${this.tableView.height}:${this.tableView.filterKey}:${index}:${protectDraft}`;
      untrack(() => {
        if (key === this.lastRevealedCue) return;
        this.lastRevealedCue = key;
        if (!protectDraft && next !== selected)
          this.subtitles.select(next, 'focus');
        const viewport = this.effects.readList();
        if (viewport && index >= 0) {
          this.tableView.scrollTop = this.effects.scrollList(
            revealCueRow(
              index,
              viewport.scrollTop,
              this.tableView.height,
              this.tableView.rowHeight,
            ),
          );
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
    await tick();
    if (this.alive && this.subtitles.cue) this.effects.focusText();
  };
  selectCue = async (
    id: number,
    mode: SelectionMode = 'replace',
    expected?: DocumentSnapshot,
    presentation: 'list' | 'waveform' | 'frame' | 'inspect' = 'frame',
    scope?: CueSelection,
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
    const initialSnapshot = this.subtitles.snapshot;
    const applyingDraft = this.subtitles.dirty;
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
      const snapshot = this.subtitles.snapshot;
      // Applying this navigation's own draft can advance the same document.
      if (
        presentation === 'inspect' &&
        snapshot !== initialSnapshot &&
        (!applyingDraft || snapshot.generation !== initialSnapshot.generation)
      )
        return;
      if (id !== this.subtitles.selected) this.effects.userSelectedCue?.();
      if (presentation === 'inspect') {
        this.subtitles.inspectCue(id, scope !== undefined);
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
        scope,
      );
      const cue = this.subtitles.cue;
      const captured = this.subtitles.snapshot;
      if (cue && presentation !== 'list') {
        this.timeline.selectRange(
          [cue.startMs / 1000, cue.endMs / 1000],
          cue.id,
        );
        if (this.media.loop.active(session)) {
          await this.media.loop.flush();
          if (
            !this.alive ||
            this.media.status.session !== session ||
            this.subtitles.snapshot !== captured ||
            this.subtitles.cue !== cue ||
            this.timeline.boundCueId !== cue.id
          )
            return;
        }
        if (presentation === 'frame')
          this.timeline.frameCue(cue, this.effects.zoomToCue?.() ?? true);
        if (
          this.media.status.loaded &&
          !(await this.media.placePoint(cue.startMs / 1000))
        )
          return;
      }
      await this.revealSelection();
      selected =
        this.alive &&
        this.subtitles.snapshot === captured &&
        this.subtitles.cue === cue &&
        this.media.status.session === session;
    });
    return selected;
  };
  selectListRow = (id: number, mode: SelectionMode = 'replace') => {
    const group =
      mode === 'replace' && this.subtitles.selectedIds.size > 1
        ? this.subtitles.cueSelection
        : undefined;
    const generation = this.subtitles.snapshot.generation;
    const result = this.selectCue(
      id,
      mode === 'replace' && this.subtitles.selectedIds.has(id) ? 'focus' : mode,
      undefined,
      'list',
    );
    this.listClick = { id, generation, result, group };
    return result;
  };
  activateCue = async (id: number, frame = false) => {
    // A list double-click arrives before a slow first-click draft commit finishes.
    const click = frame && this.listClick?.id === id ? this.listClick : null;
    if (
      click &&
      (!(await click.result) ||
        this.listClick !== click ||
        click.generation !== this.subtitles.snapshot.generation)
    )
      return false;
    this.listClick = null;
    if (
      !(await this.selectCue(
        id,
        'focus',
        undefined,
        frame ? 'frame' : 'waveform',
        click?.group,
      ))
    )
      return false;
    await this.focusText();
    return true;
  };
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
      void this.selectRows('all');
    } else if (modifier && e.code === 'Space') {
      e.preventDefault();
      void this.selectListRow(id, 'toggle');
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
      !(await this.selectListRow(
        id,
        extend ? (modifier ? 'addRange' : 'range') : 'replace',
      ))
    )
      return;
    await this.revealSelection(id);
    await tick();
    if (this.alive) this.effects.focusCue(id);
  };
  keepVisibleOnly = async () => {
    if (!(await this.selectRows('selected'))) return false;
    const id = this.subtitles.selected;
    if (id !== null) {
      await this.revealSelection(id);
      await tick();
      if (this.alive) this.effects.focusCue(id);
    }
    return true;
  };
  private async selectRows(mode: 'all' | 'selected'): Promise<boolean> {
    if (
      this.workspace.busy ||
      this.workspace.confirming ||
      this.cueMenu?.context
    )
      return false;
    const generation = this.subtitles.snapshot.generation;
    const rows = () =>
      mode === 'all'
        ? this.tableView.order
        : this.tableView.order.filter((cue) =>
            this.subtitles.selectedIds.has(cue.id),
          );
    const order = rows();
    let selected = false;
    await this.workspace.task(async () => {
      try {
        if (
          !(await this.subtitles.apply()) ||
          this.subtitles.dirty ||
          !this.alive
        )
          return;
      } catch (error) {
        await this.focusDraftField();
        throw error;
      }
      const current = rows();
      if (
        this.subtitles.snapshot.generation !== generation ||
        (!current.length && mode === 'all') ||
        current.length !== order.length ||
        current.some((cue, i) => cue.id !== order[i]?.id)
      )
        return;
      this.suspendFollowing();
      this.subtitles.selectAll(current);
      selected = true;
    });
    return selected;
  }
  reviewNavigating = $state(false);
  requestProblem = async (
    id: string,
    inspect = true,
    preserveSelection = false,
  ) => {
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
        preserveSelection ? this.subtitles.cueSelection : undefined,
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
    this.following = enabled ? 'following' : 'off';
    if (enabled) this.jumpToCurrentCue();
  };
  resumeFollowing = () => {
    this.tableView.clearFilter();
    this.lastRevealedCue = '';
    this.following = changeFollowing(this.following, 'resume', false);
    if (this.following === 'following') this.jumpToCurrentCue();
  };
  private jumpToCurrentCue() {
    this.media.allowFollowingCurrentPosition();
    const id = this.tableView.activeIds[0];
    if (id === undefined || !this.workspace.canAct) return;
    if (
      !this.subtitles.dirty &&
      !this.editorFocused &&
      !this.subtitles.committing
    )
      this.subtitles.select(id, 'focus');
    void this.revealSelection(id);
  }
  playAdjacent = async (next: boolean) => {
    const cues = this.subtitles.snapshot.cues;
    const index = cues.findIndex((cue) => cue.id === this.subtitles.selected);
    const target = cues[index + (next ? 1 : -1)];
    if (
      !target ||
      !(await this.selectCue(target.id, 'focus', undefined, 'waveform'))
    )
      return;
    await this.workspace.run('restartPlayback');
  };
  editAdjacent = async (action: 'nextCue' | 'previousCue') => {
    const cues = this.subtitles.snapshot.cues;
    const index = cues.findIndex((cue) => cue.id === this.subtitles.selected);
    const next =
      cues[clamp(index + (action === 'nextCue' ? 1 : -1), 0, cues.length - 1)];
    if (!next || !(await this.selectListRow(next.id))) return false;
    await this.focusText();
    return true;
  };
  dispose = () => {
    this.alive = false;
  };
}
