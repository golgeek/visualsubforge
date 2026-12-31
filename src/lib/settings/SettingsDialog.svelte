<script lang="ts">
  import { fromAction } from 'svelte/attachments';
  import RecoveryPanel from './RecoveryPanel.svelte';
  import type { SettingsRecovery } from './settings-recovery.svelte';
  import { presetFailureText, timingImportText } from './preset-text';
  import { profileName } from '../quality/profile-text';
  import { languageNames } from '../i18n/catalogs';
  import {
    interfaceLanguageChanged,
    interfaceText,
  } from '../i18n/interface.svelte';
  import { english, resolveLanguage } from '../i18n/language';
  import { windowPlatform } from '../client';
  import { politeStatus } from '../ui/polite-status';
  import { onMount, tick, untrack } from 'svelte';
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
    recovery,
    updates,
    onprojectapply,
    checks,
    onapply,
    onclose,
  }: {
    preferences: Preferences;
    recovery?: SettingsRecovery | undefined;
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
  const t = $derived(interfaceText().getFixedT(null, 'settings'));
  function firstInvalid() {
    return form?.querySelector<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >('input:invalid, select:invalid, textarea:invalid');
  }
  const session = untrack(
    () =>
      new SettingsSession(
        preferences,
        (value, projectOwned) => onapply(value, projectOwned),
        () => {
          if (importing) return t('transferWait');
          const invalid = firstInvalid();
          if (!invalid) return null;
          const label =
            invalid.labels?.[0]?.textContent?.trim() || t('setting');
          const reason =
            invalid instanceof HTMLInputElement &&
            invalid.type === 'number' &&
            invalid.closest('[data-snapping],[data-profile-rules]')
              ? interfaceText().t('snapping:range', {
                  min: invalid.min,
                  max: invalid.max,
                })
              : invalid.closest('[data-profile-rules]') &&
                  invalid.validity.valueMissing
                ? interfaceText().t('profiles:required')
                : invalid.validationMessage;
          return t('invalid', { label, reason });
        },
      ),
  );
  const draft = $derived(session.draft);
  let project = $state<ReturnType<SettingsSession['projectRules']>>(null);
  let applying = $state(false);
  const ruleProfile = $derived(project?.profile ?? draft.quality);
  const ruleTiming = $derived(project?.timing ?? draft.timing);
  function changed(event?: Event) {
    if (
      event?.target instanceof Element &&
      event.target.closest('[data-recovery]')
    )
      return;
    if (event?.target instanceof Element && event.target.closest('main')) {
      transferNotice = '';
      transferError = '';
    }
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
    if (!project || disabled) return;
    const invalid = firstInvalid();
    if (invalid) {
      // Hidden controls participate in validation but cannot receive focus.
      // Remove a search filter that could keep the target page hidden.
      query = '';
      page = invalid.closest('[data-snapping]') ? 'timing' : 'quality';
      await tick();
      if (alive && form.contains(invalid)) {
        invalid.focus();
        invalid.reportValidity();
      }
      return;
    }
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
    !session.ready ||
      session.loading ||
      importing ||
      applying ||
      (!project && !!recovery?.pendingBeta),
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
  const pageIds = [
    'recovery',
    'editing',
    'timing',
    'quality',
    'language',
    'video',
    'shortcuts',
    'appearance',
    'advanced',
  ] as const;
  function searchable(value: string) {
    return value
      .toLocaleLowerCase(interfaceText().language)
      .normalize('NFD')
      .replace(/\p{M}/gu, '');
  }
  const pages = $derived(
    pageIds
      .filter((id) => id !== 'recovery' || !!recovery?.report)
      .map((id) => {
        const label =
          id === 'shortcuts' ? interfaceText().t('shortcuts:title') : t(id);
        const terms: string[] =
          id === 'shortcuts'
            ? [
                interfaceText().t('shortcuts:keywords'),
                english.t('shortcuts:keywords'),
                english.t('shortcuts:title'),
              ]
            : [
                t(`${id}Terms`),
                english.t(`settings:${id}Terms`),
                english.t(`settings:${id}`),
              ];
        if (id === 'advanced') terms.push(updateText('keywords'));
        return { id, label, index: searchable([label, ...terms].join(' ')) };
      }),
  );
  type Page = (typeof pageIds)[number];
  let page = $state<Page>(
    untrack(() =>
      recovery?.requested || recovery?.report?.problem || recovery?.pendingBeta
        ? 'recovery'
        : 'editing',
    ),
  );
  let query = $state('');
  const needle = $derived(searchable(query.trim()));
  const matching = $derived(
    pages.filter(
      (item) =>
        (!project ||
          ['quality', 'language', 'timing', 'advanced'].includes(item.id)) &&
        item.index.includes(needle),
    ),
  );
  $effect(() => {
    if (matching.length && !matching.some((item) => item.id === page))
      page = matching[0]!.id;
  });
  const shown = (id: Page) => page === id && matching.length > 0;
  const showConsent = $derived(!project && shown('advanced'));
  const consentError = $derived(showConsent ? updates.consentError : null);
  const wordLanguages = ['englishUs', 'french'] as const;
  onMount(() => {
    if (recovery) {
      recovery.requested = false;
      if (page === 'recovery') recovery.dismissed = true;
    }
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
    const trigger = document.activeElement;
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
          transferNotice = timingImportText(result, interfaceText());
        } else {
          const result = await importQualityProfile(path);
          if (!alive) return;
          profile(copyProfile(result));
          transferNotice = t('imported', {
            name: profileName(result, interfaceText()),
          });
        }
      } else if (kind === 'timing') {
        await exportTimingPreset(path, {
          version: 1,
          name: 'Custom timing',
          timing: ruleTiming,
        });
        if (alive) transferNotice = t('timingExport');
      } else {
        await exportQualityProfile(path, $state.snapshot(ruleProfile));
        if (alive) transferNotice = t('qualityExport');
      }
    } catch (error) {
      if (alive)
        transferError = presetFailureText(
          error,
          interfaceText(),
          importingFile,
        );
    } finally {
      if (alive) {
        importing = false;
        if (importingFile) changed();
        // Disabling the fieldset during a native picker can clear keyboard focus.
        await tick();
        if (
          alive &&
          trigger instanceof HTMLButtonElement &&
          form.contains(trigger) &&
          (document.activeElement === document.body ||
            document.activeElement === dialog)
        )
          trigger.focus({ preventScroll: true });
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
        {project ? t('project') : t('title')}
      </h2>
      <span>
        {project
          ? t('projectSaved')
          : recovery?.pendingBeta
            ? t('pendingBeta')
            : t('automatic')}
      </span>
    </header>
    <div class="body">
      <nav aria-label={t('pages')}>
        <input
          autocomplete="off"
          autocorrect="off"
          autocapitalize="off"
          spellcheck="false"
          type="search"
          aria-label={t('search')}
          placeholder={t('searchHint')}
          bind:value={query}
        />
        {#each matching as item (item.id)}<button
            type="button"
            aria-current={page === item.id ? 'page' : undefined}
            onclick={() => (page = item.id)}
          >
            {item.label}
          </button>{/each}
        {#if !matching.length}<p>{t('none')}</p>{/if}
      </nav>
      <main class="settings-content">
        {#if session.loading}<p role="status">
            {t('loading')}
          </p>{/if}
        {#if recovery?.report}
          <section hidden={!shown('recovery')}>
            <RecoveryPanel
              {recovery}
              disabled={session.dirty ||
                session.saving ||
                session.loading ||
                importing}
            />
          </section>
        {/if}
        <section hidden={!shown('editing')}>
          <h3>{t('editing')}</h3>
          <label>
            {t('reviewer')}
            <input type="text" {disabled} bind:value={draft.reviewName} />
          </label>
          <label>
            <input
              type="checkbox"
              {disabled}
              bind:checked={draft.zoomWaveformToCue}
            />{t('zoom')}
          </label>
          <label>
            <input
              type="checkbox"
              {disabled}
              bind:checked={draft.showQualityMetrics}
            />
            {t('metrics')}
          </label>
          <p>{t('editingHelp')}</p>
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
            <h3>{t('defaults')}</h3>
            {#if session.projectOwned}
              <p>{t('ownsRules')}</p>
              <button
                type="button"
                disabled={disabled || session.uncertain || session.saving}
                onclick={editProject}
              >
                {t('editProject')}
              </button>
            {:else}
              <p>{t('defaultHelp')}</p>
            {/if}
          </section>
        {/if}
        <section hidden={!showConsent}>
          <h3>{updateText('title')}</h3>
          <label>
            <input
              type="checkbox"
              {disabled}
              aria-disabled={updates.saving}
              checked={preferences.automaticUpdates === true}
              onchange={(event) => {
                const enabled = event.currentTarget.checked;
                event.currentTarget.checked =
                  preferences.automaticUpdates === true;
                void updates.consent(enabled);
              }}
            />
            {updateText('setting')}
          </label>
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
            onmanage={() => {
              query = '';
              page = 'quality';
            }}
            onimport={() => void transfer('quality', true)}
            onexport={() => void transfer('quality', false)}
          />
        </div>
        <section hidden={!shown('quality')} class="rule-counts">
          <h4>{t('flagged')}</h4>
          <p>{t('countHelp')}</p>
          {#if counts === null}<p role="status">
              {checks?.error || t('waiting')}
            </p>{:else}<dl>
              {#each qualityRules as rule (rule.id)}<div>
                  <dt>{interfaceText().t(`issues:${rule.id}`)}</dt>
                  <dd>
                    {counts.find((count) => count.rule === rule.id)?.cues ?? 0}
                  </dd>
                </div>{/each}
            </dl>{/if}
        </section>
        <section hidden={!!project || !shown('language')}>
          <h4>{t('words')}</h4>
          <p>{t('wordsHelp')}</p>
          {#each wordLanguages as key (key)}{const label = $derived(
              t(key),
            )}<label>
              {label}<textarea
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
                }}></textarea>
            </label>{/each}
        </section>
        <section hidden={!shown('video')}>
          <h3>{t('video')}</h3>
          <fieldset {disabled}>
            <label>
              <input type="checkbox" bind:checked={draft.autoScanScenes} />
              {t('autoScan')}
            </label><label>
              {t('detail')}
              <select
                aria-label={t('detailLabel')}
                bind:value={draft.sceneDetail}
              >
                <option value="reduced">{t('reduced')}</option><option
                  value="standard"
                >
                  {t('standard')}
                </option>
              </select>
            </label>
          </fieldset>
          <p>{t('scanHelp')}</p>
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
          <h3>{t('appearance')}</h3>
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
          <p
            class="language-hint"
            role="status"
            data-restart={appearanceText('restart')}
            data-system={appearanceText('system')}
          >
            {#if interfaceLanguageChanged(draft.appearance.uiLanguage)}
              <span>{appearanceText('restart')}</span>
            {:else if !draft.appearance.uiLanguage}
              <span>{appearanceText('system')}</span>
            {/if}
          </p>
          <label>
            {t('theme')}
            <select
              aria-label={t('theme')}
              bind:value={draft.appearance.theme}
              {disabled}
            >
              <option value="system">{t('system')}</option>
              <option value="dark">{t('dark')}</option>
              <option value="light">{t('light')}</option>
            </select>
          </label>
          <label>
            {t('density')}
            <select
              aria-label={t('density')}
              bind:value={draft.appearance.density}
              {disabled}
            >
              <option value="comfortable">{t('comfortable')}</option>
              <option value="compact">{t('compact')}</option>
            </select>
          </label>
          {#if windowPlatform() === 'linux'}
            <label>
              <input
                type="checkbox"
                bind:checked={draft.appearance.customTitleBar}
                {disabled}
              />
              {t('titleBar')}
            </label>
            <p>{t('titleHelp')}</p>
          {/if}
          <p>{t('densityHelp')}</p>
          <p>{t('layoutHelp')}</p>
          <p>{t('columnHelp')}</p>
        </section>

        {#if !matching.length}<p>{t('try')}</p>{/if}
      </main>
    </div>
    <footer>
      <div
        id="settings-feedback"
        class={[
          'feedback',
          { showConsent, presetPage: shown('timing') || shown('quality') },
        ]}
      >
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
        {#if consentError}
          <p
            class="error"
            role="alert"
            title={consentError.detail || undefined}
          >
            {updateText('consentFailed')}
          </p>
        {/if}
        {#if !session.validation && !session.error && !transferError && !consentError}<p
            aria-live="polite"
            aria-atomic="true"
            {@attach fromAction(politeStatus, () => session.notice)}
          >
            {project
              ? transferNotice
              : session.saving || (showConsent && updates.saving)
                ? t('saving')
                : transferNotice ||
                  session.notice ||
                  (session.dirty ? t('unsaved') : t('current'))}
          </p>{/if}
      </div>
      <div class="footer-actions">
        {#if project}
          <button type="button" {disabled} onclick={close}>
            {t('cancel')}
          </button>
          <button type="button" {disabled} onclick={applyProject}>
            {t('applyProject')}
          </button>
        {:else}
          <button
            type="button"
            disabled={!session.canUndo || importing}
            onclick={() => {
              transferNotice = '';
              void session.undo();
            }}
          >
            {t('undo')}
          </button>
          {#if session.uncertain}<button
              type="button"
              disabled={session.loading}
              onclick={() => {
                transferError = '';
                transferNotice = '';
                void session.reconcile();
              }}
            >
              {t('check')}
            </button>{:else if session.needsRetry}<button
              type="button"
              disabled={disabled || session.saving}
              onclick={() => void session.flush(true)}
            >
              {t('retry')}
            </button>{/if}
          {#if session.validation || session.error || session.uncertain || session.needsRetry}<button
              type="button"
              disabled={session.saving || importing}
              onclick={() => onclose(session.uncertain)}
            >
              {t('discard')}
            </button>{/if}
          <button
            type="button"
            disabled={session.saving || importing}
            aria-describedby="settings-feedback"
            onclick={() => void close()}
          >
            {t('close')}
          </button>
        {/if}
      </div>
    </footer>
  </form>
</dialog>

<style>
  dialog {
    overflow-wrap: anywhere;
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
    flex-shrink: 0;
    max-width: 50%;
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
    flex: 0 0 210px;
    overflow: auto;
    padding: 12px;
    border-right: 1px solid var(--line);
  }
  nav input {
    font-size: var(--font-size-sm);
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
    scroll-padding-block: 6px;
    scrollbar-gutter: stable;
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
    min-width: 0;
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
  /* WebKit uses the selected script's font metrics for its native picker.
     Leave room for fallback glyphs as well as native and theme padding. */
  .language-choice select {
    min-block-size: calc(1.5em + 2 * var(--field-pad-y) + 12px);
  }
  /* Keep Theme under the pointer even when the translation wraps. */
  .language-hint {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
  }
  .language-hint span,
  .language-hint::before,
  .language-hint::after {
    grid-area: 1 / 1;
  }
  .language-hint::before {
    content: attr(data-restart);
    visibility: hidden;
  }
  .language-hint::after {
    content: attr(data-system);
    visibility: hidden;
  }
  label:has(select),
  label:has(input[type='text']) {
    flex-wrap: wrap;
  }
  select,
  input[type='text'] {
    min-width: 0;
    max-width: 100%;
  }
  button {
    white-space: normal;
    max-width: 100%;
    overflow-wrap: anywhere;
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
    min-height: 2em;
    max-height: 72px;
    overflow: auto;
  }
  /* Keep the scrollable pane and footer actions fixed across picker replies.
     Longer file names and diagnostics can scroll inside the feedback area. */
  .feedback.showConsent p:only-child,
  .feedback.presetPage p:only-child {
    block-size: 2lh;
  }
  .feedback.presetPage {
    max-height: 120px;
    overflow-wrap: anywhere;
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
    .feedback.presetPage p:only-child {
      block-size: 4lh;
    }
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
    nav {
      flex-basis: 137px;
      /* Leave room for the focus outline and a non-overlay scrollbar. */
      padding: 5px 3px;
    }
    nav button {
      padding-inline: 2px;
    }
    nav input {
      padding-inline: 4px;
    }
    .settings-content {
      padding: 5px;
    }
    select,
    input[type='text'] {
      width: 100%;
    }
    .footer-actions {
      display: grid;
      grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
    }
  }
  @media (max-height: 450px) {
    dialog {
      height: calc(100dvh - 12px);
      max-height: calc(100dvh - 12px);
      width: calc(100vw - 12px);
    }
    h2 {
      font-size: 16px;
    }
    footer {
      max-height: calc(100% - 94px);
      padding: 4px 8px;
      display: flex;
      flex-direction: column;
      overflow: auto;
    }
    .feedback {
      max-height: 84px;
      flex-shrink: 0;
      overflow-wrap: anywhere;
    }
    .feedback p {
      line-height: 1.2;
      margin-bottom: 3px;
    }
    .footer-actions {
      gap: 4px;
      flex-shrink: 0;
    }
    .footer-actions button {
      padding: 2px 3px;
      line-height: 1.1;
      max-width: 100%;
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
</style>
