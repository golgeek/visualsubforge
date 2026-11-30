// Installed in each WebView so performance lanes can time from the click to the next paint.
export function installRecoveryDriver(browser) {
  return browser.execute(() => {
    window.__vsfRecoveryButton = (source) =>
      [
        ...document.querySelectorAll('button[data-recovery-source]:enabled'),
      ].find((button) => button.dataset.recoverySource === source);
  });
}

export function recoverDocument(browser, until, source) {
  return until('enabled recovery action for ' + source, () =>
    browser.execute((path) => {
      const button = window.__vsfRecoveryButton(path);
      if (!button) return false;
      button.click();
      return true;
    }, source),
  );
}
