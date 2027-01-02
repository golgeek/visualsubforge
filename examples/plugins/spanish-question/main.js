// Independently authored VSF example, GPL-3.0-or-later (repository LICENSE).
globalThis.VSFPlugin = {
  check(cue, host) {
    // Treat ASS/SSA line breaks and hard spaces as whitespace for this check.
    const ass = host.sourceFormat === 'ass' || host.sourceFormat === 'ssa';
    const text = (ass ? cue.text.replace(/\\[Nnh]/g, ' ') : cue.text).trim();
    if (!text.endsWith('?') || text.includes('¿') || !/\p{L}/u.test(text))
      return '';
    // Skip tags and any remaining escapes.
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
