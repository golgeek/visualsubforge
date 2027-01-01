<script lang="ts">
  import { tick } from 'svelte';
  import type { TranslationLanguages } from '../client';
  import { interfaceText } from '../i18n/interface.svelte';

  let {
    disabled,
    languages,
    hasReference,
    draft = $bindable(),
    onapply,
  }: {
    disabled: boolean;
    languages: TranslationLanguages | undefined;
    hasReference: boolean;
    draft: TranslationLanguages | null;
    onapply: (value: TranslationLanguages) => Promise<void>;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'translation'));
  const keys = ['source', 'target'] as const;
  const fields = $derived(draft ?? languages ?? { source: null, target: null });
  let invalid = $state<keyof TranslationLanguages | null>(null);
  const alertId = $props.id();
  let submit: HTMLButtonElement;

  // Check syntax for immediate feedback. Only Rust normalizes and accepts tags.
  function valid(tag: string | null) {
    if (!tag) return true;
    if (tag.length > 63 || !/^[a-z]{2,3}(-[a-z0-9]{2,8})*$/i.test(tag))
      return false;
    try {
      return !!new Intl.Locale(tag);
    } catch {
      return false;
    }
  }

  async function apply(form: HTMLFormElement) {
    const value = {
      source: fields.source?.trim() || null,
      target: fields.target?.trim() || null,
    };
    for (const key of keys) {
      if (!valid(value[key])) {
        invalid = key;
        await tick();
        form.querySelector<HTMLInputElement>('[aria-invalid="true"]')?.focus();
        return;
      }
    }
    invalid = null;
    const before = document.activeElement;
    await onapply(value);
    await tick();
    // A workspace operation temporarily disables the submit button.
    if (
      form.isConnected &&
      (document.activeElement === document.body ||
        (document.activeElement === before && form.contains(before)))
    )
      submit.focus();
  }
</script>

<form
  aria-label={t('languages')}
  onsubmit={(event) => {
    event.preventDefault();
    void apply(event.currentTarget);
  }}
>
  <strong>{t('languages')}</strong>
  <p id={alertId + '-help'}>
    {t('languageHelp')}
    {t(hasReference ? 'sourceReset' : 'attachForSource')}
  </p>
  {#each keys as key (key)}
    {const label = $derived(
      key === 'source' ? t('sourceLanguage') : t('targetLanguage'),
    )}
    <label>
      {label}
      <input
        type="text"
        aria-label={label}
        placeholder={t('unset')}
        spellcheck="false"
        autocapitalize="none"
        autocomplete="off"
        disabled={disabled || (key === 'source' && !hasReference)}
        aria-invalid={invalid === key}
        aria-describedby={invalid === key ? alertId : alertId + '-help'}
        value={fields[key] ?? ''}
        oninput={(event) => {
          invalid = null;
          draft = { ...fields, [key]: event.currentTarget.value };
        }}
      />
    </label>
  {/each}
  {#if invalid}<p role="alert" id={alertId}>{t('invalidLanguage')}</p>{/if}
  <button {disabled} bind:this={submit}>{t('applyLanguages')}</button>
</form>

<style>
  form {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
    padding-block: 6px;
    flex: none;
  }
  label {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
  }
  @container (min-width: 28em) {
    form {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }
    strong,
    p,
    button {
      grid-column: 1 / -1;
    }
    label {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
    }
  }
  button,
  input {
    min-width: 0;
    max-width: 100%;
  }
  button {
    justify-self: start;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  p {
    margin: 0;
    font-size: var(--font-size-xs);
    color: var(--text-muted);
  }
  [role='alert'] {
    color: var(--err);
  }
</style>
