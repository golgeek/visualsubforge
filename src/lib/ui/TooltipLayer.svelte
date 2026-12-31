<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import Kbd from './Kbd.svelte';
  import type { Tooltips } from './tooltips.svelte';
  import {
    unavailable,
    type ActionContext,
  } from '../workspace/action-registry';
  let { owner, context }: { owner: Tooltips; context: ActionContext } =
    $props();
  let height = $state(0);
</script>

{#if owner.content}
  {const description = $derived(owner.description(owner.content.id))}
  {const reason = $derived(
    unavailable(owner.content.id, context, interfaceText()),
  )}
  <div
    role="tooltip"
    id="workspace-tooltip"
    style:left={`${owner.content.x}px`}
    bind:offsetHeight={height}
    style:top={`min(${owner.content.y}px, calc(100dvh - ${height + 8}px))`}
  >
    <span>
      {interfaceText().getFixedT(
        null,
        'actions',
      )(owner.content.id)}{#if reason}<br />{reason}{/if}
    </span><Kbd shortcut={description.shortcut} />
  </div>
{/if}

<style>
  div {
    position: fixed;
    z-index: 100;
    pointer-events: none;
    display: flex;
    gap: 12px;
    max-width: 264px;
    flex-wrap: wrap;
    overflow-wrap: anywhere;
    row-gap: 2px;
    padding: 7px 10px;
    color: var(--text);
    background: var(--surface-raised);
    border: 1px solid var(--line);
    border-radius: var(--radius-sm);
    font-size: 12px;
    box-shadow: var(--shadow-pop);
  }
</style>
