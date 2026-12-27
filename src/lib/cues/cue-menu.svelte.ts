import {
  DiagnosticError,
  diagnosticDetail,
  errorMessage,
} from '../ui/error-message';
import { DesktopFailure } from '../workspace/desktop-failure';
import {
  cueGroupActions,
  sceneMarkerTarget,
  type CueGroupActions,
  type MarkerTarget,
} from '../client';
import { captureMarkerAnchor } from '../timeline/marker-anchor';
import { formatTime } from '../timeline/timeline';
import type { SceneMarkers } from '../timeline/scene-markers.svelte';
import type { CueNavigation } from './cue-navigation.svelte';
import { HideVideo, type HideVideoEffects } from '../dialogs/hide-video.svelte';
import type { Workspace } from '../workspace/workspace.svelte';
import type { DocumentSession } from '../document/document-session.svelte';
import type { MediaSession } from '../media/media-session.svelte';
import type { TimelineView } from '../timeline/timeline-view.svelte';
import type { TimingGesture } from '../timing/timing-gesture.svelte';
import type { CueEditing } from './cue-editing.svelte';
import { commitCueGroup, commitSplitInHalf } from './cue-actions';
import { cursorSplitItem } from './cue-menu-split';
import {
  planCueOperation,
  orderedGroupIds,
  type CueOperation,
} from './cue-operations';

import { clipboardActions, isCueClipboardAction } from './cue-clipboard';
import type { CueClipboard } from './cue-clipboard-session';
import { interfaceText } from '../i18n/interface.svelte';

export interface CueMenuItem {
  id: string;
  label: string;
  reason?: string | null;
  detail?: string | undefined;
}

interface MenuContext {
  // A frame lookup updates the current menu without remounting its buttons.
  invocation: symbol;
  x: number;
  y: number;
  cueId: number | null;
  tableIds: number[] | null;
  markers: {
    target: MarkerTarget | null;
    reason: string | null;
    detail?: string;
  } | null;
  group: CueGroupActions | null;
  midpointReason: string | null;
  midpointDetail?: string;
  range: [number, number] | null;
  clickedMs: number | null;
  cursorMs: number | null;
  generation: number;
  revision: number;
  session: number;
}
interface Effects extends HideVideoEffects {
  clipboard: CueClipboard;
  openGroups: (cueIds: number[]) => Promise<void>;
  openShift: (cueIds: number[]) => Promise<void>;
  markers: SceneMarkers;
  snapDistancePx: () => number;
  overlaps: () => boolean;
  retireTooltip: () => Promise<void>;
  splitMidpoint: CueEditing['splitMidpoint'];
  captureFocus: () => () => void;
  operationContext: () => Parameters<typeof planCueOperation>[1];
}

export class CueMenu {
  context = $state.raw<MenuContext | null>(null);
  private committing = $state(false);
  private keepHidden = $state(false);
  private video: HideVideo;
  private returnFocus: (() => void) | null = null;
  constructor(
    private workspace: Workspace,
    private subtitles: DocumentSession,
    private media: MediaSession,
    private timeline: TimelineView,
    private gestures: TimingGesture,
    private navigation: CueNavigation,
    private effects: Effects,
  ) {
    this.video = new HideVideo({
      ...effects,
      remainingOcclusion: () => this.keepHidden || effects.remainingOcclusion(),
    });
  }
  get active() {
    return this.video.opening || this.committing;
  }
  get isOpen() {
    return this.video.active || this.committing;
  }
  get occluding() {
    return this.video.occluding || this.keepHidden;
  }
  get items(): CueMenuItem[] {
    return this.context ? this.itemsFor(this.context) : [];
  }
  private cursorSplit(menu: MenuContext, draftDirty = this.subtitles.dirty) {
    return cursorSplitItem(
      menu,
      {
        ...this.effects.operationContext(),
        draftDirty,
      },
      interfaceText(),
    );
  }
  private itemsFor(menu: MenuContext) {
    const text = interfaceText();
    const t = text.getFixedT(null, 'cueMenu');
    const ids = menu.tableIds;
    const group = menu.group;
    const items: CueMenuItem[] = clipboardActions
      .filter((id) => ids || id !== 'copyCues')
      .map((id) => ({
        id,
        label: text.t(`actions:${id}`),
        reason: this.effects.clipboard.reason(id, menu.cursorMs),
      }));
    if (ids) {
      items.push(
        {
          id: 'timingGroups',
          label: text.t('actions:timingGroups'),
        },
        {
          id: 'shiftCues',
          label: t('shift', {
            action: text.t('actions:shiftCues'),
            count: ids.length,
          }),
        },
      );
    }
    if (menu.markers) {
      const { target, reason, detail } = menu.markers;
      const time = (us: number) => formatTime(us / 1000).replace(',', '.');
      items.push(
        {
          id: 'addMarker',
          label: target
            ? t(target.measured ? 'addAt' : 'addEstimate', {
                time: time(target.atUs),
              })
            : t('add'),
          reason,
          detail,
        },
        {
          id: 'removeMarker',
          label: target?.remove
            ? t(
                target.remove.source === 'manual'
                  ? target.remove.measured
                    ? 'manual'
                    : 'manualEstimate'
                  : target.remove.measured
                    ? 'detected'
                    : 'detectedEstimate',
                { time: time(target.remove.atUs) },
              )
            : t('remove'),
          reason: reason ?? (target?.remove ? null : t('noMarker')),
          detail,
        },
      );
    }
    if (ids && group) {
      items.push(
        ...(
          [
            ['mergeRun', t('merge')],
            ['mergeAsDialog', t('dialog')],
            ['deleteMany', t('delete', { count: ids.length })],
          ] as const
        ).map(([id, label]) => ({
          id,
          label,
          reason: group[id]?.message ?? null,
          detail: group[id]?.detail,
        })),
      );
      return items;
    }
    if (menu.range) items.push({ id: 'create', label: t('create') });
    if (menu.cueId !== null) {
      items.push({ id: 'edit', label: t('edit') });
      items.push({
        id: 'fitCueEnd',
        label: text.t('actions:fitCueEnd'),
      });
      items.push({
        id: 'splitInHalf',
        label: t('half'),
        reason: menu.midpointReason,
        detail: menu.midpointDetail,
      });
      // Menu commands settle pending fields before dispatch.
      const cursorSplit = this.cursorSplit(menu, false);
      if (cursorSplit) items.push(cursorSplit);
      if (ids) {
        for (const [id, label] of [
          ['mergePrevious', text.t('operations:mergePrevious')],
          ['mergeNext', text.t('operations:mergeNext')],
        ] as const) {
          let reason: string | null = null;
          try {
            this.singlePlan(id, menu.cueId);
          } catch (error) {
            reason = error instanceof Error ? error.message : String(error);
          }
          items.push({ id, label, reason });
        }
      }
      items.push({ id: 'delete', label: text.t('operations:deleteCue') });
    }
    return items;
  }
  private singlePlan(action: CueOperation, id: number) {
    return planCueOperation(
      action,
      {
        ...this.effects.operationContext(),
        selected: id,
        draftDirty: false,
      },
      interfaceText(),
    );
  }
  async open(
    x: number,
    y: number,
    cueId: number | null,
    inRange: boolean,
    target: { row: HTMLButtonElement } | { clickedMs: number | null },
  ) {
    if (this.committing || !this.workspace.canAct || this.video.disposed)
      return;
    this.gestures.cancelHeld();
    const doc = this.subtitles.snapshot;
    const session = this.media.status.session;
    // Freeze cursor actions before draft settlement, tooltip retirement or occlusion.
    const clickedMs = 'clickedMs' in target ? target.clickedMs : null;
    const cursorMs =
      clickedMs ??
      (this.media.status.loaded
        ? Math.round(this.media.editCursorSeconds * 1000)
        : null);
    const row = 'row' in target ? target.row : null;
    // Capture the invocation before tooltip retirement, draft settlement or a
    // native hide. The display and playback clock can advance independently.
    const anchor =
      !row && this.media.status.loaded
        ? captureMarkerAnchor(clickedMs, this.media)
        : null;
    const snapMs = Math.round(
      (1000 * this.timeline.span * this.effects.snapDistancePx()) /
        Math.max(1, this.timeline.width),
    );
    const tableIds =
      row && cueId !== null
        ? this.subtitles.selectedIds.has(cueId)
          ? [...this.subtitles.selectedIds]
          : [cueId]
        : null;
    const returnFocus = row
      ? () => row.focus({ preventScroll: true })
      : this.effects.captureFocus();
    let attemptedHide = false;
    this.committing = true;
    try {
      await this.effects.retireTooltip();
      if (this.video.disposed) return;
      if (tableIds && cueId !== null) {
        try {
          if (!(await this.subtitles.apply()) || this.video.disposed) return;
        } catch (error) {
          await this.navigation.focusDraftField();
          throw error;
        }
        if (
          this.subtitles.snapshot.generation !== doc.generation ||
          this.media.status.session !== session
        )
          throw new Error(interfaceText().t('cueMenu:stale'));
        this.navigation.suspendFollowing();
        if (!this.subtitles.selectedIds.has(cueId))
          this.subtitles.select(cueId);
      }
      const candidate: MenuContext = {
        invocation: Symbol(),
        clickedMs,
        markers:
          row || !this.media.status.loaded
            ? null
            : {
                target: null,
                reason: anchor
                  ? interfaceText().t('cueMenu:locating')
                  : interfaceText().t('cueMenu:noPosition'),
              },
        cursorMs,
        group: null,
        midpointReason: null,
        x,
        y,
        cueId,
        tableIds,
        range: inRange && this.timeline.range ? [...this.timeline.range] : null,
        generation: doc.generation,
        revision: this.subtitles.snapshot.revision,
        session,
      };
      const verify = () => {
        const current = this.subtitles.snapshot;
        if (
          candidate.generation !== current.generation ||
          candidate.revision !== current.revision ||
          session !== this.media.status.session
        )
          throw new Error(interfaceText().t('cueMenu:stale'));
      };
      if (tableIds && tableIds.length > 1) {
        candidate.group = await cueGroupActions(
          candidate,
          orderedGroupIds(
            tableIds,
            this.subtitles.snapshot.cues,
            interfaceText(),
          ),
        );
        if (this.video.disposed) return;
        verify();
      } else if (cueId !== null) {
        try {
          await this.effects.splitMidpoint(candidate, cueId);
        } catch (error) {
          candidate.midpointReason = errorMessage(error);
          if (error instanceof DiagnosticError)
            candidate.midpointDetail = error.detail;
        }
        if (this.video.disposed) return;
        verify();
      }
      if (!this.itemsFor(candidate).length) return;
      this.returnFocus = returnFocus;
      attemptedHide = true;
      await this.video.open(
        () => {
          verify();
          this.context = candidate;
        },
        { replace: true, overlaps: this.effects.overlaps },
      );
      if (anchor && this.context === candidate) {
        // Frame lookup is optional for the other menu actions.
        void sceneMarkerTarget(session, anchor.anchorMs, anchor.source, snapMs)
          .then(
            (target) => ({ target, reason: null }),
            (error: unknown) => ({
              target: null,
              reason: interfaceText().t('cueMenu:markerFailed'),
              detail: diagnosticDetail(error),
            }),
          )
          .then(async (markers) => {
            if (this.context !== candidate || this.video.disposed) return;
            // The timestamp and removal label can change the menu bounds.
            await this.video.open(
              () => {
                this.context = { ...candidate, markers };
              },
              {
                replace: true,
                overlaps: this.effects.overlaps,
              },
            );
          })
          .catch((error: unknown) => {
            if (!this.video.disposed) this.workspace.report(error);
          });
      }
    } catch (error) {
      if (!this.video.disposed) {
        this.workspace.report(error);
        await this.video.close({
          hide: () => {
            this.context = null;
            this.returnFocus = null;
          },
          restoreWhenIdle: attemptedHide,
          failed: (restoreError) => {
            const detail = [error, restoreError]
              .map((cause) =>
                cause instanceof DesktopFailure ||
                cause instanceof DiagnosticError
                  ? cause.detail
                  : diagnosticDetail(cause),
              )
              .filter(Boolean)
              .join(' · ');
            this.workspace.report(
              new DiagnosticError(
                [error, restoreError].map(errorMessage).join(' · '),
                detail,
              ),
            );
          },
        });
      }
    } finally {
      this.committing = false;
    }
  }
  close(restoreFocus = true) {
    return this.video.close({
      hide: () => {
        this.context = null;
        // Menu cancellation returns focus immediately; modals wait for their
        // disabled launcher to render after restoration instead.
        if (restoreFocus) this.returnFocus?.();
        this.returnFocus = null;
      },
      failed: (error) => {
        this.workspace.report(error);
      },
    });
  }
  async choose(action: string) {
    const context = this.context;
    if (!context || this.workspace.busy || this.video.disposed) return;
    const item = this.items.find((item) => item.id === action);
    if (!item || item.reason) return;
    this.committing = true;
    this.workspace.error = '';
    this.keepHidden = this.video.occluding;
    const returnFocus = this.returnFocus;
    try {
      await this.close(false);
      if (this.video.disposed) return;
      const doc = this.subtitles.snapshot;
      if (
        context.generation !== doc.generation ||
        context.revision !== doc.revision ||
        context.session !== this.media.status.session
      )
        throw new Error(interfaceText().t('cueMenu:stale'));
      if (isCueClipboardAction(action)) {
        await this.effects.clipboard.run(action, context.cursorMs);
        return;
      }
      if (!(await this.subtitles.apply()) || this.video.disposed) return;
      if (
        context.generation !== this.subtitles.snapshot.generation ||
        context.session !== this.media.status.session
      )
        throw new Error(interfaceText().t('cueMenu:stale'));
      if (action === 'addMarker' || action === 'removeMarker') {
        if (!context.markers?.target) return;
        await this.effects.markers.edit(
          context.markers.target,
          action === 'addMarker' ? 'add' : 'remove',
        );
        return;
      }
      this.navigation.suspendFollowing();
      if (
        (action === 'shiftCues' || action === 'timingGroups') &&
        context.tableIds
      ) {
        if (context.revision !== this.subtitles.snapshot.revision)
          throw new Error(interfaceText().t('cueMenu:changed'));
        const ids = orderedGroupIds(
          context.tableIds,
          this.subtitles.snapshot.cues,
          interfaceText(),
        );
        // Return focus to the invoking row so the dialog can restore it on close.
        this.committing = false;
        returnFocus?.();
        if (action === 'timingGroups') await this.effects.openGroups(ids);
        else await this.effects.openShift(ids);
      } else if (action === 'create' && context.range) {
        const plan = planCueOperation(
          'createCue',
          {
            ...this.effects.operationContext(),
            range: context.range,
            draftDirty: false,
          },
          interfaceText(),
        );
        await this.subtitles.command(plan.action, { plan });
        if (this.video.disposed) return;
        await this.navigation.revealSelection();
        if (this.video.disposed) return;
        await this.navigation.focusText();
      } else if (
        context.tableIds &&
        (action === 'mergeRun' ||
          action === 'mergeAsDialog' ||
          action === 'deleteMany')
      ) {
        if (
          (await commitCueGroup(action, context.tableIds, this.subtitles)) &&
          !this.video.disposed
        )
          await this.navigation.revealSelection();
      } else if (context.cueId !== null) {
        if (
          !this.subtitles.snapshot.cues.some((cue) => cue.id === context.cueId)
        )
          throw new Error(interfaceText().t('cueMenu:gone'));
        if (action === 'fitCueEnd') {
          await this.gestures.fitSettledEnd(context.cueId);
          if (!this.video.disposed) returnFocus?.();
        } else if (action === 'splitAtCursor') {
          // Replan against the settled draft using the invocation-time cursor.
          const split = this.cursorSplit(context);
          if (!split) return;
          if (!split.plan) throw new Error(split.reason);
          const { plan } = split;
          if (
            (await this.subtitles.command(plan.action, {
              version: this.subtitles.snapshot,
              plan,
            })) &&
            !this.video.disposed
          )
            await this.navigation.revealSelection();
        } else if (action === 'splitInHalf') {
          if (
            (await commitSplitInHalf(
              this.subtitles,
              context.cueId,
              this.effects.splitMidpoint,
            )) &&
            !this.video.disposed
          )
            await this.navigation.revealSelection();
        } else if (
          action === 'delete' ||
          action === 'mergePrevious' ||
          action === 'mergeNext'
        ) {
          const plan = this.singlePlan(
            action === 'delete' ? 'deleteCue' : action,
            context.cueId,
          );
          await this.subtitles.command(plan.action, { plan });
          if (this.video.disposed) return;
          if (action === 'delete') this.navigation.focusWaveform();
          else await this.navigation.revealSelection();
        } else {
          this.subtitles.select(context.cueId);
          await this.navigation.revealSelection();
          if (this.video.disposed) return;
          await this.navigation.focusText();
        }
      }
    } catch (error) {
      if (!this.video.disposed) this.workspace.report(error);
    } finally {
      const restore = this.keepHidden && !this.video.disposed;
      this.keepHidden = false;
      try {
        if (restore)
          await this.effects.occlude(this.effects.remainingOcclusion());
      } catch (error) {
        if (!this.video.disposed) this.workspace.report(error);
      } finally {
        this.committing = false;
      }
    }
  }
  dispose() {
    this.video.dispose();
    this.context = null;
    this.returnFocus = null;
  }
}
