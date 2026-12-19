// Exercise the actual CueEditor handlers without invoking document commands.
export async function installEditorInput(browser) {
  await browser.execute(() => {
    const rendered = () =>
      new Promise((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(resolve)),
      );
    window.__vsfEditorInput = {
      commit: () => {
        const editor = document.querySelector('[aria-label="Subtitle text"]');
        if (!editor || editor.disabled)
          throw new Error('Cue editor unavailable');
        editor.dispatchEvent(
          new KeyboardEvent('keydown', {
            key: 'Enter',
            ctrlKey: true,
            bubbles: true,
            cancelable: true,
          }),
        );
        return rendered();
      },
      discard: () => {
        const discard = [
          ...document.querySelectorAll('.editorfooter button'),
        ].find((button) => button.textContent.trim() === 'Discard draft');
        if (!discard || discard.disabled)
          throw new Error('Discard draft unavailable');
        discard.click();
        return rendered();
      },
    };
  });
}
export function commitCue(browser) {
  return browser.execute(() => window.__vsfEditorInput.commit());
}
export function discardCue(browser) {
  return browser.execute(() => window.__vsfEditorInput.discard());
}
