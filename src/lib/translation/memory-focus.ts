// WebKitGTK can scroll an already visible button out of a nested pane when
// Orca centers it after collapse. The request can arrive several frames later.
// Restore visibility at most once and always yield to subsequent user input.
export function watchMemoryCollapse(button: HTMLButtonElement) {
  const events = new AbortController();
  const observer = new IntersectionObserver(
    (entries) => {
      // Only the latest observation describes the current clipping.
      const entry = entries.at(-1);
      if (!entry || events.signal.aborted || entry.intersectionRatio === 1)
        return;
      stop();
      if (button.isConnected && document.activeElement === button)
        button.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    },
    { threshold: 1 },
  );
  const timeout = window.setTimeout(stop, 1200);
  function stop() {
    events.abort();
    observer.disconnect();
    clearTimeout(timeout);
  }
  const options = { signal: events.signal, capture: true, passive: true };
  for (const type of [
    'keydown',
    'pointerdown',
    'touchstart',
    'wheel',
    'resize',
  ])
    window.addEventListener(type, stop, options);
  window.addEventListener('blur', stop, { signal: events.signal });
  button.addEventListener('blur', stop, options);
  observer.observe(button);
  return stop;
}
