<script lang="ts">
  import { untrack } from 'svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import ReviewPrompt from './ReviewPrompt.svelte';
  import type {
    ReviewEncodingPrompt,
    ReviewEncodingAnswer,
  } from './review-session.svelte';
  let {
    prompt,
    onchoose,
  }: {
    prompt: ReviewEncodingPrompt;
    onchoose: (answer: ReviewEncodingAnswer) => void;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'exchange'));
  const label = $derived(
    t(prompt.side === 'original' ? 'originalEncoding' : 'revisedEncoding'),
  );
  let codec = $state(untrack(() => prompt.preview.codec));
  const sample = $derived(
    prompt.preview.samples.find((s) => s.codec === codec),
  );
</script>

<ReviewPrompt
  title={label}
  dismiss={t('cancel')}
  oncancel={() => onchoose(null)}
>
  <strong>{prompt.path.split(/[\\/]/u).at(-1)}</strong>
  <p>{t('encodingHint')}</p>
  <select aria-label={label} bind:value={codec}>
    {#each prompt.preview.samples as item (item.codec)}
      <option value={item.codec}>{item.codec.toUpperCase()}</option>
    {/each}
  </select>
  <pre>{sample?.lines.join('\n')}</pre>
  {#snippet actions()}
    <button
      disabled={!sample}
      onclick={() => onchoose({ codec, sha256: prompt.preview.sha256 })}
    >
      {interfaceText().t('translation:encodingApply')}
    </button>
  {/snippet}
</ReviewPrompt>

<style>
  pre {
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }
</style>
