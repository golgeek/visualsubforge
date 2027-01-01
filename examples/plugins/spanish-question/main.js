// Independently authored VSF example, GPL-3.0-or-later (repository LICENSE).
globalThis.VSFPlugin = {
  check(cue, host) {
    const text = cue.text.trim();
    if (!text.endsWith('?') || text.includes('¿') || !/\p{L}/u.test(text))
      return '';
    // Work only on plain dialogue. Don't guess where a tag or escape ends.
    if (/[<>{}\\]/.test(text) || text.includes('://')) return '';
    if (
      host.settings.skipContinuations &&
      (text.startsWith('…') || text.startsWith('...'))
    )
      return '';
    host.findingMessage?.('opening', { number: cue.index });
    return 'Check for a missing ¿ in cue ' + cue.index;
  },
};
