import { interfaceText } from '../i18n/interface.svelte';
import type { DocumentSession } from '../document/document-session.svelte';
import type { MediaSession } from '../media/media-session.svelte';
import type { Workspace } from '../workspace/workspace.svelte';
import type { WorkspacePreferences } from '../settings/workspace-preferences.svelte';
import type { WorkspaceScenes } from '../timeline/workspace-scenes.svelte';
import type { QualitySession } from './quality-session.svelte';
import type { CueTableView } from '../cues/cue-table-view.svelte';
import { parseTime } from '../timeline/timeline';
export class WorkspaceQuality {
  draft = $derived.by(() => {
    const cue = this.subtitles.cue;
    if (!this.subtitles.dirty || !cue) return { value: null, error: '' };
    try {
      return {
        value: {
          cueId: cue.id,
          startMs: parseTime(this.subtitles.start, interfaceText()),
          endMs: parseTime(this.subtitles.end, interfaceText()),
          text: this.subtitles.text,
        },
        error: '',
      };
    } catch (failure) {
      return {
        value: null,
        error: failure instanceof Error ? failure.message : String(failure),
      };
    }
  });
  constructor(
    private workspace: Workspace,
    private subtitles: DocumentSession,
    private media: MediaSession,
    private quality: QualitySession,
    private tableView: CueTableView,
    private preferences: WorkspacePreferences,
    private scenes: WorkspaceScenes,
  ) {
    subtitles.connectEditQuality(() => quality.prepareEdit());
    // Consume a bundled report alongside the new document, before painting
    // obsolete rows. Table layout is wired only after workspace startup.
    $effect.pre(() => {
      if (!this.workspace.ready) return;
      const offsets = this.tableView.metricOffsets;
      const metrics =
        this.tableView.needsMetrics || this.preferences.showQualityMetrics;
      this.quality.configure(
        {
          session: this.media.status.session,
          enabled: this.subtitles.snapshot.loaded,
          generation: this.subtitles.snapshot.generation,
          revision: this.subtitles.snapshot.revision,
          context: `${this.media.status.session}/${this.preferences.qualityContext}/${this.scenes.sceneState.qualityKey}`,
          selected: this.subtitles.selected,
          indexIssues: true,
          metricsOffset: offsets[0] ?? 0,
          metricsLimit: metrics ? 200 : 0,
          metricOffsets: metrics ? offsets : [],
          draft: this.preferences.showQualityMetrics ? this.draft.value : null,
        },
        this.subtitles.snapshot.cues,
      );
    });
  }
}
