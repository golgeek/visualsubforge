import { planCueOperation, type OperationContext } from './cue-operations.ts';
import { errorMessage } from '../ui/error-message.ts';

export function cursorSplitItem(
  menu: {
    cueId: number | null;
    tableIds: readonly number[] | null;
    clickedMs: number | null;
    midpointReason: string | null;
  },
  context: OperationContext,
  paused: boolean,
) {
  if (menu.tableIds !== null || menu.cueId === null) return null;
  const item = { id: 'splitAtCursor', label: 'Split at Cursor' };
  try {
    // The midpoint trial checks the same cue format and minimum duration.
    if (menu.midpointReason) throw new Error(menu.midpointReason);
    if (menu.clickedMs === null && !paused)
      throw new Error('Pause playback first');
    const plan = planCueOperation('splitCue', {
      ...context,
      selected: menu.cueId,
      positionSeconds:
        menu.clickedMs === null
          ? context.positionSeconds
          : menu.clickedMs / 1000,
    });
    return { ...item, plan, reason: null };
  } catch (error) {
    return { ...item, plan: null, reason: errorMessage(error) };
  }
}
