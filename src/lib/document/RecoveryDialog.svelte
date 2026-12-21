<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { onMount } from 'svelte';
  import RecoveryCard from './RecoveryCard.svelte';
  import type { Recovery } from './recovery.svelte';
  import type { Workspace } from '../workspace/workspace.svelte';
  const t = $derived(interfaceText().getFixedT(null, 'recovery'));
  let {
    recovery,
    workspace,
    onclose,
    onchoose,
  }: {
    recovery: Recovery;
    workspace: Workspace;
    onclose: () => Promise<void>;
    onchoose: (id: string, copy: boolean) => Promise<void>;
  } = $props();
  let dialog: HTMLDialogElement;
  onMount(() => dialog.showModal());
</script>

<dialog
  bind:this={dialog}
  aria-label={t('label')}
  oncancel={(event) => {
    event.preventDefault();
    void onclose();
  }}
>
  <RecoveryCard
    {recovery}
    {workspace}
    {onchoose}
    disabled={recovery.active || !workspace.ready}
  />
  <button onclick={() => void onclose()}>{t('close')}</button>
</dialog>

<style>
  dialog {
    width: min(720px, calc(100vw - 32px));
    padding: 16px;
  }
  dialog[open] {
    display: grid;
    grid-template-rows: minmax(0, 1fr) auto;
    max-height: calc(100dvh - 24px);
  }
  @media (max-height: 450px) {
    dialog {
      padding: 8px;
    }
  }
  button {
    justify-self: start;
    margin-top: 12px;
    max-width: 100%;
    white-space: normal;
  }
</style>
