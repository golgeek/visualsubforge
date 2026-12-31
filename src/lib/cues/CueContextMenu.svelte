<script lang="ts">
  import type { CueMenuItem } from './cue-menu.svelte';
  import { interfaceText } from '../i18n/interface.svelte';
  import { onMount } from 'svelte';
  let {
    x,
    y,
    items,
    scope,
    onchoose,
    onclose,
  }: {
    x: number;
    y: number;
    scope: { summary: string; numbers: string } | null;
    items: CueMenuItem[];
    onchoose: (id: string) => void;
    onclose: () => void;
  } = $props();
  const menuId = $props.id();
  // Measure the possible labels in the current font and locale, in the same
  // grid cell as the live item. A late scene lookup must not move the target.
  const markerSizes = $derived.by(() => {
    const t = interfaceText().getFixedT(null, 'cueMenu');
    const at = { time: '00:00:00.000' };
    return {
      addMarker: [
        { label: t('add'), reason: t('locating') },
        { label: t('add'), reason: t('markerFailed') },
        { label: t('addAt', at) },
        { label: t('addEstimate', at) },
      ],
      removeMarker: [
        { label: t('remove'), reason: t('locating') },
        { label: t('remove'), reason: t('markerFailed') },
        { label: t('remove'), reason: t('noMarker') },
        { label: t('manual', at) },
        { label: t('detected', at) },
        { label: t('manualEstimate', at) },
        { label: t('detectedEstimate', at) },
      ],
    };
  });
  let menu: HTMLDivElement;
  let left = $state(0),
    top = $state(0);
  onMount(() => {
    function place() {
      const bounds = menu.getBoundingClientRect();
      left = Math.max(8, Math.min(x, innerWidth - bounds.width - 8));
      top = Math.max(8, Math.min(y, innerHeight - bounds.height - 8));
    }
    place();
    const geometry = new ResizeObserver(place);
    geometry.observe(menu);
    (menu.querySelector<HTMLButtonElement>('button:enabled') ?? menu).focus();
    return () => geometry.disconnect();
  });
  function key(event: KeyboardEvent) {
    const buttons = [
      ...menu.querySelectorAll<HTMLButtonElement>('button:enabled'),
    ];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      event.stopPropagation();
      if (buttons.length) {
        const next =
          event.key === 'ArrowDown' ? index + 1 : (index < 0 ? 0 : index) - 1;
        buttons[(next + buttons.length) % buttons.length]?.focus();
      }
    } else if (['Escape', 'Tab'].includes(event.key)) {
      event.preventDefault();
      event.stopPropagation();
      onclose();
    }
  }
</script>

<svelte:window
  onpointerdown={(e) => {
    if (!menu.contains(e.target as Node)) onclose();
  }}
  onblur={onclose}
  onresize={onclose}
/>
<div
  bind:this={menu}
  class="cue-menu"
  role="menu"
  tabindex="-1"
  aria-label={interfaceText().t('cueMenu:title')}
  style:left={`${left}px`}
  style:top={`${top}px`}
  onkeydown={key}
  oncontextmenu={(e) => e.preventDefault()}
>
  {#if scope}
    <div class="scope" id={menuId + '-scope'}>
      <strong>{scope.summary}</strong>
      <span>({scope.numbers})</span>
    </div>
  {/if}
  {#each items as item (item.id)}
    <button
      role="menuitem"
      aria-label={item.label}
      title={item.detail || undefined}
      disabled={!!item.reason}
      aria-describedby={[
        scope && ['mergeRun', 'mergeAsDialog', 'deleteMany'].includes(item.id)
          ? menuId + '-scope'
          : null,
        item.reason ? menuId + '-' + item.id : null,
      ]
        .filter(Boolean)
        .join(' ') || undefined}
      onclick={() => onchoose(item.id)}
    >
      <span>
        {item.label}
        {#if item.reason}<small id={menuId + '-' + item.id}>
            {item.reason}
          </small>{/if}
      </span>
      {#if item.id === 'addMarker' || item.id === 'removeMarker'}
        {#each markerSizes[item.id] as sample (sample)}
          <span class="measure" aria-hidden="true" data-label={sample.label}>
            {#if sample.reason}<small data-label={sample.reason}></small>{/if}
          </span>
        {/each}
      {/if}
    </button>
  {/each}
</div>

<style>
  .cue-menu {
    position: fixed;
    z-index: 100;
    min-width: 210px;
    max-width: min(32em, 100vw - 16px);
    max-height: calc(100vh - 16px);
    overflow: auto;
    padding: 5px;
    border: 1px solid var(--line-strong);
    border-radius: 7px;
    background: var(--surface-raised);
    box-shadow: var(--shadow-pop);
  }
  .scope {
    padding: 6px 12px;
    border-bottom: 1px solid var(--line-strong);
    font-size: 12px;
    max-width: 36ch;
    max-height: 6em;
    overflow: auto;
  }
  .scope strong {
    color: var(--warn);
  }
  button {
    display: grid;
    width: 100%;
    text-align: start;
    white-space: normal;
    overflow-wrap: anywhere;
    background: transparent;
    border: 0;
    padding: 9px 12px;
    color: var(--text);
    cursor: pointer;
    border-radius: 3px;
  }
  /* A disabled action still needs a readable explanation. */
  button:disabled {
    opacity: 1;
    color: var(--text-muted);
  }
  button > span {
    grid-area: 1/1;
    min-width: 0;
  }
  .measure {
    visibility: hidden;
    pointer-events: none;
  }
  [data-label]::before {
    content: attr(data-label);
  }
  small {
    display: block;
  }
  button:enabled:hover,
  button:focus-visible {
    background: var(--surface-hover);
    outline: 1px solid var(--focus);
  }
</style>
