import editor from './locales/en/editor.json' with { type: 'json' };
import frEditor from './locales/fr/editor.json' with { type: 'json' };
import issues from './locales/en/issues.json' with { type: 'json' };
import frIssues from './locales/fr/issues.json' with { type: 'json' };
import table from './locales/en/table.json' with { type: 'json' };
import frTable from './locales/fr/table.json' with { type: 'json' };
import cueMenu from './locales/en/cueMenu.json' with { type: 'json' };
import frCueMenu from './locales/fr/cueMenu.json' with { type: 'json' };
import timing from './locales/en/timing.json' with { type: 'json' };
import frTiming from './locales/fr/timing.json' with { type: 'json' };
import measurements from './locales/en/measurements.json' with { type: 'json' };
import frMeasurements from './locales/fr/measurements.json' with { type: 'json' };
import waveform from './locales/en/waveform.json' with { type: 'json' };
import frWaveform from './locales/fr/waveform.json' with { type: 'json' };
import operations from './locales/en/operations.json' with { type: 'json' };
import frOperations from './locales/fr/operations.json' with { type: 'json' };
import playback from './locales/en/playback.json' with { type: 'json' };
import frPlayback from './locales/fr/playback.json' with { type: 'json' };
import frExtraction from './locales/fr/extraction.json' with { type: 'json' };
import extraction from './locales/en/extraction.json' with { type: 'json' };
import frUpdates from './locales/fr/updates.json' with { type: 'json' };
import updates from './locales/en/updates.json' with { type: 'json' };
import frWorkspace from './locales/fr/workspace.json' with { type: 'json' };
import workspace from './locales/en/workspace.json' with { type: 'json' };
import shortcuts from './locales/en/shortcuts.json' with { type: 'json' };
import frShortcuts from './locales/fr/shortcuts.json' with { type: 'json' };
import availability from './locales/en/availability.json' with { type: 'json' };
import frAvailability from './locales/fr/availability.json' with { type: 'json' };
import menus from './locales/en/menus.json' with { type: 'json' };
import frMenus from './locales/fr/menus.json' with { type: 'json' };
import descriptions from '../workspace/action-descriptions.json' with { type: 'json' };
import frActions from './locales/fr/actions.json' with { type: 'json' };
import frAliases from './locales/fr/aliases.json' with { type: 'json' };
import appearance from './locales/en/appearance.json' with { type: 'json' };
import frAppearance from './locales/fr/appearance.json' with { type: 'json' };
import frRecovery from './locales/fr/recovery.json' with { type: 'json' };
import frScenes from './locales/fr/scenes.json' with { type: 'json' };
import frStart from './locales/fr/start.json' with { type: 'json' };
import recovery from './locales/en/recovery.json' with { type: 'json' };
import scenes from './locales/en/scenes.json' with { type: 'json' };
import start from './locales/en/start.json' with { type: 'json' };

// The website and native menu builder also read the canonical English registry.
type Command = keyof typeof descriptions;
const actions = Object.fromEntries(
  Object.entries(descriptions).map(([id, action]) => [id, action.label]),
) as Record<Command, string>;
const aliases = Object.fromEntries(
  Object.entries(descriptions)
    .filter(([, action]) => action.aliases.length)
    .map(([id, action]) => [id, action.aliases.join(' ')]),
) as Partial<Record<Command, string>>;

export const catalogs = {
  en: {
    timing,
    cueMenu,
    table,
    issues,
    editor,
    measurements,
    waveform,
    operations,
    playback,
    extraction,
    updates,
    workspace,
    shortcuts,
    availability,
    menus,
    actions,
    aliases,
    scenes,
    recovery,
    appearance,
    start,
  },
  fr: {
    timing: frTiming,
    cueMenu: frCueMenu,
    table: frTable,
    issues: frIssues,
    editor: frEditor,
    measurements: frMeasurements,
    waveform: frWaveform,
    operations: frOperations,
    playback: frPlayback,
    extraction: frExtraction,
    updates: frUpdates,
    workspace: frWorkspace,
    shortcuts: frShortcuts,
    availability: frAvailability,
    menus: frMenus,
    actions: frActions,
    aliases: frAliases,
    scenes: frScenes,
    recovery: frRecovery,
    appearance: frAppearance,
    start: frStart,
  },
};

export type Language = keyof typeof catalogs;
export const languageNames: Record<Language, string> = {
  en: 'English',
  fr: 'Français',
};
