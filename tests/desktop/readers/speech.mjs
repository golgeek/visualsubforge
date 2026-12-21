import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { nvda, voiceOver } from '@guidepup/guidepup';

const run = promisify(execFile);

// Guidepup polls VoiceOver after its callback returns. Sample throughout the
// input and quiet period instead, excluding the previous field's last phrase.
// Consecutive identical phrases are indistinguishable with this API.
async function macPhrases(action) {
  const last = async () =>
    (
      await run(
        '/usr/bin/osascript',
        ['-e', 'tell application "VoiceOver" to return content of last phrase'],
        { timeout: 3000 },
      )
    ).stdout.trim();
  let previous = await last();
  const changes = [];
  let active = true;
  const sample = async () => {
    while (active) {
      await delay(80);
      const current = await last();
      if (current && current !== previous) changes.push(current);
      previous = current;
    }
  };
  await Promise.all([
    sample(),
    action().finally(() => {
      active = false;
    }),
  ]);
  return changes.join(' ');
}

export async function startReader() {
  const mac = process.platform === 'darwin';
  const name = mac ? 'VoiceOver' : 'NVDA';
  if (
    (!mac && process.platform !== 'win32') ||
    process.env.VSF_READER !== name ||
    process.env.GITHUB_ACTIONS !== 'true' ||
    process.env.VSF_RUNNER_ENVIRONMENT !== 'github-hosted'
  ) {
    throw new Error(
      'Reader automation requires a matching disposable GitHub runner.',
    );
  }
  const reader = mac ? voiceOver : nvda;
  await reader.start({ capture: true });
  return {
    stop: () => reader.stop(),
    async capture(action, expected, otherLanguage) {
      const phrase = mac
        ? await macPhrases(action)
        : (await reader.capture(action, { capture: true })).spokenPhrase;
      return summarize(name, phrase, expected, otherLanguage);
    },
  };
}

export function summarize(name, phrase, expected, otherLanguage) {
  // Keep only counts. Other speech may include unrelated system content.
  const words = (s) =>
    s
      .normalize('NFC')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  const spoken = words(phrase);
  const count = (status) =>
    Array.from(
      spoken.matchAll(new RegExp('(?:^| )' + words(status) + '(?= |$)', 'gu')),
    ).length;
  return {
    reader: name,
    anySpeech: !!spoken,
    matches: count(expected),
    otherLanguageMatches:
      otherLanguage && otherLanguage !== expected ? count(otherLanguage) : 0,
  };
}
