import { toNamespacedPath } from 'node:path';

// Rust canonicalization may add a Windows extended-length prefix to a fixture path.
export function recoveryPaths(source) {
  return [source, toNamespacedPath(source)];
}

// Installed in each WebView so performance lanes can time from the click to the next paint.
export function installRecoveryDriver(browser) {
  return browser.execute(() => {
    window.__vsfRecoveryButton = (paths) =>
      [
        ...document.querySelectorAll('button[data-recovery-source]:enabled'),
      ].find((button) => paths.includes(button.dataset.recoverySource));
  });
}

export function recoverDocument(browser, until, source) {
  return until('enabled recovery action for ' + source, () =>
    browser.execute((paths) => {
      const button = window.__vsfRecoveryButton(paths);
      if (!button) return false;
      button.click();
      return true;
    }, recoveryPaths(source)),
  );
}
