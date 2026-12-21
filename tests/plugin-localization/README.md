# Plugin localization experiment

This fixture explores how a package could supply offline UI labels in VSF.
The production plugin API still receives finished strings. The browser test
models the catalog after package review. Only the test host exposes the
optional message callbacks.

## Try it

From the repository root with the pinned tools, run

```sh
npm ci
cargo build --locked -p vsf-cli
node --test tests/plugin-localization/*.test.mjs
npm run test:browser -- plugin-localization-prototype
```

The Node examples execute only the committed sample scripts. The CLI test
uses the real helper and compares raw previews and accepted SRT bytes.
The browser test uses the real action palette and live column preferences
with modeled plugin results. Neither test runs the historical VisualSubSync
application. Use both hosts before claiming compatibility.

For the historical host, use the self-contained ES3 fixture in
`general/general_plugin.js` in an isolated copy of the `jsplugin` folder.
The separate unchanged VSF example uses newer JavaScript syntax.
[The historical wrapper](https://github.com/hiddenspirit/visualsubsync/blob/8a04347e42606c5e2c709308e22b1dceeda8f833/JavaScriptPluginUnit.pas#L1372-L1423)
asks for titles and custom text flags for all columns. Verify the built-in
columns remain unchanged, the extra column shows duration in milliseconds,
and a selection updates the count. Run the trim action on a disposable
subtitle copy. Check its original caption and compare the selected cue text
and timings with the VSF preview, including after Undo.

## Translate a sample

Copy [general/locales/fr.json](general/locales/fr.json) to a file named
for the target UI locale, such as `it.json`. Translate the values and keep
the keys and `{{count}}` unchanged. The examples discover the JSON files
automatically. Use the plural categories for the target language and include
`.other`. [The Canadian French example](general/locales/fr-CA.json) overrides
just the column title. Missing entries try the script and language parents
and then the script's original text. The CLI always uses the original text.
Plugin entries stay outside the desktop translation counts.

## Write a sample

- Use `action.TrimLines` for the registered action in the unchanged
  [VSS example](../../examples/plugins/vss-general/action_trim.js).
  Each package gets a separate lookup. Never share a global map by manifest
  ID, since imports with identical relative entry paths can share an ID.
- [The general script](general/general_plugin.js) still sends its original
  status. It checks for a VSF helper before adding a key and named count.
  Its column ID identifies a label. The raw title stays in storage and live
  validation. Leave unkeyed values alone. Never infer a key from text or order.
- [The modern checker](checker/main.js) attaches a key only to a nonempty
  finding. The raw return value still controls the fix. Arguments are inserted
  once as plain text. Keep cue text, changes, manifest identity, shortcuts and
  the four reserved VSF hook captions outside the translation lookup.

## Before product integration

Prefer rendering after the callback. Giving scripts the selected locale
would allow it to influence checks and edits. Bind display data to the
selected root, entry and reviewed package snapshot. Validate separate
catalog bytes and their digest on capture and refresh. Keep the approved
executable fingerprint, original manifest name, CLI file list and review
ID unchanged. Reject untrusted paths, duplicate keys and oversized input
before decoding. The 64 KiB example budget covers retained keys and values
only. Production needs bounded Rust capture, validated message metadata,
and tests for stale packages and duplicate column IDs. Preserve the raw
caption for search. Test real reader output and both VSS hosts separately.
