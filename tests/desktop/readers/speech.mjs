import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { nvda, voiceOver } from '@guidepup/guidepup';

const run = promisify(execFile);

// Use the same transaction and AppleEvent timeout as Guidepup. Give
// osascript time to return the numeric error before terminating the process.
// Only retry before typing, since a gap during input could hide a phrase.
async function lastPhrase(retry = false) {
  try {
    const { stdout } = await run(
      '/usr/bin/osascript',
      [
        '-e',
        `with timeout of 2 seconds
tell application "VoiceOver"
with transaction
return content of last phrase
end transaction
end tell
end timeout`,
      ],
      { timeout: 4000 },
    );
    return stdout.trim();
  } catch (error) {
    const code = error.stderr?.match(/\((-?\d+)\)/)?.[1];
    if (retry && (error.killed || code === '-1712')) {
      await delay(500);
      return lastPhrase();
    }
    const reason = error.killed ? 'process timeout' : (code ?? error.code);
    throw new Error(`VoiceOver last phrase unavailable (${reason})`, {
      cause: error,
    });
  }
}

async function caption() {
  const { stdout } = await run(
    join(process.env.RUNNER_TEMP, 'VoiceOverCaptions'),
    [],
    { timeout: 5000 },
  );
  return stdout.trim();
}

// Guidepup polls VoiceOver after its callback returns. Sample throughout the
// input and quiet period instead, excluding the previous field's last phrase.
// Consecutive identical phrases are indistinguishable with this API.
async function macPhrases(action, read, initial) {
  let previous = initial;
  const changes = [];
  let active = true;
  const sample = async () => {
    while (active) {
      await delay(80);
      const current = await read();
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
  let read = lastPhrase;
  return {
    stop: () => reader.stop(),
    async capture(action, expected, otherLanguage) {
      if (!mac) {
        const { spokenPhrase } = await reader.capture(action, {
          capture: true,
        });
        return summarize(name, spokenPhrase, expected, otherLanguage);
      }
      // Choose a source before the action. Never replay a keystroke or
      // switch sources in the middle of an observation.
      let initial;
      if (read === lastPhrase) {
        try {
          initial = await lastPhrase(true);
        } catch (error) {
          console.warn(error.message, 'Trying the VoiceOver caption panel.');
          read = caption;
        }
      }
      const phrase = await macPhrases(action, read, initial ?? (await read()));
      const source = read === caption ? 'VoiceOver captions (OCR)' : name;
      return summarize(source, phrase, expected, otherLanguage);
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
