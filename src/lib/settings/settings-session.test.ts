import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer } from 'vite';
import type { Preferences } from '../client';
import type { SettingsSession as Session } from './settings-session.svelte';

test('attached Settings loads defaults and reconciles and undoes an appearance-only save', async () => {
  // Load the rune-based owner with the same Svelte compiler as the app.
  const server = await createServer({
    server: { middlewareMode: true, hmr: false, watch: null },
    logLevel: 'error',
  });
  try {
    const { SettingsSession } = (await server.ssrLoadModule(
      '/src/lib/settings/settings-session.svelte.ts',
    )) as { SettingsSession: typeof Session };
    const { defaultPreferences } = (await server.ssrLoadModule(
      '/src/lib/client.ts',
    )) as { defaultPreferences: Preferences };
    const original = structuredClone(defaultPreferences);
    let saved = structuredClone(original);
    let epoch = 1;
    const project = structuredClone(original);
    project.quality.rules.lines.maximumCharacters += 11;
    project.timing.cueGapMs += 30;
    project.quality.timing.cueGapMs = project.timing.cueGapMs;
    const writes: Preferences[] = [];
    const accepted: Preferences[] = [];
    const session = new SettingsSession(
      project,
      (value, projectOwned) => {
        assert.equal(projectOwned, true);
        accepted.push(value);
      },
      () => null,
      {
        getPreferences: async () => structuredClone(saved),
        getQualitySettings: async () => ({
          current: { epoch, profile: project.quality, timing: project.timing },
          defaults: { profile: original.quality, timing: original.timing },
          projectOwned: true,
          builtins: [],
        }),
        getLanguageWords: async () => ({
          epoch,
          personal: saved.personalWords,
          ignored: { englishUs: [], french: [] },
        }),
        savePreferences: async (value, expected) => {
          assert.equal(expected, epoch);
          writes.push(structuredClone(value));
          saved = structuredClone(value);
          ++epoch;
          if (writes.length === 1)
            throw new Error('Reply lost after persistence');
          return epoch;
        },
      },
    );
    try {
      await session.load();
      assert.deepEqual(session.draft, original);
      session.draft.appearance.theme = 'light';
      assert.equal(await session.flush(), false);
      await session.reconcile();
      assert.equal(session.dirty, false);
      assert.equal(session.canUndo, true);
      assert.deepEqual(accepted, [
        { ...original, appearance: { ...original.appearance, theme: 'light' } },
      ]);
      await session.undo();
      assert.deepEqual(writes, [accepted[0], original]);
      assert.deepEqual(saved, original);
    } finally {
      session.dispose();
    }
  } finally {
    await server.close();
  }
});
