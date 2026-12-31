<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import type { SettingsRecovery } from './settings-recovery.svelte';
  let {
    recovery,
    disabled,
  }: { recovery: SettingsRecovery; disabled: boolean } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'settings'));
  const info = $derived(recovery.report);
  let choices = $state<Record<string, string>>({});
  let confirm = $state(false);
  function label(key: string) {
    switch (key) {
      case 'uiLanguage':
        return interfaceText().t('appearance:language');
      case 'shortcuts':
        return interfaceText().t('shortcuts:title');
      case 'autoScanScenes':
      case 'sceneDetail':
        return t('sceneScan');
      case 'automaticUpdates':
        return t('updateChoice');
      case 'zoomWaveformToCue':
        return t('waveformZoom');
      case 'showQualityMetrics':
        return t('cueMetrics');
      case 'personalWords':
        return t('language');
      case 'timingRepair':
        return t('repairOptions');
      case 'customTitleBar':
        return t('titleBarOption');
      case 'layout':
        return t('panelLayout');
      case 'theme':
      case 'density':
      case 'reviewDisplay':
      case 'reviewName':
      case 'appearance':
      case 'qualityTiming':
      case 'cueMetrics':
      case 'waveformZoom':
      case 'sceneScan':
      case 'timing':
      case 'quality':
        return t(key);
      default:
        return t('setting');
    }
  }
</script>

<div data-recovery>
  <h3>{t('recovery')}</h3>
  {#if info}
    {#if recovery.resolved}
      <p role="status">{t('recoveryApplied')}</p>
      {#if recovery.layoutPendingRestart}
        <p>{t('layoutPendingRestart')}</p>
      {/if}
    {:else if recovery.failed}
      <p role="alert">{t('recoveryFailed')}</p>
    {:else}
      {#if info.warnings.length}
        <p>{t('recoveryHelp')}</p>
        <ul>
          {#each info.warnings as path (path)}
            {const key = $derived(path.split('/')[1] ?? '')}
            <li>
              <strong>{label(key)}</strong> <code>{path}</code><br />
              {key === 'shortcuts' ? t('invalidBinding') : t('invalidSetting')}
            </li>
          {/each}
        </ul>
        <p>{t('recoveryBackup')}</p>
      {/if}
      {#if info.problem === 'unavailable'}
        <p>{t('unavailableSettings')}</p>
      {:else if info.problem}
        <p>
          {info.problem === 'unsupported'
            ? t('unsupportedVersion')
            : t('damagedSettings')}
        </p>
        <p>{t('recoveryDefaults')}</p>
        <label>
          <input
            type="checkbox"
            bind:checked={confirm}
            disabled={recovery.busy}
          />{t('confirmReset')}
        </label>
        <button
          type="button"
          disabled={disabled || recovery.busy || !confirm}
          onclick={() => void recovery.apply([])}
        >
          {t('resetSettings')}
        </button>
      {:else if info.conflicts.length}
        <p>
          {info.newBeta
            ? t('nextBetaHelp', { version: info.source })
            : t('betaHelp', { version: info.source })}
        </p>
        {#each info.conflicts as [field, stable, beta] (field)}
          <label>
            {label(field)}
            <select bind:value={choices[field]} disabled={recovery.busy}>
              <option value={undefined}>{t('chooseVersion')}</option>
              <option value="stable">{t('stableSettings')}</option>
              <option value="beta">{t('betaSettings')}</option>
            </select>
          </label>
          <details>
            <summary>{t('compareSaved', { field: label(field) })}</summary>
            <strong>{t('stableSettings')}</strong>
            <pre>{stable}</pre>
            <strong>{t('betaSettings')}</strong>
            <pre>{beta}</pre>
          </details>
        {/each}
        <button
          type="button"
          disabled={disabled ||
            recovery.busy ||
            !info.conflicts.every(([key]) => choices[key])}
          onclick={() =>
            void recovery.apply(
              info.conflicts
                .filter(([key]) => choices[key] === 'beta')
                .map(([key]) => key),
            )}
        >
          {t('mergeSettings')}
        </button>
      {/if}
    {/if}
  {/if}
</div>

<style>
  [data-recovery] {
    overflow-wrap: anywhere;
    max-width: 65ch;
  }
  details {
    margin-bottom: 0.8rem;
  }
  summary {
    cursor: pointer;
  }
  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    max-height: 12rem;
    overflow: auto;
  }
  h3 {
    margin-top: 0;
  }
  p,
  li {
    line-height: 1.45;
    margin-block: 0.65rem;
  }
  label {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.6rem;
    margin-block: 0.8rem;
  }
  select {
    margin-inline-start: auto;
    max-width: 100%;
  }
  button {
    max-width: 100%;
    white-space: normal;
  }
  code {
    color: var(--text-muted);
  }
  [role='alert'] {
    color: var(--err);
  }
</style>
