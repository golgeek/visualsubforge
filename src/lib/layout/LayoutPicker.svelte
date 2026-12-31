<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { onMount } from 'svelte';
  import { layoutPresets, type LayoutPreset } from './layout-presets';
  let {
    active,
    onselect,
    onclose,
  }: {
    active: LayoutPreset;
    onselect: (preset: LayoutPreset) => Promise<void>;
    onclose: () => Promise<void>;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'layout'));
  let dialog: HTMLDialogElement;
  let pending = $state(false);
  onMount(() => dialog.showModal());
</script>

<dialog
  bind:this={dialog}
  aria-label={t('picker')}
  oncancel={(event) => {
    event.preventDefault();
    if (!pending) void onclose();
  }}
>
  <h2>{t('picker')}</h2>
  <p>{t('rememberSizes')}</p>
  <div class="presets">
    {#each Object.entries(layoutPresets) as [id, preset] (id)}
      <button
        disabled={pending}
        aria-pressed={active === id}
        onclick={async () => {
          pending = true;
          await onselect(id as LayoutPreset);
        }}
      >
        {interfaceText().t(`actions:${preset.action}`)}
      </button>
    {/each}
  </div>
  <button disabled={pending} onclick={() => void onclose()}>
    {interfaceText().t('workspace:cancel')}
  </button>
</dialog>

<style>
  dialog {
    width: min(420px, calc(100vw - 32px));
    max-height: calc(100dvh - 32px);
    overflow: auto;
    overflow-wrap: anywhere;
    padding: 20px;
    border: 1px solid var(--line);
    border-radius: var(--radius-lg);
    background: var(--surface-panel);
    color: var(--text);
  }
  dialog::backdrop {
    background: var(--scrim);
  }
  h2 {
    margin: 0 0 8px;
    font-size: 18px;
  }
  p {
    color: var(--text-muted);
  }
  .presets {
    display: grid;
    gap: 6px;
    margin: 16px 0;
  }
  button {
    white-space: normal;
    max-width: 100%;
    overflow-wrap: anywhere;
  }
  .presets button {
    text-align: left;
    padding: 10px;
  }
  button[aria-pressed='true'] {
    border-color: var(--accent);
    background: var(--selection);
  }
</style>
