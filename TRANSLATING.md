# Translate the VisualSubForge desktop interface

You can correct an existing translation with just one JSON file on GitHub. To start a new language, include a release note in the same pull request. The app discovers translations during the build and bundles them for offline use. You do not need to register a language, write tests or install the desktop app.

Plugin authors can ship [their own translation files](docs/plugin-api.md#translate-plugin-text).
Contribute those JSON files to the plugin package. They are separate from
the desktop language totals.

## Correct a phrase

1. Find the text in the [English reference](src/lib/i18n/locales/en). Each JSON file covers a feature, such as `start.json` for the Start screen.
2. Open the same file in [your language folder](src/lib/i18n/locales). Click the pencil to edit. Keep the key on the left and change the wording on the right. For example, a French correction could change `"open": "Ouvrir..."` to `"open": "Ouvrir…"` in [fr/start.json](src/lib/i18n/locales/fr/start.json).
3. Choose **Commit changes** and propose the change on a branch or fork. Open a pull request. Mention the language, where the text appears and why the wording fits. If a label is ambiguous, ask for context in the PR.

For command labels and search terms, look up the command ID in the [English command registry](src/lib/workspace/action-descriptions.json). Use that ID in your language’s `actions.json` for the label or `aliases.json` for space-separated search terms. See the French [labels](src/lib/i18n/locales/fr/actions.json) and [aliases](src/lib/i18n/locales/fr/aliases.json) for examples. Leave the registry unchanged.

## Start a language

In the [locales directory](src/lib/i18n/locales), choose **Add file → Create new file**. Use a canonical language tag such as `it`, `pt-BR` or `zh-Hant` for the folder. For example, enter `it/start.json` and paste these two entries.

```json
{
  "title": "Inizia a sottotitolare",
  "new": "Nuovi sottotitoli"
}
```

A partial translation is welcome. Omit unfinished entries and files. A regional translation can inherit text from its parent language. English is the final fallback. The language picker uses the language’s own name when available.

Commit the file on a branch or fork. On **the same branch**, open the [changes directory](changes) and create a uniquely named file such as `language-it.md`. Write one line in English starting with `Languages:` and describe what is available. For the example above, use

```text
Languages: Choose Italian for the Start screen. Untranslated text appears in English.
```

Open one pull request with both files. If you already opened it, commit the note to its branch. The **Release notes** check looks for the note when a language folder first gains a translation, including a regional or script variant. You can later add more JSON files or correct that translation without another note. For changes to the English reference, file removals or other work, follow the [general release-note rules](CONTRIBUTING.md#release-notes).

## Keep the meaning and the controls

- Use plain text in double quotes. Escape a quote as `\"` and a backslash as `\\`. Use a comma between entries. Keep keys unique.
- Keep every placeholder exactly as written. You can move it. For example, `"commands": "{{shortcut}} finds any command"` can become `"commands": "Appuyez sur {{shortcut}} pour rechercher une commande"`. The app supplies the current shortcut.
- For counts, translate the plural forms your language uses. French uses `cues_one`, `cues_many` and `cues_other`. Each retains `{{count}}`. Run `npm run locales:check -- --missing` to list all missing forms for your language.
- Preserve shortcuts, filenames, format names, timecode examples and technical identifiers. Do not add HTML or translation calls. Keep keyboard and screen reader instructions meaningful even when a button has only an icon.
- Allow for changing numbers and filenames. If a clear translation needs more space, flag it for UI review. Avoid shortening the wording until it loses meaning.

| English | Meaning in the editor | French |
| --- | --- | --- |
| Cue | One timed subtitle | Sous-titre |
| Waveform | A graph of the audio signal | Forme d’onde |
| Playhead | The current playback position | Tête de lecture |
| Snapping | Aligning a timing boundary with a nearby target | Aimantation |

## Checks and optional preview

The pull request checks show coverage by feature and list up to ten missing entries for a file. Missing translations are allowed. For a failed check, open **Details** and look for errors at the end of the log. If a key appears twice, keep just one translation. Use hyphens in language folders (`pt-BR`). Invalid JSON, unknown keys, empty values and changed placeholders also need a correction. The [coverage tracker](https://github.com/golgeek/visualsubforge/issues/413) lists which parts of the UI have been migrated.

Compare languages using the **messages** count. A count label such as `cues` counts as one complete message when all the forms your language needs are present and valid. The **entries** count includes each form separately, so the same label takes two entries in English and three in French. English fallback never fills gaps in the report.

Shared browser tests exercise the Start screen, recovery and language picker for every language. Longer interaction tests use English, French and expanded English. Reviewers should check wording and inspect the affected view at normal and small sizes, including with enlarged text. Watch for clipped labels, lost focus and controls that move as values change.

For a local check, follow [the development setup](CONTRIBUTING.md#install-and-launch), run `npm ci` and `npm run locales:check`. To preview, launch the development app, choose **Settings → Appearance → Interface language** and restart the app. This setting changes the interface independently of the subtitles and spelling dictionaries.
