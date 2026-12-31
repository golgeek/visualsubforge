<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  const t = $derived(interfaceText().getFixedT(null, 'scenes'));
  import { getContext } from 'svelte';
  import { WorkspaceScenes } from './workspace-scenes.svelte';

  const scenes = getContext<WorkspaceScenes | undefined>(WorkspaceScenes);
</script>

{#if scenes?.sceneState.olderScan}
  <span>{t('older')}</span>
  <button
    disabled={!scenes.sceneState.canRescan}
    onclick={() => scenes.sceneControls?.rescan()}
  >
    {t('rescan')}
  </button>
{/if}
