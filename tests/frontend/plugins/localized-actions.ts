import { shortcutFromEvent } from '../../../src/lib/workspace/shortcut-settings';
import { LiveColumns } from '../../../src/lib/authoring/live-columns.svelte';
import { PluginList } from '../../../src/lib/authoring/plugin-batch.svelte';
import type { PluginReview } from '../../../src/lib/client';
import { localizePluginReview } from '../../../src/lib/authoring/plugin-messages';
import { pluginReview } from '../ipc-contract-samples';

// Model the result of a bounded package capture. Only test fixtures are
// bundled here. The desktop tests exercise actual package IO.
const files = import.meta.glob(
  '../../../examples/plugins/localized-general/locales/*.json',
  { eager: true, import: 'default' },
);
const catalogs = Object.fromEntries(
  Object.entries(files).map(([file, value]) => [
    file.split('/').at(-1)!.slice(0, -5),
    value,
  ]),
);

export function localizedActions(language: string, host: HTMLElement) {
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
  const view = localizePluginReview(
    {
      ...pluginReview,
      name: 'Selection tools',
      general,
      localization: {
        catalogs: catalogs as Record<string, Record<string, string>>,
        messages: {
          status: { key: 'selected', args: { count: 2 } },
          columns: ['duration'],
          findings: {},
        },
      },
    },
    language,
  );
  list.register(list.current, view);
  const columns = new LiveColumns(pluginReview.fingerprint!, view.general!);
  const duration = columns.items[0]!;
  host.dataset.status = view.general!.status;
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
  const key = shortcutFromEvent(
    new KeyboardEvent('keydown', { key: 'F8', code: 'F8' }),
  );
  host.dataset.shortcut =
    list.actions.find((item) => item.key === key)?.id ?? '';
  return list.actions;
}
