# Write a local Spanish checker

Use [Spanish opening question mark](../examples/plugins/spanish-question/manifest.json)
to flag a possible missing **¿**. Copy the package directory to try your own
rule. With a working VSF installation, editing this JavaScript package needs
no Rust or Svelte build.

## Choose the language yourself

Run the example on Spanish dialogue, including regional varieties such as
es-MX and es-ES. It applies the same convention to both. The current checker
API supplies neither a subtitle language nor a reference. A manual run on
untagged text applies the rule to every cue in scope, even English questions.
Leave automatic checks off for mixed-language work. An English or French
interface only changes how the finding appears.

In **Subtitle Plugins**, choose the example manifest and select **Inspect package**.
The declared editorial language is `es`. Expand **Manifest settings** to see
`skipContinuations` set to `true`. If you used the earlier example without
language metadata, review the changed package before enabling automatic
checks again.

[main.js](../examples/plugins/spanish-question/main.js) returns one hint for
a cue containing a letter, ending in `?` after trimming, with no `¿` anywhere.
For ASS and SSA only, it treats `\N`, `\n` and `\h` as spaces while checking.
It skips angle brackets, braces, remaining backslashes and `://`. A leading `…` or
`...` suggests a continuation, so the default setting skips those too.
Check the previous cue yourself. An opening mark may already be there,
a closing quote can hide the final question mark and one correct question
can hide another. The checker offers no edits.

## Try the package from the repository root

Use the [pinned tools](../CONTRIBUTING.md) and a UTF-8 terminal.
Build the CLI and install the catalog validator’s dependencies once.
The checker itself runs offline without Node.

```sh
cargo build --locked -p vsf-cli
npm ci
rule=examples/plugins/spanish-question/manifest.json
sample=tests/fixtures/plugins/spanish-question.srt
target/debug/vsf plugin check --package "$rule" --subtitles "$sample" --json
```

Expect exit **1** for findings. The [sample](../tests/fixtures/plugins/spanish-question.srt)
gives `Check for a missing ¿ in cue 1`, `canFix: false` and an empty
`changes` list. Run these commands individually.

```sh
target/debug/vsf plugin check --package "$rule" --subtitles "$sample" --setting skipContinuations=false
target/debug/vsf plugin check --package "$rule" --subtitles "$sample" --cue 2,3,4,5,6,7,8
npm run plugin:locales:check -- examples/plugins/spanish-question/locales fr
```

The override adds cues 3 and 4 (exit 1). The restricted run keeps the default
and finds nothing (exit 0). The last command validates the French catalog
without executing the script. Invalid UTF-8 input fails with exit 2.
See [CLI settings, limits and exit codes](plugin-cli.md).

## Adapt the rule

- Keep the manifest, entry script and `locales/` together. Give your copy a
  unique ID and a clear name. Declare scalar defaults under `settings`.
  This example requires only `rules` and has no dependencies.
- Register `VSFPlugin.check(cue, host)`. Return an empty string for no finding,
  or one message per cue of at most 1,024 UTF-16 code units. Use `cue.index` for the
  one-based file position. Raw `cue.text` keeps markup. SRT and WebVTT line
  breaks use LF. ASS and SSA keep literal escapes such as `\N`. For
  example, the viewer reads “De verdad?” where the script sees `<i>De verdad</i>?`.
  The [VSS adapter](plugin-api.md) uses CRLF and has a legacy `StrippedText`
  getter. Writing to that property replaces raw text and can lose formatting.
- Keep a readable fallback in the return value. The optional
  `host.findingMessage` call connects `opening` and the cue number to
  [finding.opening](../examples/plugins/spanish-question/locales/fr.json).
  The desktop tries a regional catalog, then its base language, then the
  original message. For example, fr-CA uses French here. Keep the same
  `{{number}}` placeholder. The CLI keeps the original wording. Package names
  stay as written in the manifest. Describe your rule and exemptions in
  your guide. See [translation keys](plugin-api.md#translate-plugin-text).

## Review trust and run offline

Read every script in the directory, including files loaded by other scripts.
The helper exposes no filesystem or network APIs, but a checker can read the
whole target document even for a selection. Keep dialogue out of logs.
It receives no memory entries, glossary, project paths or reference text.
Review reports can include local paths and subtitle text. Treat them as private.

Open the sample in VSF. In **Tools → Subtitle Plugins…**, choose the manifest
and **Run checker**. Check the message and effective settings. Use **Add checker…**
and **Run enabled** to combine it with another trusted package. Filter by
checker to see which rule raised a finding.

For a Spanish-only profile you can opt into **Check automatically in Issues
& Fixes** under **Run options**. That grants access to future documents.
Clear the checkbox to stop automatic checks. Before an update, compare all
scripts and settings, repeat the sample checks and review the changed package
manually before granting access again. See [desktop controls](plugin-desktop.md).

## Practice review with a deterministic fix

Use the separate [trailing whitespace rule](../examples/plugins/trim-trailing/main.js)
on a disposable copy. In a shell with Node, create a new file with two final
spaces. If the name exists, choose a fresh name before continuing.

```sh
node -e 'require("node:fs").writeFileSync("spaces.srt", "1\n00:00:01,000 --> 00:00:02,000\nHola  \n\n", {flag:"wx"})'
target/debug/vsf plugin preview --subtitles spaces.srt --package examples/plugins/trim-trailing/manifest.json --json
```

Expect exit 0 and one proposed change from `Hola  ` to `Hola`, with unchanged
times. Preview writes nothing. [CLI apply](plugin-cli.md) requires the reviewed
ID and a new output path. In the desktop app, open the file, choose the trim
manifest and **Preview plugin fixes**. Review every affected cue, including
markup warnings. Rust rejects invalid times, precision loss and unsafe changes
to timed markup. Close to discard, or **Accept plugin changes** and **Undo**
to restore both spaces. Save separately if you want to keep an edit.
