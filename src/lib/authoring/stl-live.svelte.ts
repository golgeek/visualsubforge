import type { StlProof, DocumentSnapshot } from '../client';
import { blank, updateDraft, type Draft } from './stl-draft';
export type StlFrame = StlProof['frames'][number];
// One in-memory export draft per open document. No writes to the editor or the source file.
class Studio {
  enabled = $state(false);
  grid = $state(false);
  generation = $state<number | null>(null);
  revision = $state<number | null>(null);
  frames = $state.raw<StlFrame[]>([]);
  private draft = blank();
  // Keep removed placements out of export, but restore them on Undo by stable ID.
  private hidden = new Map<string, Draft['settings']['placements'][number]>();
  private owner: object | null = null;
  private document: number | null = null;
  setEnabled(enabled: boolean) {
    this.enabled = enabled;
  }
  resetPreview() {
    this.enabled = false;
    this.generation = null;
    this.revision = null;
    this.frames = [];
  }
  forDocument(owner: object, doc: DocumentSnapshot) {
    const keep = this.owner === owner && this.document === doc.generation;
    if (!keep || this.revision !== doc.revision) this.resetPreview();
    this.document = doc.generation;
    this.owner = owner;
    if (!keep) {
      this.hidden.clear();
      this.draft = blank();
      if (doc.stlSource) this.draft.settings = doc.stlSource.settings;
    }
    const present = new Set(doc.cues.map((cue) => String(cue.id)));
    const settings = this.draft.settings;
    const placements = [...settings.placements, ...this.hidden.values()];
    this.hidden.clear();
    for (const p of placements)
      if (!present.has(p.cueId)) this.hidden.set(p.cueId, p);
    this.draft = updateDraft(
      { ...this.draft, settings: { ...settings, placements } },
      doc.cues,
      true,
    );
    return this.draft;
  }
  remember(draft: Draft) {
    this.draft = draft;
    this.resetPreview();
  }
  show(doc: DocumentSnapshot, proof: StlProof) {
    this.generation = doc.generation;
    this.revision = doc.revision;
    this.frames = proof.frames;
    this.setEnabled(true);
  }
}
export const stlLive = new Studio();
