import { shortcutFromEvent } from '../../../src/lib/workspace/shortcut-settings';
import { LiveColumns } from '../../../src/lib/authoring/live-columns.svelte';
import { PluginList } from '../../../src/lib/authoring/plugin-batch.svelte';
import type { PluginReview } from '../../../src/lib/client';
import { messages } from '../../plugin-localization/messages.ts';
import { pluginReview } from '../ipc-contract-samples';

// Model the result of a bounded package capture. Only test fixtures are
// bundled here. The production plugin loader does not read translations.
const files = import.meta.glob(
  '../../plugin-localization/general/locales/*.json',
  { eager: true, import: 'default' },
);
const catalogs = Object.fromEntries(
  Object.entries(files).map(([file, value]) => [
    file.split('/').at(-1)!.slice(0, -5),
    value,
  ]),
);

export function prototypeActions(language: string, host: HTMLElement) {
  const display = messages(catalogs, language);
  const list = new PluginList();
  list.choose('/fixtures/selection/manifest.json', false);
  list.current.shortcuts = { TrimLines: 'F8' };
  const general: NonNullable<PluginReview['general']> = {
    actions: { TrimLines: 'Trim selected lines' },
    suggestions: {},
    status: 'Selected cues: 2',
    columns: [['Duration (ms)', '1000']],
    grid: [],
    widths: [],
    cueIndex: 1,
  };
  list.register(list.current, {
    ...pluginReview,
    name: 'Selection tools',
    general,
  });
  const columns = new LiveColumns(pluginReview.fingerprint!, general);
  const duration = columns.items[0]!;
  // 'duration' is the example author's explicit ID. Never derive it from position.
  duration.label = display('column', 'duration', duration.title);
  columns.update(general, [], new Set());
  host.dataset.duration = JSON.stringify([
    duration.label,
    duration.visible,
    duration.width,
  ]);
  if (language === 'en') {
    columns.resize(0, 207);
    columns.toggle(0, true);
  }
  const localized = list.actions.map((action) => ({
    ...action,
    label: display('action', action.id, action.label),
  }));
  const key = shortcutFromEvent(
    new KeyboardEvent('keydown', { key: 'F8', code: 'F8' }),
  );
  host.dataset.shortcut = localized.find((item) => item.key === key)?.id ?? '';
  return localized;
}
