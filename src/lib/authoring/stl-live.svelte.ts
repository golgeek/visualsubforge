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
    this.draft = updateDraft(this.draft, doc.cues, keep);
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
