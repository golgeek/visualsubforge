import type { StlProof, DocumentSnapshot, ProjectData } from '../client';
import { basic, blank, fields, updateDraft, type Draft } from './stl-draft';
export type StlFrame = StlProof['frames'][number];
// Export consent and preview are deliberately session-only.
function data({
  settings,
  profile,
  lastPicture,
}: Pick<Draft, 'settings' | 'profile' | 'lastPicture'>) {
  return { settings, profile, lastPicture };
}
function initial(doc: DocumentSnapshot) {
  const draft = blank();
  if (doc.stlSource) draft.settings = doc.stlSource.settings;
  return draft;
}

class Studio {
  enabled = $state(false);
  grid = $state(false);
  generation = $state<number | null>(null);
  revision = $state<number | null>(null);
  frames = $state.raw<StlFrame[]>([]);
  private draft = blank();
  private saved = blank();
  private dirty = $state(false);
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
      this.saved = this.draft = initial(doc);
      this.dirty = false;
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
    this.dirty =
      JSON.stringify(data(draft)) !== JSON.stringify(data(this.saved));
    this.resetPreview();
  }
  changed(owner: object, doc: DocumentSnapshot) {
    return (
      this.dirty && this.owner === owner && this.document === doc.generation
    );
  }
  restore(owner: object, doc: DocumentSnapshot, saved: ProjectData['stl']) {
    this.resetPreview();
    this.owner = owner;
    this.document = doc.generation;
    this.hidden.clear();
    const draft = initial(doc);
    if (saved) {
      // Positions on disk are one-based ordinals in the SHA-verified subtitle file.
      // An explicit auto/centre entry cancels a placement inherited from the master.
      // Ephemeral lookup, not reactive state.
      // eslint-disable-next-line svelte/prefer-svelte-reactivity
      const placements = new Map(
        draft.settings.placements.map((p) => [p.cueId, p]),
      );
      for (const p of saved.settings.placements) {
        const cueId = String(doc.cues[Number(p.cueId) - 1]!.id);
        if (p.row == null && p.align === 2) placements.delete(cueId);
        else placements.set(cueId, { ...p, cueId });
      }
      draft.settings = {
        ...saved.settings,
        placements: [...placements.values()],
      };
      draft.profile = saved.profile;
      draft.lastPicture = saved.lastPicture;
    }
    this.saved = this.draft = draft;
    this.dirty = false;
  }
  project(owner: object, doc: DocumentSnapshot) {
    if (!doc.loaded) return undefined;
    const draft = this.forDocument(owner, doc);
    if (
      !doc.stlSource &&
      draft.profile === basic &&
      !draft.lastPicture &&
      !draft.settings.placements.length &&
      !fields.some((key) => draft.settings[key])
    )
      return undefined;
    return {
      generation: doc.generation,
      revision: doc.revision,
      ...data(draft),
    };
  }
  published(
    owner: object,
    doc: DocumentSnapshot,
    input: ReturnType<Studio['project']>,
  ) {
    if (this.owner !== owner || this.document !== doc.generation) return;
    this.saved = input ? { ...blank(), ...data(input) } : blank();
    this.dirty =
      JSON.stringify(data(this.draft)) !== JSON.stringify(data(this.saved));
  }
  discard(owner: object, doc: DocumentSnapshot) {
    if (!this.changed(owner, doc)) return;
    this.hidden.clear();
    this.remember(this.saved);
  }
  show(doc: DocumentSnapshot, proof: StlProof) {
    this.generation = doc.generation;
    this.revision = doc.revision;
    this.frames = proof.frames;
    this.setEnabled(true);
  }
}
export const stlLive = new Studio();
