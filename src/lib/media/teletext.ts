import type { StlFrame } from '../authoring/stl-live.svelte';

interface DocumentKey {
  generation: number;
  revision: number;
}

export function currentTeletext(
  live: {
    generation: number | null;
    revision: number | null;
    frames: StlFrame[];
  },
  document: DocumentKey,
) {
  return (
    live.generation === document.generation &&
    live.revision === document.revision &&
    live.frames.length > 0
  );
}
export interface TeletextPreview extends DocumentKey {
  frames: StlFrame[];
  grid: boolean;
}

type Send = (session: number, preview: TeletextPreview | null) => Promise<void>;

// One track upload at a time. Never let a late grid toggle replace a newer
// selection, or let a stale request restore the original after a new upload.
export class TeletextTrack {
  private send: Send;
  private next: { session: number; preview: TeletextPreview | null } | null =
    null;
  private sending = false;
  private session: number | null = null;

  constructor(send: Send) {
    this.send = send;
  }

  private pending() {
    return this.next;
  }

  async update(session: number, preview: TeletextPreview | null) {
    if (!preview && this.session !== session) return;
    // Keep ownership until removal is acknowledged. A failed IPC request
    // may leave the old track installed; never suppress an explicit retry.
    if (preview) this.session = session;
    this.next = { session, preview };
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.next) {
        const request = this.next;
        this.next = null;
        try {
          await this.send(request.session, request.preview);
          if (!request.preview && this.session === request.session) {
            // Disabling the toggle and invalidating the proof may request the
            // same removal. Drop only an acknowledged duplicate, never a retry.
            const pending = this.pending();
            if (pending?.session === request.session && !pending.preview)
              this.next = null;
            if (!this.next) this.session = null;
          }
        } catch (error) {
          if (!this.next) throw error;
        }
      }
    } finally {
      this.sending = false;
    }
  }
}
