<script lang="ts">
  import { onMount, untrack } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import type { TranslationSession } from './translation-session.svelte';

  let {
    choice,
    hasSourceLanguage,
  }: {
    choice: NonNullable<TranslationSession['encoding']>;
    hasSourceLanguage: boolean;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'translation'));
  let selected = $state(untrack(() => choice.current));
  let picker: HTMLSelectElement;
  const warningId = $props.id();
  const lines = $derived(
    choice.samples.find((s) => s.codec === selected)?.lines,
  );
  onMount(() => {
    picker.focus();
  });
</script>

<form
  aria-label={t('encodingReview')}
  onsubmit={(e) => {
    e.preventDefault();
    choice.answer(selected);
  }}
>
  <strong>
    {t(choice.guessed ? 'guessed' : 'encodingLabel', {
      codec: choice.current.toUpperCase(),
    })}
  </strong>
  <div>{t('encodingHint')}</div>
  {#if hasSourceLanguage}
    <div id={warningId}>{t('sourceReset')}</div>
  {/if}
  <select
    aria-describedby={hasSourceLanguage ? warningId : undefined}
    bind:this={picker}
    aria-label={t('encodingReview')}
    bind:value={selected}
  >
    {#each choice.samples as sample (sample.codec)}
      <option value={sample.codec}>{sample.codec.toUpperCase()}</option>
    {/each}
  </select>
  <pre>{lines?.join('\n')}</pre>
  <div class="actions">
    <button type="button" onclick={() => choice.answer(null)}>
      {interfaceText().t('workspace:cancel')}
    </button>
    <button type="submit" class="primary" disabled={!lines}>
      {t('encodingApply')}
    </button>
  </div>
</form>

<style>
  form {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 6px;
    flex: none;
  }
  pre {
    margin: 0;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    overflow: auto;
    block-size: 5lh;
    font: inherit;
    background: var(--surface-base);
    padding: 4px;
  }
  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
  }
  button {
    white-space: normal;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
</style>
