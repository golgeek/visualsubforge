# Plugin localization tests

[Author and translator guide](../../docs/plugin-api.md#translate-plugin-text)

From the repository root with the pinned tools, run

```sh
npm ci
npm run plugin:locales:check -- examples/plugins/localized-general/locales fr
npm run build:desktop-test
node --test tests/plugin-localization/*.test.mjs
npm run test:browser -- plugin-localization
npm run test:desktop -- --plugin-language
```

The Node suite checks catalog diagnostics, fallback, helper detection and raw CLI
reports and edits. The browser test routes modeled IPC through the real client to check Automatic, focus, layout,
shortcuts and column preferences. The desktop test uses the real worker and
helper with separate English, French and Canadian French profiles. It verifies preview,
acceptance and Undo. The [Spanish advisory](../../docs/spanish-checker.md)
checks automatic opt-in and disable without edits. Screenshots go under
`test-results/desktop-*`.
The Plugin localization workflow runs on relevant changes or manual dispatch.

For the historical host, use the self-contained ES3 fixture in
`examples/plugins/localized-general/general_plugin.js` in an isolated copy of the `jsplugin` folder.
The separate unchanged VSF example uses newer JavaScript syntax.
[The historical wrapper](https://github.com/hiddenspirit/visualsubsync/blob/8a04347e42606c5e2c709308e22b1dceeda8f833/JavaScriptPluginUnit.pas#L1372-L1423)
asks for titles and custom text flags for all columns. Verify the built-in
columns remain unchanged, the extra column shows duration in milliseconds,
and a selection updates the count. Run the trim action on a disposable
subtitle copy. Check its original caption and compare the selected cue text
and timings with the VSF preview, including after Undo.
