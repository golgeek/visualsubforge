<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import type { WorkspaceAction } from '../client';

  let {
    disabled,
    ass,
    cue,
    canPlace,
    cues,
    run,
  }: {
    disabled: boolean;
    ass: boolean;
    cue: boolean;
    canPlace: boolean;
    cues: boolean;
    run: (item: WorkspaceAction) => void;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'editor'));
  const styles = $derived(interfaceText().getFixedT(null, 'styles'));
  let trigger: HTMLButtonElement;
  let menu: HTMLDivElement;
  let expanded = $state(false);

  function close(restore = true) {
    if (menu.matches(':popover-open')) menu.hidePopover();
    if (restore) trigger.focus({ preventScroll: true });
  }
  function choose(action: WorkspaceAction) {
    close();
    if (!disabled) run(action);
  }
  function navigate(key: string) {
    if (disabled) return;
    const wasOpen = menu.matches(':popover-open');
    if (!wasOpen) {
      menu.showPopover();
      const bounds = trigger.getBoundingClientRect();
      const height = menu.offsetHeight;
      menu.style.left =
        Math.max(4, Math.min(bounds.left, innerWidth - menu.offsetWidth - 4)) +
        'px';
      menu.style.top =
        Math.max(
          4,
          bounds.bottom + height + 4 <= innerHeight
            ? bounds.bottom
            : bounds.top - height,
        ) + 'px';
    }
    const items = [
      ...menu.querySelectorAll<HTMLButtonElement>('button:enabled'),
    ];
    const current = items.findIndex((b) => b === document.activeElement);
    const count = items.length;
    let index = 0;
    if (key === 'End' || (key === 'ArrowUp' && !wasOpen)) index = count - 1;
    else if (key === 'ArrowUp') index = (current + count - 1) % count;
    else if (key === 'ArrowDown') index = (current + 1) % count;
    else if (key.length === 1) {
      const ordered = items
        .slice(current + 1)
        .concat(items.slice(0, current + 1));
      const match = ordered.find((b) =>
        b.textContent
          .trim()
          .toLocaleLowerCase()
          .startsWith(key.toLocaleLowerCase()),
      );
      index = match ? items.indexOf(match) : Math.max(0, current);
    }
    items[index]?.focus({ preventScroll: true });
    items[index]?.scrollIntoView({ block: 'nearest' });
  }
  function keydown(event: KeyboardEvent) {
    if (event.isComposing || event.altKey || event.metaKey || event.ctrlKey)
      return;
    const key = event.key;
    if (key === 'Tab') {
      if (menu.matches(':popover-open')) close();
      return;
    }
    event.stopPropagation();
    if (key === 'Enter' || key === ' ') return;
    if (key === 'Escape') close();
    else if (
      ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key) ||
      key.length === 1
    )
      navigate(key);
    else return;
    event.preventDefault();
  }
</script>

<button
  type="button"
  class="tools"
  {disabled}
  aria-label={t('subtitleTools')}
  aria-haspopup="menu"
  aria-expanded={expanded}
  bind:this={trigger}
  onkeydown={keydown}
  onclick={() => navigate('Home')}
>
  {t('tools')} ▾
</button>
<div
  bind:this={menu}
  class="tool-menu"
  popover="auto"
  role="menu"
  tabindex="-1"
  aria-label={t('subtitleTools')}
  ontoggle={() => (expanded = menu.matches(':popover-open'))}
  onkeydown={keydown}
>
  <button
    role="menuitem"
    tabindex="-1"
    value="place"
    disabled={!canPlace}
    onclick={() => choose('placeSubtitle')}
  >
    {styles('place')}
  </button>
  {#if ass}
    <button
      role="menuitem"
      tabindex="-1"
      value="motion"
      disabled={!cue}
      onclick={() => choose('editMotion')}
    >
      {styles('motionTitle')}
    </button>
    <button
      role="menuitem"
      tabindex="-1"
      value="lyrics"
      disabled={!cue}
      onclick={() => choose('editLyrics')}
    >
      {styles('lyricTitle')}
    </button>
    <button
      role="menuitem"
      tabindex="-1"
      value="block"
      onclick={() => choose('importSequence')}
    >
      {styles('blockTitle')}
    </button>
  {/if}
  <button
    role="menuitem"
    tabindex="-1"
    value="convert"
    onclick={() => choose('convertSubtitles')}
  >
    {t('export')}
  </button>
  <button
    role="menuitem"
    tabindex="-1"
    value="variants"
    disabled={!cues}
    onclick={() => choose('exportVariants')}
  >
    {interfaceText().t('conversion:releaseTitle')}
  </button>
</div>

<style>
  .tools {
    width: 7em;
    max-width: 100%;
    height: max(var(--control-height), 2.15em);
    padding-block: 0;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .tool-menu {
    margin: 0;
    position: fixed;
    inset: auto;
    padding: 4px;
    color: inherit;
    background: var(--surface-raised);
    border: 1px solid var(--line);
    border-radius: 6px;
    max-height: calc(100vh - 12px);
    max-width: calc(100vw - 12px);
    overflow: auto;
    box-sizing: border-box;
  }
  .tool-menu:popover-open {
    display: grid;
    gap: 2px;
  }
  .tool-menu button {
    text-align: left;
    justify-content: flex-start;
    white-space: normal;
  }
</style>
