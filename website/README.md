# VisualSubForge website

The public site is a static Astro project with Starlight for the documentation.
It uses the repository's Node 24.21.0 and npm 11.19.0 pins and a separate lockfile.

## Run and check

From `website/`, with the pinned Node active:

```sh
npm ci
npm run dev
npm run build:fixture
npm test
npm run check:static
npx --no-install playwright install chromium webkit
npm run check:browser
```

Open the address printed by Astro, including the base path. Use
`npm run preview` to serve the last build. The output is `dist/`. The browser
check writes screenshot, image-load and accessibility evidence to
`validation/`. Python 3.11 or newer is required for the release assembly
contract test.

## Release data and preview builds

`npm run build` is the production entry point. Set `GITHUB_TOKEN` in CI.
The build reads all pages of GitHub releases. The highest published stable
version supplies the main downloads, metadata and guide samples. A newer
`vX.Y.Z-beta.N` marked as a prerelease appears separately under
`/download/#beta`. The final version supersedes it. Each channel verifies
its own asset names, sizes, URLs and SHA-256 manifest. An unavailable release list, missing stable release or invalid stable
manifest fails the build. If the newest beta fails verification, the build warns
and omits the beta section. Publication still verifies the requested beta on
the live site. A direct link to the section opens its downloads.

`npm run dev` and `npm run build:fixture` use `VSF_RELEASE_DATA=fixture`
internally. The displayed version, dates, sizes and digests are fake. Preview
downloads are disabled. A production build rejects fixture mode explicitly.

[Release entries](../CONTRIBUTING.md#release-notes) feed the GitHub changelog.
The release workflow supplies package results to `scripts/release-notes.mjs`.
The site reads the generated `Windows signing` and `Tested Linux` declarations
from the GitHub body. Missing declarations invalidate that release after v0.1.0.
If the Linux matrix changes, update the version lists in `src/i18n/en-download.ts`.
The release check verifies every advertised Linux version and architecture
against the matrix. Mac package names distinguish notarized and unsigned images.

## Add a page or guide

Use `src/pages/` and `src/layouts/SiteLayout.astro` for public pages.
Keep English UI text and page strings in `src/i18n/`. Docs pages use Starlight
Markdown or MDX under `src/content/docs/` with a title and description.
Use `sitePath()` for internal paths from Astro components. A whole-site
origin and base path change uses the single URL in `location.mjs`.

Use `Action.astro` for a menu path or shortcut, choosing the action ID from
`src/lib/workspace/action-descriptions.json` in the app. The site renders the
default keys during the build and adapts them to macOS in the browser without
another request. Use `cueText` on `Action` when a shortcut starts in the cue text field. This checks the Current VSF bindings for an editor-specific override.

## Add or refresh a guide

Put guides in `src/content/docs/guides/`, include the task and expected time
in the description, then add the guide to the Guides sidebar in
`astro.config.mjs`. Start with a What you'll need callout. Use
`SamplePack.astro` for the release download with its size and SHA-256.
After walking through the guide on the packaged app, record that version in
the guide's `checkedWith` front matter.

The optional `VisualSubForge-guide-samples.zip` contains the films and
subtitles used in these guides. The generated test media ZIP serves a
different testing workflow. If the newest release lacks the guide ZIP, the
site links to the most recent published copy with its own GitHub SHA-256,
size and versioned download URL. If no copy exists, the guides say so.
After attaching the ZIP to a published release, rerun the website workflow.

## Regenerate the CLI reference

From the repository root:

```sh
cargo build --locked -p vsf-cli
npm --prefix website run cli:generate
npm --prefix website run cli:check
```

The generator walks the commands announced by `vsf --help` and records each
command's synopsis, options, notes and any exit codes advertised by its help.
Commit `src/data/cli-help.json` with changes to the CLI. The website workflow
builds the checkout's locked CLI and fails if regenerating its help would
change the data. The command pages explain behavior around the generated
reference. When help omits exit codes, the reference identifies the omission.

Before publishing a release, check the same data against the candidate's
packaged executable with
`VSF_CLI_BIN=/absolute/path/to/vsf npm --prefix website run cli:check`.
When checking new features, update their examples with captured output and
keep any private paths out of the data.

## Refresh screenshots

The guide version covers the packaged walkthrough. Before a release, you can
add a development preview alongside it to explain a changed control. Follow
the [preview recipes](media/scenes.md#development-previews) with the current
app and fictional inputs. Capture both themes at 1× and 2×, record the
revision and data source and use the `preview` helper in `src/lib/media.ts`.
Include a caption so the development label appears. Leave `checkedWith`
unchanged until you verify the guide on the packaged app.

### Packaged screenshots

Use [the scene list](media/scenes.md) and record the source in
[media provenance](media/PROVENANCE.md). Start with a release build and a
fresh temporary app profile. Capture the app window at 2×, with the theme,
layout and sample from the scene recipe. Check the title, dialogs and workspace
for private paths and names.

Export WebP from the original window capture at quality 82 or from the
original crop at quality 84, using WebP method 6. Use 800, 1200, 1600 and
2400 px for window shots, capped at the capture width. Crop widths follow
the scene and its display column. Put the exported variants in
`public/media/` with their metadata in `src/lib/media.ts` and alt text in
`src/i18n/en-media.ts`. Astro copies the WebP files without re-encoding.

## GitHub Pages

The website workflow uploads the static preview and validation artifacts.
Deployment is off by default. At launch, the repository owner can select
GitHub Actions as the Pages source and set `VSF_WEBSITE_DEPLOY` to
`enabled`. The deployment job then accepts successful production builds
from a published release, a default-branch push or a manual run on the default
branch. Run `gh workflow run website.yml --ref main` to rebuild from published
release data. To retry deployment of the same build, use
`gh run rerun RUN_ID --job DEPLOY_JOB_ID`. Each attempt uploads its own Pages
artifact. The `github-pages`
environment must also allow `v*` tags, because a release build runs from its
tag.

The site is served at `https://visualsubforge.app/`, set in `location.mjs`.
The domain is configured in the repository's Pages settings rather than with a
`CNAME` file, which Actions deployments ignore. Its DNS points the apex `A` and
`AAAA` records at GitHub Pages and `www` at `golgeek.github.io`. Enable
Enforce HTTPS once GitHub issues the certificate. Browsers require HTTPS for
every `.app` domain. The [tester guide](../docs/testing-v0.1.md) uses the separate test media that ships with each release. The review guide offers two small SRT files in `public/examples/` so readers can compare versions without the guide ZIP.
