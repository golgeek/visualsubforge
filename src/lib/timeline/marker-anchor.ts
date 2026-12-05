import type { MediaSession } from '../media/media-session.svelte';
type MarkerTransport = Pick<
  MediaSession,
  'editCursorSeconds' | 'displayedFrameSeconds'
> & {
  status: Pick<MediaSession['status'], 'paused' | 'positionSeconds'>;
};

export function captureMarkerAnchor(
  clickedMs: number | null,
  media: MarkerTransport,
) {
  const { displayedFrameSeconds, status } = media;
  if (clickedMs !== null)
    return { anchorMs: clickedMs, source: 'pointer' as const };
  if (
    status.paused &&
    displayedFrameSeconds != null &&
    Number.isFinite(displayedFrameSeconds) &&
    displayedFrameSeconds >= 0
  ) {
    return {
      anchorMs: displayedFrameSeconds * 1000,
      source: 'displayedFrame' as const,
    };
  }
  // Without measured PTS, the edit cursor (or the sampled playback position)
  // is explicitly unsnapped. Never reconstruct a frame from nominal FPS.
  const seconds = status.paused
    ? media.editCursorSeconds
    : status.positionSeconds;
  return seconds != null && Number.isFinite(seconds) && seconds >= 0
    ? { anchorMs: Math.round(seconds * 1000), source: 'cursor' as const }
    : null;
}
