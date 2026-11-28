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
    let receipt:
      | { epoch: number; preferences: Preferences; previous: Preferences }
      | undefined;
    let savedId: string | undefined;
    const session = new SettingsSession(
      project,
      (value, projectOwned) => {
        assert.equal(projectOwned, true);
        accepted.push(value);
      },
      () => null,
      {
        getPreferences: async () => structuredClone(saved),
        getQualitySettings: async (id) => ({
          recoveredSave: id && savedId === id ? (receipt ?? null) : null,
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
        savePreferences: async (baseline, value, expected, id) => {
          assert.equal(expected, epoch);
          writes.push(structuredClone(value));
          saved = structuredClone(value);
          ++epoch;
          receipt = {
            epoch,
            preferences: structuredClone(saved),
            previous: structuredClone(baseline),
          };
          savedId = id;
          if (writes.length === 1)
            throw new Error('Reply lost after persistence');
          return receipt;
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

test('merged acknowledgements preserve later input, scoped Undo and explicit conflict retry', async () => {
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
    const base = structuredClone(defaultPreferences);
    let disk = structuredClone(base);
    let epoch = 1;
    const writes: { baseline: Preferences; draft: Preferences }[] = [];
    let reject = false;
    let started!: () => void;
    let release!: () => void;
    const dispatched = new Promise<void>((r) => (started = r));
    const gate = new Promise<void>((r) => (release = r));
    const session = new SettingsSession(
      base,
      () => {},
      () => null,
      {
        getPreferences: async () => structuredClone(disk),
        getQualitySettings: async () => ({
          current: { epoch, profile: disk.quality, timing: disk.timing },
          defaults: { profile: disk.quality, timing: disk.timing },
          projectOwned: false,
          builtins: [],
        }),
        getLanguageWords: async () => ({
          epoch,
          personal: disk.personalWords,
          ignored: { englishUs: [], french: [] },
        }),
        savePreferences: async (baseline, draft) => {
          writes.push({ baseline, draft });
          if (writes.length === 1) {
            started();
            await gate;
          }
          if (reject) throw new Error('Settings conflict in appearance');
          const previous = structuredClone(disk);
          disk = {
            ...disk,
            appearance: draft.appearance,
            showQualityMetrics: draft.showQualityMetrics,
          };
          return {
            epoch: ++epoch,
            preferences: structuredClone(disk),
            previous,
          };
        },
      },
    );
    try {
      await session.load();
      session.draft.appearance.theme = 'light';
      const first = session.flush();
      await dispatched;
      disk.reviewName = 'External';
      disk.personalWords.englishUs.push('Externalword');
      session.draft.showQualityMetrics = false;
      release();
      assert.equal(await first, true);
      assert.equal(session.draft.reviewName, 'External');
      assert.deepEqual(session.draft.personalWords.englishUs, ['Externalword']);
      assert.equal(session.draft.showQualityMetrics, false);
      await session.flush();
      await session.undo();
      assert.equal(
        writes[2]!.draft.showQualityMetrics,
        base.showQualityMetrics,
      );
      assert.equal(writes[2]!.draft.appearance.theme, 'light');
      assert.equal(writes[2]!.draft.reviewName, 'External');
      assert.deepEqual(writes[2]!.draft.personalWords.englishUs, [
        'Externalword',
      ]);
      disk.appearance.theme = 'system';
      disk.reviewName = 'New external name';
      session.draft.appearance.theme = 'dark';
      reject = true;
      assert.equal(await session.flush(), false);
      assert.equal(session.uncertain, true);
      await session.reconcile();
      assert.equal(session.draft.appearance.theme, 'dark');
      assert.equal(session.draft.reviewName, 'New external name');
      assert.equal(session.needsRetry, true);
      await session.changed();
      assert.equal(await session.flush(), false); // Close cannot replay a conflict
      assert.equal(writes.length, 4);
      reject = false;
      assert.equal(await session.flush(true), true);
      assert.equal(writes[4]!.baseline.appearance.theme, 'system');
      assert.equal(writes[4]!.draft.reviewName, 'New external name');
    } finally {
      session.dispose();
    }
  } finally {
    await server.close();
  }
});
