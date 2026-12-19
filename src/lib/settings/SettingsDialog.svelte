<script lang="ts">
  import { languageNames } from '../i18n/catalogs';
  import { interfaceText } from '../i18n/interface.svelte';
  import { resolveLanguage } from '../i18n/language';
  import { windowPlatform } from '../client';
  import { onMount, untrack } from 'svelte';
  import TimingSettingsPanel from './TimingSettings.svelte';
  import QualitySettings from './QualitySettings.svelte';
  import ShortcutsSettings from './ShortcutsSettings.svelte';
  import { SettingsSession } from './settings-session.svelte';
  import {
    copyProfile,
    profileTiming,
    withTiming,
  } from '../quality/quality-profile';
  import { qualityRules } from '../quality/quality-display';
  import type { QualitySession } from '../quality/quality-session.svelte';
  import {
    chooseFile,
    importTimingPreset,
    exportTimingPreset,
    importQualityProfile,
    exportQualityProfile,
    type QualityProfile,
    type Preferences,
  } from '../client';
  import type { TimingSettings } from '../timing/magnetic-timing';
  import type { UpdateSession } from '../updates/update-session.svelte';
  let {
    preferences,
    updates,
    onprojectapply,
    checks,
    onapply,
    onclose,
  }: {
    preferences: Preferences;
    updates: UpdateSession;
    onprojectapply: (
      epoch: number,
      profile: QualityProfile,
      timing: TimingSettings,
    ) => Promise<void>;
    checks?: QualitySession;
    onapply: (value: Preferences, projectOwned: boolean) => void;
    onclose: (policyUncertain: boolean) => void;
  } = $props();
  let dialog: HTMLDialogElement;
  let form: HTMLFormElement;
  let importing = $state(false);
  let transferError = $state('');
  let transferNotice = $state('');
  let alive = true;
  const session = untrack(
    () =>
      new SettingsSession(
        preferences,
        (value, projectOwned) => onapply(value, projectOwned),
        () => {
          if (importing) return 'Wait for the profile transfer to finish';
          const invalid = form?.querySelector<
            HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
          >(':invalid');
          return invalid
            ? `${invalid.labels?.[0]?.textContent?.trim() ?? 'Setting'}: ${invalid.validationMessage}`
            : null;
        },
      ),
  );
  const draft = $derived(session.draft);
  let project = $state<ReturnType<SettingsSession['projectRules']>>(null);
  let applying = $state(false);
  const ruleProfile = $derived(project?.profile ?? draft.quality);
  const ruleTiming = $derived(project?.timing ?? draft.timing);
  function changed() {
    if (!project) void session.changed();
  }
  async function editProject() {
    if (!(await session.flush()) || !alive) return;
    project = session.projectRules();
    query = '';
    page = 'quality';
    transferError = '';
    transferNotice = '';
  }
  async function applyProject() {
    if (!project || applying || !form.reportValidity()) return;
    applying = true;
    transferError = '';
    try {
      await onprojectapply(
        project.epoch,
        $state.snapshot(project.profile),
        $state.snapshot(project.timing),
      );
      if (alive) onclose(false);
    } catch (error) {
      if (alive) transferError = String(error);
    } finally {
      applying = false;
    }
  }
  const disabled = $derived(
    !session.ready || session.loading || importing || applying,
  );
  const counts = $derived(
    checks && !checks.stale && checks.view?.phase === 'ready'
      ? (checks.view.ruleCues ?? [])
      : null,
  );
  const updateText = $derived(interfaceText().getFixedT(null, 'updates'));
  const appearanceText = $derived(
    interfaceText().getFixedT(null, 'appearance'),
  );
  const pages = $derived([
    {
      id: 'editing',
      label: 'Editing',
      keywords:
        'cue metrics auto commit text undo history escape discard draft',
    },
    {
      id: 'timing',
      label: 'Timing and snapping',
      keywords:
        'gap before after cut scene buffer snap distance import export preset',
    },
    {
      id: 'quality',
      label: 'Quality profile',
      keywords:
        'duration minimum maximum cps rs speed lines characters empty overlaps rules import export',
    },
    {
      id: 'language',
      label: 'Spelling and language',
      keywords:
        'dictionary personal words typography capitalization dialogue french english license',
    },
    {
      id: 'video',
      label: 'Video and scene changes',
      keywords: 'scan scene shot cut detail reduced standard media',
    },
    {
      id: 'shortcuts',
      label: interfaceText().t('shortcuts:title'),
      keywords:
        'shortcuts keyboard rebind conflict preset classic default keys ' +
        interfaceText().t('shortcuts:keywords'),
    },
    {
      id: 'appearance',
      label: 'Appearance',
      keywords:
        'layout density columns theme fonts interface language langue français english',
    },
    {
      id: 'advanced',
      label: 'Advanced',
      keywords:
        'updates version automatic GitHub counting units utf16 source rendered speed calculation coverage ' +
        updateText('keywords'),
    },
  ] as const);
  type Page = (typeof pages)[number]['id'];
  let page = $state<Page>('editing');
  let query = $state('');
  const matching = $derived(
    pages.filter(
      (item) =>
        (!project ||
          ['quality', 'language', 'timing', 'advanced'].includes(item.id)) &&
        `${item.label} ${item.keywords}`
          .toLocaleLowerCase()
          .includes(query.trim().toLocaleLowerCase()),
    ),
  );
  $effect(() => {
    if (matching.length && !matching.some((item) => item.id === page))
      page = matching[0]!.id;
  });
  const shown = (id: Page) => page === id && matching.length > 0;
  const wordLanguages = [
    ['englishUs', 'English (US) personal words'],
    ['french', 'French personal words'],
  ] as const;
  onMount(() => {
    dialog.showModal();
    void session.load();
    return () => {
      alive = false;
      session.dispose();
    };
  });
  function setRules(profile: QualityProfile, timing: TimingSettings) {
    if (project) {
      project = { ...project, profile, timing };
    } else {
      draft.quality = profile;
      draft.timing = timing;
      void session.changed();
    }
  }
  function profile(value: QualityProfile) {
    setRules(value, profileTiming(value, ruleTiming));
  }
  function updateTiming(value: TimingSettings) {
    setRules(withTiming(ruleProfile, value), value);
  }
  async function close() {
    if (session.saving || importing || applying) return;
    if (project) {
      onclose(false);
      return;
    }
    if (!session.ready || (await session.flush())) onclose(false);
  }
  async function transfer(kind: 'timing' | 'quality', importingFile: boolean) {
    if (disabled || session.saving || session.uncertain) return;
    importing = true;
    transferError = '';
    transferNotice = '';
    try {
      const path = await chooseFile(
        importingFile
          ? kind === 'timing'
            ? 'timingPreset'
            : 'qualityPreset'
          : kind === 'timing'
            ? 'saveTimingPreset'
            : 'saveQualityPreset',
        importingFile
          ? null
          : kind === 'timing'
            ? 'timing.vsfpreset'
            : `${ruleProfile.id}.vsfpreset`,
      );
      if (!path || !alive) return;
      if (importingFile) {
        if (kind === 'timing') {
          const result = await importTimingPreset(path);
          if (!alive) return;
          updateTiming({ ...result.preset.timing });
          transferNotice = `Imported ${result.preset.name}${result.warnings.length ? ' · ' + result.warnings.join(' · ') : ''}.`;
        } else {
          const result = await importQualityProfile(path);
          if (!alive) return;
          profile(copyProfile(result));
          transferNotice = `Imported ${result.name}.`;
        }
      } else if (kind === 'timing') {
        await exportTimingPreset(path, {
          version: 1,
          name: 'Custom timing',
          timing: ruleTiming,
        });
        if (alive) transferNotice = 'Timing preset exported';
      } else {
        await exportQualityProfile(path, $state.snapshot(ruleProfile));
        if (alive) transferNotice = 'Quality profile exported';
      }
    } catch (error) {
      if (alive) transferError = String(error);
    } finally {
      if (alive) {
        importing = false;
        if (importingFile) changed();
      }
    }
  }
</script>

<dialog
  bind:this={dialog}
  aria-labelledby="settings-title"
  oncancel={(event) => {
    event.preventDefault();
    void close();
  }}
>
  <form
    bind:this={form}
    onsubmit={(event) => event.preventDefault()}
    oninput={changed}
    onchange={changed}
  >
    <header>
      <h2 id="settings-title">
        {project ? 'Rules for this project' : 'Settings'}
      </h2>
      <span
        >{project
          ? 'Saved with the project'
          : 'Changes save automatically'}</span
      >
    </header>
    <div class="body" class:shortcut-page={shown('shortcuts')}>
      <nav aria-label="Settings pages">
        <input
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          spellcheck="false"
          type="search"
          aria-label="Search settings"
          placeholder="Search settings"
          bind:value={query}
        />
        {#each matching as item (item.id)}<button
            type="button"
            aria-current={page === item.id ? 'page' : undefined}
            onclick={() => (page = item.id)}>{item.label}</button
          >{/each}
        {#if !matching.length}<p>No matching settings.</p>{/if}
      </nav>
      <main class="settings-content">
        {#if session.loading}<p role="status">
            Loading current workspace settings…
          </p>{/if}
        <section hidden={!shown('editing')}>
          <h3>Editing</h3>
          <label
            >Your name on review comments <input
              {disabled}
              bind:value={draft.reviewName}
            /></label
          >
          <label
            ><input
              type="checkbox"
              bind:checked={draft.zoomWaveformToCue}
            />Zoom waveform to the selected cue</label
          >
          <label
            ><input
              type="checkbox"
              {disabled}
              bind:checked={draft.showQualityMetrics}
            /> Show cue metrics by default</label
          >
          <p>
            Escape commits the cue and returns to the waveform. Edits also
            commit after a 700 ms pause, when you leave a field or before a cue
            command. Use Discard draft for uncommitted edits. Typing in the same
            cue shares one Undo step until you leave the field or pause for five
            seconds. Save the subtitle file separately.
          </p>
        </section>
        <div hidden={!shown('timing')}>
          <TimingSettingsPanel
            value={ruleTiming}
            {disabled}
            onchange={updateTiming}
            onimport={() => void transfer('timing', true)}
            onexport={() => void transfer('timing', false)}
          />
        </div>
        {#if !project && (shown('quality') || shown('timing') || shown('language'))}
          <section>
            <h3>Default rules</h3>
            {#if session.projectOwned}
              <p>The attached project uses its own rules.</p>
              <button
                type="button"
                disabled={disabled || session.uncertain || session.saving}
                onclick={editProject}>Edit project rules</button
              >
            {:else}
              <p>Used for new media and new projects.</p>
            {/if}
          </section>
        {/if}
        <section hidden={!!project || !shown('advanced')}>
          <h3>{updateText('title')}</h3>
          <label
            ><input
              type="checkbox"
              disabled={disabled || updates.saving}
              checked={preferences.automaticUpdates === true}
              onchange={(event) => {
                const enabled = event.currentTarget.checked;
                event.currentTarget.checked =
                  preferences.automaticUpdates === true;
                void updates.consent(enabled);
              }}
            />
            {updateText('setting')}</label
          >
          {#if updates.error}<p role="alert">{updates.error}</p>{/if}
          <p>
            {updateText('details')}
          </p>
        </section>
        <div
          hidden={!(shown('quality') || shown('language') || shown('advanced'))}
        >
          <QualitySettings
            value={ruleProfile}
            page={page === 'language'
              ? 'language'
              : page === 'advanced'
                ? 'advanced'
                : 'quality'}
            builtins={session.builtins}
            {disabled}
            onchange={profile}
            onimport={() => void transfer('quality', true)}
            onexport={() => void transfer('quality', false)}
          />
        </div>
        <section hidden={!shown('quality')} class="rule-counts">
          <h4>Cues flagged now</h4>
          <p>
            Counts describe the effective workspace rules and accepted subtitle
            document, including related cues. Unsaved or invalid settings are
            not included.
          </p>
          {#if counts === null}<p role="status">
              {checks?.error || 'Waiting for an accepted quality report…'}
            </p>{:else}<dl>
              {#each qualityRules as rule (rule.id)}<div>
                  <dt>{rule.label}</dt>
                  <dd>
                    {counts.find((count) => count.rule === rule.id)?.cues ?? 0}
                  </dd>
                </div>{/each}
            </dl>{/if}
        </section>
        <section hidden={!!project || !shown('language')}>
          <h4>Personal spelling words</h4>
          <p>
            One word per line, up to 32 characters each and 2048 total. Saved
            for this user; session ignores remain separate.
          </p>
          {#each wordLanguages as [key, label] (key)}<label
              >{label}<textarea
                aria-label={label}
                rows="4"
                {disabled}
                value={draft.personalWords[key].join('\n')}
                oninput={(event) => {
                  draft.personalWords = {
                    ...draft.personalWords,
                    [key]: event.currentTarget.value
                      .split('\n')
                      .map((word) => word.trim())
                      .filter(Boolean),
                  };
                }}></textarea></label
            >{/each}
        </section>
        <section hidden={!shown('video')}>
          <h3>Video and scene changes</h3>
          <fieldset {disabled}>
            <label
              ><input type="checkbox" bind:checked={draft.autoScanScenes} /> Scan
              when opening video</label
            ><label
              >Scan detail <select
                aria-label="Scene scan detail"
                bind:value={draft.sceneDetail}
                ><option value="reduced">Reduced</option><option
                  value="standard">Standard</option
                ></select
              ></label
            >
          </fieldset>
          <p>
            Automatic scans reuse matching results when available. Saved project
            results take priority. Use Scan scene changes to run detection
            again. Reduced detail may miss subtle cuts. Changing detail leaves
            cue timings unchanged.
          </p>
        </section>
        <div hidden={!shown('shortcuts')}>
          <ShortcutsSettings
            value={draft.shortcuts}
            {disabled}
            onchange={(value) => {
              draft.shortcuts = value;
              void session.changed();
            }}
          />
        </div>
        <section hidden={!shown('appearance')}>
          <h3>Appearance</h3>
          <label class="language-choice">
            {appearanceText('language')}
            <select
              aria-label={appearanceText('language')}
              bind:value={
                () =>
                  draft.appearance.uiLanguage
                    ? resolveLanguage(draft.appearance.uiLanguage, [])
                    : '',
                (value) => (draft.appearance.uiLanguage = value || null)
              }
              {disabled}
            >
              <option value="">{appearanceText('automatic')}</option>
              {#each Object.entries(languageNames) as [code, name] (code)}
                <option value={code} lang={code}>{name}</option>
              {/each}
            </select>
          </label>
          {#if resolveLanguage(draft.appearance.uiLanguage, navigator.languages) !== interfaceText().language}
            <p role="status">{appearanceText('restart')}</p>
          {:else if !draft.appearance.uiLanguage}
            <p>{appearanceText('system')}</p>
          {/if}
          <label
            >Theme
            <select
              aria-label="Theme"
              bind:value={draft.appearance.theme}
              {disabled}
            >
              <option value="system">System</option>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </label>
          <label
            >Control density
            <select
              aria-label="Control density"
              bind:value={draft.appearance.density}
              {disabled}
            >
              <option value="comfortable">Comfortable</option>
              <option value="compact">Compact</option>
            </select>
          </label>
          {#if windowPlatform() === 'linux'}
            <label
              ><input
                type="checkbox"
                bind:checked={draft.appearance.customTitleBar}
                {disabled}
              /> Custom title bar (after restart)</label
            >
            <p>
              Native window decorations remain the default. Restart to apply or
              remove custom caption buttons.
            </p>
          {/if}
          <p>
            System follows your operating system’s appearance. Control density
            does not change cue-row density.
          </p>
          <p>
            Use Layout to choose Timing, Editor above list, Review, Translation
            or Big picture. Each preset remembers its pane sizes and cue
            columns.
          </p>
          <p>
            Columns → Row density selects compact or comfortable cue rows for
            the active preset. Font choices for subtitle rendering remain in
            Fonts.
          </p>
        </section>

        {#if !matching.length}<p>
            No matching settings. Try “duration”, “snapping” or “shortcuts”.
          </p>{/if}
      </main>
    </div>
    <footer>
      <div class="feedback" aria-live="polite">
        {#if session.validation}<p class="error" role="alert">
            {interfaceText().t('shortcuts:unsaved', {
              error: session.validation,
            })}
          </p>{/if}{#if session.error || transferError}<p
            class="error"
            role="alert"
          >
            {session.error || transferError}
          </p>{/if}
        {#if !session.validation}<p>
            {project
              ? transferNotice
              : session.saving
                ? 'Saving…'
                : session.notice ||
                  transferNotice ||
                  (session.dirty
                    ? 'Unsaved changes'
                    : 'Settings are up to date')}
          </p>{/if}
      </div>
      <div class="footer-actions">
        {#if project}
          <button type="button" {disabled} onclick={close}>Cancel</button>
          <button type="button" {disabled} onclick={applyProject}
            >Apply project rules</button
          >
        {:else}
          <button
            type="button"
            disabled={!session.canUndo || importing}
            onclick={() => void session.undo()}>Undo settings change</button
          >
          {#if session.uncertain}<button
              type="button"
              disabled={session.loading}
              onclick={() => void session.reconcile()}
              >Check saved settings</button
            >{:else if session.needsRetry}<button
              type="button"
              disabled={disabled || session.saving}
              onclick={() => void session.flush(true)}>Retry save</button
            >{/if}
          {#if session.validation || session.error || session.uncertain || session.needsRetry}<button
              type="button"
              disabled={session.saving || importing}
              onclick={() => onclose(session.uncertain)}
              >Close without saving draft</button
            >{/if}
          <button
            type="button"
            disabled={session.saving || importing}
            onclick={() => void close()}>Close</button
          >
        {/if}
      </div>
    </footer>
  </form>
</dialog>

<style>
  dialog {
    width: min(960px, calc(100vw - 32px));
    height: min(720px, calc(100dvh - 40px));
    max-height: calc(100dvh - 40px);
    overflow: hidden;
    border: 1px solid var(--line-strong);
    border-radius: 10px;
    padding: 0;
    color: var(--text);
    background: var(--surface-panel);
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  form {
    display: flex;
    flex-direction: column;
    height: 100%;
    min-height: 0;
  }
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 16px 20px;
    border-bottom: 1px solid var(--line);
    gap: 16px;
  }
  h2 {
    margin: 0;
    font-size: 20px;
  }
  header span {
    font-size: 12px;
    color: var(--text-muted);
  }
  .body {
    display: flex;
    flex: 1;
    min-height: 0;
  }
  nav {
    flex: 0 0 190px;
    overflow: auto;
    padding: 12px;
    border-right: 1px solid var(--line);
  }
  nav input {
    width: 100%;
    min-width: 0;
    margin-bottom: 12px;
  }
  nav button {
    white-space: normal;
    overflow-wrap: anywhere;
    display: block;
    width: 100%;
    text-align: left;
    border-color: transparent;
    background: transparent;
    margin-bottom: 3px;
    font-size: 12px;
  }
  nav button[aria-current='page'] {
    color: var(--accent);
    background: var(--accent-soft);
  }
  .settings-content {
    overflow-wrap: anywhere;
    flex: 1;
    min-width: 0;
    overflow: auto;
    padding: 18px;
  }
  [hidden] {
    display: none !important;
  }
  section {
    padding: 16px;
    background: var(--surface-raised);
    margin-bottom: 12px;
  }
  h3,
  h4 {
    margin: 0 0 12px;
  }
  h3 {
    font-size: 16px;
  }
  h4 {
    font-size: 13px;
  }
  fieldset {
    border: 0;
    padding: 0;
    margin: 0;
  }
  label {
    display: flex;
    align-items: center;
    gap: 8px;
    margin-bottom: 12px;
    font-size: 12px;
  }
  .language-choice {
    flex-wrap: wrap;
  }
  .language-choice select {
    max-width: 100%;
  }
  label:has(textarea) {
    display: block;
  }
  textarea {
    display: block;
    width: 100%;
    margin-top: 6px;
  }
  p {
    font-size: 12px;
    color: var(--text-muted);
    line-height: 1.5;
  }
  footer {
    border-top: 1px solid var(--line);
    padding: 10px 16px;
    flex-shrink: 0;
  }
  .feedback {
    max-height: 72px;
    overflow: auto;
  }
  .feedback p {
    margin: 0 0 6px;
  }
  .error {
    color: var(--err);
  }
  .footer-actions {
    display: flex;
    justify-content: flex-end;
    flex-wrap: wrap;
    gap: 8px;
  }
  dl {
    display: grid;
    grid-template-columns: 1fr 1fr;
    gap: 6px 18px;
    font-size: 12px;
  }
  dl div {
    display: flex;
    justify-content: space-between;
    gap: 8px;
  }
  dd {
    color: var(--accent);
    font-variant-numeric: tabular-nums;
    margin: 0;
  }
  @media (max-height: 450px) {
    header,
    footer {
      padding: 6px 12px;
    }
    .settings-content section {
      padding: 8px;
    }
  }
  @media (max-width: 650px) {
    nav {
      flex-basis: 150px;
    }
    .settings-content {
      padding: 8px;
    }
    dl {
      grid-template-columns: 1fr;
    }
  }
  @media (max-width: 480px) {
    .shortcut-page nav {
      flex-basis: 112px;
      padding: 4px;
    }
    .shortcut-page nav button {
      padding-inline: 4px;
    }
  }
  @media (max-height: 450px) {
    footer {
      max-height: 60%;
      display: flex;
      flex-direction: column;
      overflow: auto;
    }
    .feedback {
      min-height: 2em;
      overflow-wrap: anywhere;
    }
    .footer-actions {
      gap: 4px;
      flex-shrink: 0;
    }
    .footer-actions button {
      max-width: 100%;
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
</style>
