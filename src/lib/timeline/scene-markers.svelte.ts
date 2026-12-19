import { interfaceText } from '../i18n/interface.svelte';
import {
  sceneMarkerEdit,
  sceneMarkerStatus,
  type MarkerStatus,
  type MarkerTarget,
} from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
import type { MediaSession } from '../media/media-session.svelte';

/** Rust owns the overlay and saved checkpoint. New media begins with an empty
 * overlay. Project attachment, edits and history can publish a new one. */
export class SceneMarkers {
  private session: number | null = null;
  private value = $state.raw<(MarkerStatus & { session: number }) | null>(null);
  private epoch = 0;
  constructor(
    private media: MediaSession,
    private document: DocumentSession,
  ) {}
  get status() {
    return this.value?.session === this.media.status.session
      ? this.value
      : null;
  }
  async refresh(attaching = false) {
    const session = this.media.status.session;
    if (this.session !== session && (!attaching || !this.media.status.loaded))
      return null;
    this.session = session;
    const epoch = ++this.epoch;
    const status = await sceneMarkerStatus(session);
    if (this.media.status.session !== session)
      throw new Error(interfaceText().t('scenes:readChanged'));
    if (epoch === this.epoch) this.value = { ...status, session };
    return status;
  }
  async edit(target: MarkerTarget, action: 'add' | 'remove') {
    const session = target.session;
    if (this.media.status.session !== session)
      throw new Error(interfaceText().t('scenes:menuChanged'));
    this.session = session;
    const epoch = ++this.epoch;
    try {
      const status = await sceneMarkerEdit(
        target,
        action,
        this.document.snapshot,
      );
      if (epoch === this.epoch && this.media.status.session === session)
        this.value = { ...status, session };
    } finally {
      // A lost reply can follow a Rust commit. Reconcile without replaying it.
      if (this.media.status.session === session) {
        await this.document.command(
          { kind: 'status' },
          { preserveDraft: true },
        );
        await this.refresh();
      }
    }
  }
}
