import { english } from '../i18n/language.ts';
import { planCueOperation, type OperationContext } from './cue-operations.ts';
import { errorMessage } from '../ui/error-message.ts';

export function cursorSplitItem(
  menu: {
    cueId: number | null;
    tableIds: readonly number[] | null;
    cursorMs: number | null;
    midpointReason: string | null;
  },
  context: OperationContext,
  text = english,
) {
  if (menu.tableIds !== null || menu.cueId === null) return null;
  const item = { id: 'splitAtCursor', label: text.t('cueMenu:cursor') };
  try {
    // The midpoint trial checks the same cue format and minimum duration.
    if (menu.midpointReason) throw new Error(menu.midpointReason);
    if (menu.cursorMs === null) throw new Error(text.t('availability:cursor'));
    const plan = planCueOperation(
      'splitCue',
      {
        ...context,
        selected: menu.cueId,
        positionSeconds: menu.cursorMs / 1000,
      },
      text,
    );
    return { ...item, plan, reason: null };
  } catch (error) {
    return { ...item, plan: null, reason: errorMessage(error) };
  }
}
