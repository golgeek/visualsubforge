<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { anchors } from './style-properties';
  let {
    value,
    ssa = false,
    disabled = false,
    onchange,
  }: {
    value: number;
    ssa?: boolean;
    disabled?: boolean;
    onchange: (n: number) => void;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'styles'));
</script>

<div class="anchors" role="group" aria-label={t('field_alignment')}>
  {#each anchors as anchor, i (anchor.name)}
    {const code = $derived(ssa ? anchor.ssa : anchor.ass)}
    <button
      type="button"
      aria-label={t(anchor.name)}
      title={t(anchor.name) + ' · ' + code}
      {disabled}
      aria-pressed={value === code}
      onclick={() => onchange(code)}
      style:justify-items={['start', 'center', 'end'][i % 3]}
      style:align-items={['start', 'center', 'end'][Math.floor(i / 3)]}
    >
      <span></span>
    </button>
  {/each}
</div>

<style>
  .anchors {
    display: grid;
    grid-template-columns: repeat(3, 37px);
    gap: 3px;
  }
  button {
    display: grid;
    padding: 5px;
    height: 29px;
    min-width: 0;
  }
  span {
    width: 12px;
    height: 4px;
    background: currentColor;
    border-radius: 1px;
  }
  button[aria-pressed='true'] {
    color: var(--accent-ink);
    background: var(--accent);
    border-color: var(--accent);
  }
</style>
