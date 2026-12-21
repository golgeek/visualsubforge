import { announceStatus, isTauri, windowPlatform } from '../client';

// WebKitGTK can expose the live region but omit the text insertion that
// Orca listens for. Send only the settled catalog message, never input text.
export function politeStatus(node: HTMLElement, initial: string) {
  if (!isTauri() || windowPlatform() !== 'linux') return;
  return settledStatus(node, initial, (message) => {
    if (message) void announceStatus(message);
  });
}

export function settledStatus(
  node: HTMLElement,
  initial: string,
  report: (message: string) => void,
) {
  const dialog = node.closest('dialog');
  if (!dialog) return;

  let timer: number | undefined;
  let last = '';
  let pending = '';
  const postpone = () => {
    if (pending) update(pending);
  };
  function update(message: string) {
    window.clearTimeout(timer);
    pending = '';
    if (!message) {
      if (last) report('');
      last = '';
      return;
    }
    if (last === message) return;
    const field = document.activeElement;
    if (!field || !dialog?.contains(field) || field.matches('button')) return;
    pending = message;
    timer = window.setTimeout(() => {
      pending = '';
      if (
        document.hasFocus() &&
        document.activeElement === field &&
        node.textContent?.trim() === message
      ) {
        last = message;
        report(message);
      }
    }, 600);
  }
  dialog.addEventListener('input', postpone);
  update(initial);
  return {
    update,
    destroy() {
      window.clearTimeout(timer);
      dialog.removeEventListener('input', postpone);
    },
  };
}
