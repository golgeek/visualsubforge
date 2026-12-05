interface MarkerTransport {
  status: { paused: boolean; positionSeconds: number | null };
  editCursorSeconds?: number | null;
  displayedFrameSeconds?: number | null;
  settledPosition: number | null;
}

// Older transport adapters lack the cursor or the PTS observation. Keep that
// absence explicit in the menu rather than inferring a frame from the clock.
export function captureMarkerAnchor(
  clickedMs: number | null,
  media: MarkerTransport,
) {
  const { displayedFrameSeconds, settledPosition, status } = media;
  if (clickedMs !== null)
    return { anchorMs: clickedMs, source: 'pointer' as const };
  if (
    status.paused &&
    settledPosition !== null &&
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
    ? (media.editCursorSeconds ?? settledPosition ?? status.positionSeconds)
    : status.positionSeconds;
  return seconds != null && Number.isFinite(seconds) && seconds >= 0
    ? { anchorMs: Math.round(seconds * 1000), source: 'cursor' as const }
    : null;
}
