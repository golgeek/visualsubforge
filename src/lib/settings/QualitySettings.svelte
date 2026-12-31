<script lang="ts">
  import { tick } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import {
    profileName,
    profileLimitations,
    profilePublisher,
    profileSource,
  } from '../quality/profile-text';
  import type { QualityProfile } from '../client';
  import {
    copyProfile,
    customizeProfile,
    defaultLanguageTools,
  } from '../quality/quality-profile';
  import LanguageNotices from '../quality/LanguageNotices.svelte';
  let {
    value,
    page = 'quality',
    builtins,
    disabled,
    onchange,
    onmanage,
    onimport,
    onexport,
  }: {
    value: QualityProfile;
    page?: 'quality' | 'language' | 'advanced';
    builtins: QualityProfile[];
    disabled: boolean;
    onchange: (profile: QualityProfile) => void;
    onmanage: () => void;
    onimport: () => void;
    onexport: () => void;
  } = $props();
  const builtin = $derived(builtins.some((profile) => profile.id === value.id));
  const readOnly = $derived(disabled || builtin);
  const language = $derived(value.languageTools ?? defaultLanguageTools);
  const text = $derived(interfaceText());
  const t = $derived(text.getFixedT(null, 'profiles'));
  const languageRules = [
    'spelling',
    'typography',
    'capitalization',
    'dialogueMarkers',
  ] as const;
  const speeds = [
    'minimumRs',
    'maximumRsExclusive',
    'minimumCps',
    'maximumCps',
  ] as const;
  const name = $derived(profileName(value, text));
  function edit(change: (profile: QualityProfile) => void) {
    if (readOnly) return;
    const draft = copyProfile(value);
    change(draft);
    onchange(draft);
  }
  let selector: HTMLSelectElement;
  let customName: HTMLInputElement;
  let dictionary: HTMLSelectElement;
  let counting: HTMLSelectElement;
  async function manage() {
    onmanage();
    await tick();
    selector.focus();
  }
  async function customize() {
    if (disabled || !builtin) return;
    onchange(customizeProfile(value));
    await tick();
    if (page === 'language') dictionary.focus();
    else if (page === 'advanced') counting.focus();
    else customName.focus();
  }
</script>

<section aria-labelledby="quality-settings-title">
  <h3 id="quality-settings-title">
    {page === 'advanced' ? t('counting') : text.t(`settings:${page}`)}
  </h3>
  <div hidden={page !== 'quality'}>
    <fieldset {disabled}>
      <label>
        {t('profile')}
        <select
          bind:this={selector}
          aria-label={text.t('settings:quality')}
          title={name}
          value={value.id}
          onchange={(e) => {
            const profile = builtins.find(
              (p) => p.id === e.currentTarget.value,
            );
            if (profile) {
              onchange(copyProfile(profile));
            }
          }}
        >
          {#if !builtins.some((p) => p.id === value.id)}<option
              value={value.id}
            >
              {profileName(value, text, true)}
            </option>{/if}
          {#each builtins as profile (profile.id)}<option value={profile.id}>
              {profileName(profile, text, true)}
            </option>{/each}
        </select>
      </label>
      <div class="actions">
        <button type="button" onclick={onimport}>{t('import')}</button>
        <button type="button" onclick={onexport}>{t('export')}</button>
      </div>
    </fieldset>
    <p
      class="coverage"
      role="status"
      data-alternate={t(value.limitations.length ? 'complete' : 'partial')}
    >
      <span>{t(value.limitations.length ? 'partial' : 'complete')}</span>
    </p>
    <details>
      <summary>{t('about')}</summary>
      <strong>{name}</strong>
      {#if value.limitations.length}<ul>
          {#each profileLimitations(value, text, builtins) as limitation, index (index)}<li>
              {limitation}
            </li>{/each}
        </ul>{/if}

      <p>
        {t('metadata', {
          publisher: profilePublisher(value, text),
          language: value.language,
          revision: value.revision,
        })}
      </p>
      <p>{profileSource(value, text)}</p>
    </details>
  </div>
  {#if page === 'language'}
    <p id="language-profile">
      {t('profile')} · <strong>{name.trim() ? name : t('unnamed')}</strong>
    </p>
    <button
      type="button"
      {disabled}
      aria-describedby="language-profile"
      onclick={manage}
    >
      {t('manage')}
    </button>
  {/if}
  <div hidden={page !== 'advanced'}>
    <p>
      {t('countHelp')}
    </p>
    <p>{t('rsHelp')}</p>
  </div>
  {#if builtin}
    <p>
      {t('locked')}
      <button type="button" {disabled} onclick={customize}>
        {t('customize')}
      </button>
    </p>
  {/if}
  <fieldset data-profile-rules disabled={readOnly} class="rules">
    <div class="rules wide" hidden={page !== 'language'}>
      <label class="wide">
        {t('dictionary')}
        <select
          bind:this={dictionary}
          aria-label={t('dictionary')}
          value={language.dictionary}
          onchange={(e) =>
            edit((p) => {
              p.languageTools = {
                ...language,
                dictionary: e.currentTarget.value as typeof language.dictionary,
              };
            })}
        >
          <option value="en-US">{t('english')}</option>
          <option value="fr">{t('french')}</option>
        </select>
      </label>
      {#each languageRules as key (key)}
        <label class="wide">
          <input
            type="checkbox"
            checked={language[key]}
            onchange={(e) =>
              edit((p) => {
                p.languageTools = {
                  ...language,
                  [key]: e.currentTarget.checked,
                };
              })}
          />
          {t(key)}
        </label>
      {/each}
    </div>
    <div class="rules wide" hidden={page !== 'quality'}>
      <label class="wide">
        {t('customName')}
        <input
          bind:this={customName}
          required
          maxlength="120"
          title={name}
          value={profileName(value, text, true)}
          oninput={(e) => edit((p) => (p.name = e.currentTarget.value))}
        />
      </label>
      <label class="wide">
        <input
          type="checkbox"
          checked={value.rules.duration.enabled}
          onchange={(e) =>
            edit((p) => (p.rules.duration.enabled = e.currentTarget.checked))}
        />
        {t('duration')}
      </label>
      <label>
        {t('minimumMs')}<input
          type="number"
          required
          min="1"
          max="3600000"
          step="1"
          value={value.rules.duration.minimumMs}
          onchange={(e) =>
            edit(
              (p) =>
                (p.rules.duration.minimumMs = Number(e.currentTarget.value)),
            )}
        />
      </label>
      <label>
        {t('maximumMs')}<input
          type="number"
          required
          min="1"
          max="3600000"
          step="1"
          value={value.rules.duration.maximumMs}
          onchange={(e) =>
            edit(
              (p) =>
                (p.rules.duration.maximumMs = Number(e.currentTarget.value)),
            )}
        />
      </label>
      <label class="wide">
        <input
          type="checkbox"
          checked={value.rules.speed.enabled}
          onchange={(e) =>
            edit((p) => (p.rules.speed.enabled = e.currentTarget.checked))}
        />
        {t('speed')}
      </label>
      {#each speeds as key (key)}
        <label>
          {t(key)}<input
            type="number"
            min="1"
            max="1000"
            step="1"
            value={value.rules.speed[key] ?? ''}
            placeholder={t('off')}
            onchange={(e) =>
              edit(
                (p) =>
                  (p.rules.speed[key] =
                    e.currentTarget.value === ''
                      ? null
                      : Number(e.currentTarget.value)),
              )}
          />
        </label>
      {/each}
      <p class="wide">
        {t('bounds')}
      </p>
      <label class="wide">
        <input
          type="checkbox"
          checked={value.rules.lines.enabled}
          onchange={(e) =>
            edit((p) => (p.rules.lines.enabled = e.currentTarget.checked))}
        />
        {t('lines')}
      </label>
      <label>
        {t('maximumLines')}<input
          type="number"
          required
          min="1"
          max="100"
          step="1"
          value={value.rules.lines.maximumLines}
          onchange={(e) =>
            edit(
              (p) =>
                (p.rules.lines.maximumLines = Number(e.currentTarget.value)),
            )}
        />
      </label>
      <label>
        {t('singleLine')}<input
          type="number"
          required
          min="1"
          max="10000"
          step="1"
          value={value.rules.lines.singleLinePreferred}
          onchange={(e) =>
            edit(
              (p) =>
                (p.rules.lines.singleLinePreferred = Number(
                  e.currentTarget.value,
                )),
            )}
        />
      </label>
      <label>
        {t('characters')}<input
          type="number"
          required
          min="1"
          max="10000"
          step="1"
          value={value.rules.lines.maximumCharacters}
          onchange={(e) =>
            edit(
              (p) =>
                (p.rules.lines.maximumCharacters = Number(
                  e.currentTarget.value,
                )),
            )}
        />
      </label>
      <label class="wide">
        <input
          type="checkbox"
          checked={value.rules.gaps}
          onchange={(e) =>
            edit((p) => (p.rules.gaps = e.currentTarget.checked))}
        />
        {t('gaps')}
      </label>
      <label class="wide">
        <input
          type="checkbox"
          checked={value.rules.empty}
          onchange={(e) =>
            edit((p) => (p.rules.empty = e.currentTarget.checked))}
        />
        {t('empty')}
      </label>
    </div>
    <div class="rules wide" hidden={page !== 'advanced'}>
      <label class="wide">
        {t('measure')}
        <select
          bind:this={counting}
          aria-label={t('measure')}
          value={value.textAlgorithm}
          onchange={(e) =>
            edit(
              (p) =>
                (p.textAlgorithm = e.currentTarget
                  .value as QualityProfile['textAlgorithm']),
            )}
        >
          <option value="vss_utf16_v1">{t('historical')}</option>
          <option value="visible_utf16_v1">{t('visible')}</option>
        </select>
      </label>
      <label class="wide">
        {t('basis')}
        <select
          aria-label={t('basis')}
          value={value.speedBasis}
          onchange={(e) =>
            edit(
              (p) =>
                (p.speedBasis = e.currentTarget
                  .value as QualityProfile['speedBasis']),
            )}
        >
          <option value="ordinary_v1">{t('ordinary')}</option>
          <option value="vss_overlap_v1">{t('adjusted')}</option>
        </select>
      </label>
      <p class="wide">{t('adjustment')}</p>
    </div>
  </fieldset>
  <p hidden={page !== 'quality'}>
    {t('thresholds')}
  </p>
  <div hidden={page !== 'language'}>
    <p>
      {t('languageHelp')}
    </p>
    <LanguageNotices />
  </div>
</section>

<style>
  section {
    padding: 16px;
    background: var(--surface-raised);
    font-size: 12px;
  }
  h3 {
    margin: 0 0 12px;
    font-size: 15px;
  }
  fieldset {
    border: 0;
    padding: 0;
    margin: 8px 0;
    min-width: 0;
  }
  label {
    display: flex;
    gap: 8px;
    align-items: center;
    justify-content: space-between;
  }
  label:has(input[type='checkbox']) {
    justify-content: flex-start;
  }
  select,
  input:not([type='checkbox']) {
    min-width: 0;
  }
  select {
    /* WebKit measures the selected glyphs again when the script changes. */
    block-size: calc(1.6em + 2 * var(--field-pad-y) + 2px);
  }
  select,
  input:not([type]) {
    max-width: 75%;
    width: 24em;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    margin-top: 12px;
  }
  .rules {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px 18px;
  }
  [hidden] {
    display: none !important;
  }
  .wide {
    min-width: 0;
    overflow-wrap: anywhere;
    grid-column: 1 / -1;
  }
  input[type='number'] {
    flex: none;
    width: 7em;
    max-width: 100%;
  }
  /* Keep the adjacent controls still as coverage changes. */
  .coverage {
    display: grid;
    font-weight: 600;
  }
  .coverage span,
  .coverage::after {
    grid-area: 1 / 1;
  }
  .coverage::after {
    content: attr(data-alternate);
    visibility: hidden;
  }
  p,
  li {
    color: var(--text-muted);
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  summary {
    cursor: pointer;
    margin: 12px 0;
  }
  @media (max-width: 850px) {
    .rules {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @media (max-width: 650px) {
    section {
      padding: 8px;
    }
    ul {
      padding-inline-start: 1.25em;
    }
    label:not(:has(input[type='checkbox'])) {
      flex-direction: column;
      align-items: flex-start;
    }
    input:not([type]) {
      max-width: 100%;
      width: 100%;
    }

    /* WebKit can include the full option text in the pane's scroll width
       even when the native control itself fits. */
    select[title] {
      contain: paint;
    }
    select {
      max-width: 100%;
      width: 100%;
    }
  }
  button {
    white-space: normal;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
</style>
