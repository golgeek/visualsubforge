/** Capture the launcher now; only restore it if it still belongs to the DOM. */
export function captureFocus(): () => void {
  const target = document.activeElement;
  return () => {
    if (!(target instanceof HTMLElement) || !target.isConnected) return;
    // WebKit otherwise scrolls a partly visible waveform fully into view
    // after closing a dialog. Still reveal launchers that moved off screen.
    const box = target.getBoundingClientRect();
    target.focus({
      preventScroll:
        box.bottom > 0 &&
        box.top < innerHeight &&
        box.right > 0 &&
        box.left < innerWidth,
    });
  };
}
