import { createInterface } from 'node:readline';
import { execFile, spawn } from 'node:child_process';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { setTimeout as delay } from 'node:timers/promises';
import { nvda, voiceOver } from '@guidepup/guidepup';

const run = promisify(execFile);

// Keep the recognizer warm across samples. Polling the reader through
// AppleEvents on hosted Macs can time out and take focus from the app.
function captions() {
  const panel = spawn(join(process.env.RUNNER_TEMP, 'VoiceOverCaptions'), [], {
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const lines = createInterface({ input: panel.stdout })[
    Symbol.asyncIterator
  ]();
  return {
    stop: () => panel.stdin.end(),
    async read() {
      panel.stdin.write('sample\n');
      const line = await lines.next();
      if (line.done) throw new Error('VoiceOver caption panel unavailable');
      return line.value;
    },
  };
}

export async function macPhrases(action, read) {
  let previous = await read();
  const changes = [];
  let active = true;
  let samples = 0;
  async function sample() {
    while (active) {
      await delay(80);
      const current = await read();
      samples++;
      if (current && current !== previous) changes.push(current);
      previous = current;
    }
  }
  await Promise.all([
    sample(),
    action().finally(() => {
      active = false;
    }),
  ]);
  return { phrase: changes.join(' '), samples };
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
  const panel = mac ? captions() : null;
  return {
    async activate(pid) {
      if (mac)
        await run(
          join(process.env.RUNNER_TEMP, 'VoiceOverCaptions'),
          [String(pid)],
          { timeout: 5000 },
        );
    },
    stop() {
      panel?.stop();
      return reader.stop();
    },
    async capture(action, expected, otherLanguage) {
      if (!mac) {
        const { spokenPhrase } = await reader.capture(action, {
          capture: true,
        });
        return summarize(name, spokenPhrase, expected, otherLanguage);
      }
      const { phrase, samples } = await macPhrases(action, panel.read);
      return {
        ...summarize(
          'VoiceOver captions (OCR)',
          phrase,
          expected,
          otherLanguage,
        ),
        samples,
      };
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
