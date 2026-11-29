import { TimelineView } from '../../../src/lib/timeline/timeline-view.svelte';
import type {
  DocumentSnapshot,
  DocumentAction,
  MediaAction,
  ReviewAction,
} from '../../../src/lib/client';

// Layer controlled IPC outcomes over the comparison fixture. The app keeps its
// real owners, editor timer, selection, dialogs, and workspace admission.
export class DraftSafetyModel {
  private calls: string[] = [];
  private failStatus = false;
  private readonly mode = new URLSearchParams(location.search).get('mode');
  digest = 'fixture';
  inspectionCase: 'same' | undefined;

  constructor(
    private host: HTMLElement,
    private snapshot: () => DocumentSnapshot,
    private invalidateReview: () => void,
  ) {
    host.addEventListener('fixture-read-version', () => {
      host.dataset.revision = String(this.snapshot().revision);
    });
    const record = (method: string) => this.record(method);
    const selectRange = TimelineView.prototype.selectRange;
    TimelineView.prototype.selectRange = function (range) {
      record('range ' + range.join(','));
      selectRange.call(this, range);
    };
  }

  private record(kind: string) {
    this.calls.push(kind);
    this.host.dataset.calls = JSON.stringify(this.calls);
  }

  async invoke(command: string, args: Record<string, unknown>) {
    const doc = this.snapshot();
    if (command === 'document_action') {
      const action = args.action as DocumentAction;
      this.record(action.kind);
      if (action.kind === 'status' && this.failStatus)
        throw new Error('Status unavailable');
      if (action.kind === 'edit') {
        if (this.mode === 'false') {
          this.failStatus = true;
          throw { kind: 'outcomeUnknown', message: 'Lost edit reply' };
        }
        if (this.mode === 'stale') {
          this.host.dataset.waiting = 'true';
          await new Promise<void>((resolve) =>
            this.host.addEventListener(
              'fixture-invalidate',
              () => {
                this.invalidateReview();
                resolve();
              },
              { once: true },
            ),
          );
          throw { kind: 'staleRevision', message: 'Review target changed' };
        }
        if (action.startMs >= action.endMs)
          throw { kind: 'rejected', message: 'Start must precede end' };
      }
    }
    if (command === 'review_action') {
      const action = args.action as ReviewAction;
      if (action.kind === 'inspectPackage') {
        this.record('inspect ' + action.key.revision);
        if (doc.revision && this.mode === 'renew') this.digest = 'updated';
        if (doc.revision && this.mode === 'same') this.inspectionCase = 'same';
      }
      if (action.kind === 'importPackage') {
        this.record('import ' + action.choice);
        if (
          action.key.revision !== doc.revision ||
          action.digest !== this.digest
        )
          throw new Error('Import used an obsolete inspection');
      }
    }
    if (command === 'media_action') {
      const a = args.action as MediaAction;
      if (
        a.kind === 'seek' ||
        a.kind === 'seekToCue' ||
        a.kind === 'playSelection'
      )
        this.record(JSON.stringify(a));
    }
    if (command === 'project_save' || command === 'create_project') {
      this.record(command);
      return {
        kind: command === 'project_save' ? 'saved' : 'created',
        attachment: { path: '/test.vsfproject', token: 1 },
      };
    }
    if (command === 'cue_split_midpoint') return 2500;
    if (command === 'cue_group_actions')
      return { mergeRun: null, mergeAsDialog: null, deleteMany: null };
    if (command === 'copy_cues' || command === 'paste_cues') {
      this.record(command + ' ' + args.revision);
      const summary = { count: 1, startMs: 1000, endMs: 3000 };
      if (command === 'copy_cues') return summary;
      doc.cues.push({ id: 9, startMs: 25000, endMs: 26000, text: 'Pasted' });
      doc.revision++;
      return { ...summary, document: structuredClone(doc), insertedIds: [9] };
    }
    return undefined;
  }
}
