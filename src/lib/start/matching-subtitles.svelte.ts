import { matchingSubtitles } from '../client';
import type { DocumentSession } from '../document/document-session.svelte';
import type { MediaSession } from '../media/media-session.svelte';
import type { Workspace } from '../workspace/workspace.svelte';

interface Offer {
  session: number;
  generation: number;
  paths: string[];
}

/** A suggestion is scoped to the empty workspace in which the video opened. */
export class MatchingSubtitles {
  private offer = $state.raw<Offer | null>(null);
  constructor(
    private workspace: Workspace,
    private media: MediaSession,
    private subtitles: DocumentSession,
    private blocked: () => boolean,
    private prepare: () => Promise<void>,
    private open: (path: string) => Promise<boolean>,
  ) {}

  private available() {
    const doc = this.subtitles.snapshot;
    return (
      !this.workspace.disposed &&
      !doc.loaded &&
      !doc.dirty &&
      this.subtitles.stateConfirmed &&
      !this.subtitles.dirty
    );
  }
  private current(session: number, generation: number) {
    return (
      this.media.status.session === session &&
      this.subtitles.snapshot.generation === generation &&
      this.available()
    );
  }
  async discover() {
    this.offer = null;
    if (!this.available()) return;
    // Video track selection may follow the open acknowledgement. Only show
    // the offer once we have a motion-video stream and recovery status.
    const { session } = this.media.status;
    const { generation } = this.subtitles.snapshot;
    // A missing directory or a superseded session needs no error dialog.
    const paths = await matchingSubtitles(session).catch(() => []);
    if (paths.length && this.current(session, generation))
      this.offer = { session, generation, paths };
  }
  get visible() {
    const offer = this.offer;
    return offer &&
      this.media.status.loaded &&
      this.media.status.videoStream !== null &&
      !this.blocked() &&
      this.current(offer.session, offer.generation)
      ? offer
      : null;
  }
  dismiss() {
    this.offer = null;
  }
  async choose(path: string) {
    const offer = this.visible;
    if (!offer?.paths.includes(path) || !this.workspace.canAct) return;
    await this.prepare();
    if (!this.workspace.canAct || this.visible !== offer) return;
    await this.workspace.task(async () => {
      if (await this.open(path)) this.dismiss();
    });
  }
}
