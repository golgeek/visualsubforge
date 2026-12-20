import { localeFiles } from '#locale-files';
import fileDialogs from './locales/en/fileDialogs.json' with { type: 'json' };
import profiles from './locales/en/profiles.json' with { type: 'json' };
import snapping from './locales/en/snapping.json' with { type: 'json' };
import settings from './locales/en/settings.json' with { type: 'json' };
import styles from './locales/en/styles.json' with { type: 'json' };
import fonts from './locales/en/fonts.json' with { type: 'json' };
import changes from './locales/en/changes.json' with { type: 'json' };
import comments from './locales/en/comments.json' with { type: 'json' };
import exchange from './locales/en/exchange.json' with { type: 'json' };
import conversion from './locales/en/conversion.json' with { type: 'json' };
import resync from './locales/en/resync.json' with { type: 'json' };
import legacyImport from './locales/en/legacyImport.json' with { type: 'json' };
import project from './locales/en/project.json' with { type: 'json' };
import translation from './locales/en/translation.json' with { type: 'json' };
import textTools from './locales/en/textTools.json' with { type: 'json' };
import find from './locales/en/find.json' with { type: 'json' };
import layout from './locales/en/layout.json' with { type: 'json' };
import plugins from './locales/en/plugins.json' with { type: 'json' };
import editor from './locales/en/editor.json' with { type: 'json' };
import issues from './locales/en/issues.json' with { type: 'json' };
import table from './locales/en/table.json' with { type: 'json' };
import cueMenu from './locales/en/cueMenu.json' with { type: 'json' };
import timing from './locales/en/timing.json' with { type: 'json' };
import repair from './locales/en/repair.json' with { type: 'json' };
import findings from './locales/en/findings.json' with { type: 'json' };
import statistics from './locales/en/statistics.json' with { type: 'json' };
import measurements from './locales/en/measurements.json' with { type: 'json' };
import waveform from './locales/en/waveform.json' with { type: 'json' };
import operations from './locales/en/operations.json' with { type: 'json' };
import playback from './locales/en/playback.json' with { type: 'json' };
import extraction from './locales/en/extraction.json' with { type: 'json' };
import updates from './locales/en/updates.json' with { type: 'json' };
import workspace from './locales/en/workspace.json' with { type: 'json' };
import shortcuts from './locales/en/shortcuts.json' with { type: 'json' };
import availability from './locales/en/availability.json' with { type: 'json' };
import menus from './locales/en/menus.json' with { type: 'json' };
import descriptions from '../workspace/action-descriptions.json' with { type: 'json' };
import appearance from './locales/en/appearance.json' with { type: 'json' };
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

const reference = {
  fileDialogs,
  profiles,
  snapping,
  settings,
  styles,
  fonts,
  changes,
  comments,
  exchange,
  conversion,
  resync,
  legacyImport,
  project,
  translation,
  textTools,
  find,
  layout,
  plugins,
  statistics,
  findings,
  repair,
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
};

type Catalog = Record<string, Record<string, string>>;
export const catalogs: { en: typeof reference } & Record<string, Catalog> = {
  en: reference,
};

function canonicalTag(code: string) {
  if (code === 'pseudo' || code.length > 64) return false;
  try {
    return new Intl.Locale(code).baseName === code;
  } catch {
    return false;
  }
}

for (const [path, messages] of Object.entries(localeFiles)) {
  const [, , code, file] = path.split('/');
  if (!code || !file || code === 'en') continue;
  const feature = file.slice(0, -'.json'.length);
  if (!canonicalTag(code)) {
    throw new Error(
      `${path} needs a canonical language folder name such as it or pt-BR`,
    );
  }
  if (
    !Object.hasOwn(reference, feature) ||
    !messages ||
    typeof messages !== 'object' ||
    Array.isArray(messages)
  ) {
    throw new Error(
      'Expected an object matching an English feature in ' + path,
    );
  }
  (catalogs[code] ??= {})[feature] = messages;
}

function nativeName(code: string) {
  if (!Intl.DisplayNames.supportedLocalesOf(code).length) return code;
  const name =
    new Intl.DisplayNames([code], { type: 'language' }).of(code) ?? code;
  return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
}

export const languageNames: Record<string, string> = Object.fromEntries(
  Object.keys(catalogs).map((code) => [code, nativeName(code)]),
);
