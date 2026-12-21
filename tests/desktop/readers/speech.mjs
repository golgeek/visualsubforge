import { execFile } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { nvda, voiceOver } from '@guidepup/guidepup';

const run = promisify(execFile);

// Use the same transaction and AppleEvent timeout as Guidepup. Give
// osascript time to return the numeric error before terminating the process.
async function lastPhrase() {
  try {
    const { stdout } = await run(
      '/usr/bin/osascript',
      [
        '-e',
        `with timeout of 5 seconds
tell application "VoiceOver"
with transaction
return content of last phrase
end transaction
end tell
end timeout`,
      ],
      { timeout: 6500 },
    );
    return stdout.trim();
  } catch (error) {
    const code = error.stderr?.match(/\((-?\d+)\)/)?.[1];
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

// Take both baselines before typing. A timeout can occur midway through
// an action. Keep the two streams separate and never replay the input.
export async function macPhrases(action, sources = [lastPhrase, caption]) {
  const baselines = await Promise.allSettled(sources.map((read) => read()));
  let active = true;
  async function sample(read, index) {
    const baseline = baselines[index];
    if (baseline.status === 'rejected') throw baseline.reason;
    let previous = baseline.value;
    const changes = [];
    let samples = 0;
    while (active) {
      await delay(80);
      const current = await read();
      samples++;
      if (current && current !== previous) changes.push(current);
      previous = current;
    }
    return { phrase: changes.join(' '), samples };
  }
  const [results] = await Promise.all([
    Promise.allSettled(sources.map(sample)),
    action().finally(() => {
      active = false;
    }),
  ]);
  // Prefer a complete AppleEvent measurement, regardless of its count.
  // Never pick a source based on whether its text matches the expectation.
  const index = results.findIndex((r) => r.status === 'fulfilled');
  if (index < 0) {
    const errors = results.map((r) => r.reason.message);
    return { source: 'VoiceOver unavailable', samples: 0, errors };
  }
  const source = index === 0 ? 'VoiceOver' : 'VoiceOver captions (OCR)';
  return { source, ...results[index].value };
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
    async activate(pid) {
      if (mac)
        await run(
          join(process.env.RUNNER_TEMP, 'VoiceOverCaptions'),
          [String(pid)],
          { timeout: 5000 },
        );
    },
    stop: () => reader.stop(),
    async capture(action, expected, otherLanguage) {
      if (!mac) {
        const { spokenPhrase } = await reader.capture(action, {
          capture: true,
        });
        return summarize(name, spokenPhrase, expected, otherLanguage);
      }
      const { source, phrase, samples, errors } = await macPhrases(action);
      if (errors) return { reader: source, samples, errors };
      return { ...summarize(source, phrase, expected, otherLanguage), samples };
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
