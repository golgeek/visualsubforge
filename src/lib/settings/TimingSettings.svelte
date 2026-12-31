<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import type { TimingSettings } from '../timing/magnetic-timing';
  let {
    value,
    disabled,
    onchange,
    onimport,
    onexport,
  }: {
    value: TimingSettings;
    disabled: boolean;
    onchange: (value: TimingSettings) => void;
    onimport: () => void;
    onexport: () => void;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'snapping'));
  let error = $state('');
  $effect(() => {
    if (value) error = '';
  });
  function number(
    key: 'cueGapMs' | 'sceneBeforeMs' | 'sceneAfterMs' | 'snapDistancePx',
    event: Event,
  ) {
    const input = event.currentTarget as HTMLInputElement;
    error = '';
    if (input.validity.valid && Number.isInteger(input.valueAsNumber))
      onchange({ ...value, [key]: input.valueAsNumber });
    else {
      error = t('range', { min: input.min, max: input.max });
    }
  }
</script>

<section class="settings" aria-label={t('title')}>
  <h3>{t('title')}</h3>
  <fieldset
    data-snapping
    {disabled}
    oninput={() => {
      error = '';
    }}
  >
    <label>
      <input
        type="checkbox"
        checked={value.enabled}
        onchange={(e) =>
          onchange({ ...value, enabled: e.currentTarget.checked })}
      />
      {t('enabled')}
    </label>
    <label>
      <input
        type="checkbox"
        checked={value.snapCues}
        onchange={(e) =>
          onchange({ ...value, snapCues: e.currentTarget.checked })}
      />
      {t('gaps')}
    </label>
    <label>
      {t('between')}
      <input
        type="number"
        required
        min="0"
        max="10000"
        step="1"
        value={value.cueGapMs}
        onchange={(e) => number('cueGapMs', e)}
      />
    </label>
    <label>
      <input
        type="checkbox"
        checked={value.snapScenes}
        onchange={(e) =>
          onchange({ ...value, snapScenes: e.currentTarget.checked })}
      />
      {t('buffers')}
    </label>
    <label>
      {t('before')}
      <input
        type="number"
        required
        min="0"
        max="10000"
        step="1"
        value={value.sceneBeforeMs}
        onchange={(e) => number('sceneBeforeMs', e)}
      />
    </label>
    <label>
      {t('after')}
      <input
        type="number"
        required
        min="0"
        max="10000"
        step="1"
        value={value.sceneAfterMs}
        onchange={(e) => number('sceneAfterMs', e)}
      />
    </label>
    <label>
      {t('distance')}
      <input
        type="number"
        required
        min="1"
        max="32"
        step="1"
        value={value.snapDistancePx}
        onchange={(e) => number('snapDistancePx', e)}
      />
    </label>
    <button type="button" onclick={onimport}>{t('import')}</button>
    <button type="button" onclick={onexport}>{t('export')}</button>
  </fieldset>
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <p>{t('help')}</p>
</section>

<style>
  .error {
    color: var(--err);
  }
  .settings {
    font-size: 12px;
    padding: clamp(8px, 2vw, 16px);
    background: var(--surface-raised);
  }
  h3 {
    margin: 0 0 12px;
    font-size: 15px;
  }
  fieldset {
    border: 0;
    margin: 6px 0 0;
    padding: 0;
    display: grid;
    min-width: 0;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px 12px;
    align-items: center;
  }
  label:first-child,
  label:nth-child(4),
  label:nth-child(7) {
    grid-column: 1 / -1;
  }
  button {
    white-space: normal;
    overflow-wrap: anywhere;
  }
  @media (max-width: 800px) {
    fieldset {
      grid-template-columns: minmax(0, 1fr);
    }
  }
  @media (max-width: 560px) {
    label:has(input[type='number']) {
      flex-direction: column;
      align-items: flex-start;
    }
  }
  label {
    display: flex;
    gap: 5px;
    align-items: center;
  }
  input[type='number'] {
    flex: none;
    width: 7em;
    max-width: 100%;
  }
  p {
    margin: 6px 0;
    color: var(--text-muted);
  }
</style>
