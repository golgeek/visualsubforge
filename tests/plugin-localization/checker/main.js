globalThis.VSFPlugin = {
  check(cue, host) {
    if (!/[ \t]+$/.test(cue.text)) return '';
    host.findingMessage?.('trailing', { number: cue.index });
    return 'Trailing whitespace in cue ' + cue.index;
  },
  fix(cue, host) {
    host.update(cue.id, { text: cue.text.replace(/[ \t]+$/, '') });
  },
};
