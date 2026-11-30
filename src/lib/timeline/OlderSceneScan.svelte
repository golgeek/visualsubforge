<script lang="ts">
  import { getContext } from 'svelte';
  import { WorkspaceScenes } from './workspace-scenes.svelte';

  const scenes = getContext<WorkspaceScenes | undefined>(WorkspaceScenes);
</script>

{#if scenes?.sceneState.olderScan}
  <span>Older scan</span>
  <button
    disabled={!scenes.sceneState.canRescan}
    onclick={() => scenes.sceneControls?.rescan()}>Rescan</button
  >
{/if}
