import { interfaceText } from '../i18n/interface.svelte';
import { tick } from 'svelte';
import { textFormat, type TextFormat } from '../client';
import type { CueEditing } from './cue-editing.svelte';
import type { TimelineView } from '../timeline/timeline-view.svelte';
import type { Workspace } from '../workspace/workspace.svelte';
import type { DocumentSession } from '../document/document-session.svelte';
import type { TimingGesture } from '../timing/timing-gesture.svelte';
import { traceApplyInput } from '../client';
import {
  planCueOperation,
  planGroupOperation,
  type GroupOperation,
} from './cue-operations';

export type CueAction =
  | 'createCue'
  | 'deleteCue'
  | 'splitCue'
  | 'splitInHalf'
  | 'mergePrevious'
  | 'mergeNext'
  | 'mergeAsDialog'
  | 'apply'
  | 'undo'
  | 'redo';
interface Owners {
  workspace: Workspace;
  subtitles: DocumentSession;
  gestures: TimingGesture;
  markerRevision?: () => number | undefined;
  refreshMarkers?: () => Promise<unknown>;
  timeline: Pick<TimelineView, 'selectRange' | 'boundCueId' | 'clearRange'>;
  splitMidpoint: CueEditing['splitMidpoint'];
  operationContext: Parameters<typeof planCueOperation>[1];
  suspendFollowing: () => void;
  revealSelection: () => Promise<void>;
  focusText: () => Promise<void>;
}

export async function commitSplitInHalf(
  subtitles: DocumentSession,
  id: number,
  midpoint: CueEditing['splitMidpoint'],
) {
  const version = subtitles.snapshot;
  const atMs = await midpoint(version, id);
  const action = { kind: 'split', cueId: id, atMs } as const;
  return subtitles.command(action, {
    version,
    plan: { action, selection: 'created' },
  });
}

export async function commitCueGroup(
  operation: GroupOperation,
  ids: readonly number[],
  subtitles: DocumentSession,
) {
  const plan = planGroupOperation(
    operation,
    ids,
    subtitles.snapshot.cues,
    interfaceText(),
  );
  return subtitles.command(plan.action, { plan });
}

export async function runCueAction(
  action: CueAction,
  owners: Owners,
  event?: Event,
) {
  const {
    workspace,
    subtitles,
    gestures,
    suspendFollowing,
    revealSelection,
    focusText,
  } = owners;
  gestures.cancelHeld();
  if (action === 'apply' && event && subtitles.cue && subtitles.dirty)
    traceApplyInput(event, subtitles.snapshot);
  // Native menu/keyboard history stays local to text inputs. Explicit buttons
  // use accepted document history even when the editor retains focus.
  const focused = document.activeElement;
  if (
    !event &&
    (action === 'undo' || action === 'redo') &&
    (focused instanceof HTMLInputElement ||
      focused instanceof HTMLTextAreaElement)
  ) {
    document.execCommand(action);
    return;
  }
  workspace.notice = '';
  await workspace.task(async () => {
    switch (action) {
      case 'splitInHalf': {
        const id = subtitles.selected;
        if (
          id === null ||
          subtitles.selectedIds.size !== 1 ||
          !(await subtitles.apply())
        )
          return;
        suspendFollowing();
        if (await commitSplitInHalf(subtitles, id, owners.splitMidpoint))
          await revealSelection();
        break;
      }
      case 'mergeAsDialog': {
        const ids = [...subtitles.selectedIds];
        if (!(await subtitles.apply())) return;
        suspendFollowing();
        if (await commitCueGroup(action, ids, subtitles))
          await revealSelection();
        break;
      }
      case 'createCue':
      case 'deleteCue':
      case 'splitCue':
      case 'mergePrevious':
      case 'mergeNext': {
        if (!(await subtitles.apply())) return;
        const plan = planCueOperation(
          action,
          owners.operationContext,
          interfaceText(),
        );
        suspendFollowing();
        await subtitles.command(plan.action, { plan });
        await revealSelection();
        if (action === 'createCue') await focusText();
        workspace.notice = interfaceText().t(`operations:${action}Done`);
        break;
      }
      case 'apply':
        if (await subtitles.apply())
          workspace.notice = interfaceText().t('operations:applied');
        break;
      case 'undo':
      case 'redo':
        if (!(await subtitles.apply())) return;
        if (
          subtitles.snapshot.loaded ||
          (action === 'undo'
            ? subtitles.snapshot.canUndo
            : subtitles.snapshot.canRedo)
        ) {
          const before = owners.markerRevision?.();
          try {
            if (!(await subtitles.command({ kind: action }))) return;
          } finally {
            await owners.refreshMarkers?.();
          }
          if (
            !subtitles.snapshot.loaded ||
            owners.markerRevision?.() !== before
          )
            return;
          suspendFollowing();
          // History is authoritative in Rust. Rebuild the visible selection from
          // the returned snapshot, never from the gesture's former preview.
          if (owners.timeline.boundCueId !== null) {
            const cue = subtitles.snapshot.cues.find(
              (c) => c.id === owners.timeline.boundCueId,
            );
            if (cue)
              owners.timeline.selectRange(
                [cue.startMs / 1000, cue.endMs / 1000],
                cue.id,
              );
            else owners.timeline.clearRange();
          }
          await revealSelection();
        }
        break;
    }
  });
}

// Textarea boundaries and JS string lengths both use UTF-16. Only accept the
// exact LF → \N expansion performed by Source::prepare_text for ASS/SSA.
export function acceptedSelection(
  draft: string,
  accepted: string,
  styled: boolean,
  start: number,
  end: number,
): [number, number] | null {
  if (draft === accepted) return [start, end];
  if (!styled || draft.replaceAll('\n', '\\N') !== accepted) return null;
  const offset = (at: number) =>
    draft.slice(0, at).replaceAll('\n', '\\N').length;
  return [offset(start), offset(end)];
}

export async function formatCueText(
  owners: {
    workspace: Workspace;
    subtitles: DocumentSession;
    alive(): boolean;
    editor(): HTMLTextAreaElement | undefined;
  },
  style: TextFormat,
) {
  const { workspace, subtitles } = owners;
  const cue = subtitles.cue;
  const textEditor = owners.editor();
  if (workspace.busy || workspace.confirming || !cue || !textEditor) return;
  const editor = textEditor;
  const before = editor.value;
  const beforeStyle = subtitles.style;
  const generation = subtitles.snapshot.generation;
  const id = subtitles.selected;
  const { selectionStart, selectionEnd, selectionDirection } = editor;
  await workspace.task(async () => {
    if (!(await subtitles.apply())) return;
    if (
      !owners.alive() ||
      subtitles.snapshot.generation !== generation ||
      subtitles.selected !== id ||
      subtitles.style !== beforeStyle
    )
      return;
    const accepted = subtitles.text;
    const range = acceptedSelection(
      before,
      accepted,
      subtitles.styled,
      selectionStart,
      selectionEnd,
    );
    if (!range) return;
    const snapshot = subtitles.snapshot;
    const result = await textFormat(accepted, ...range, style, {
      generation: snapshot.generation,
      revision: snapshot.revision,
      cueId: cue.id,
      styleName: beforeStyle,
    });
    if (
      !owners.alive() ||
      subtitles.snapshot !== snapshot ||
      subtitles.selected !== id ||
      subtitles.style !== beforeStyle ||
      subtitles.text !== accepted
    )
      return;
    subtitles.text = result.text;
    // Formatting is an explicit command: seal the typing group and give the
    // formatted result its own Rust history entry.
    if (!(await subtitles.apply(null)) || !owners.alive()) return;
    await tick();
    if (
      editor !== owners.editor() ||
      editor.value !== result.text ||
      subtitles.selected !== id ||
      subtitles.snapshot.generation !== generation
    )
      return;
    editor.focus();
    editor.setSelectionRange(result.start, result.end, selectionDirection);
    workspace.notice = interfaceText().t('operations:formatted');
  });
}
