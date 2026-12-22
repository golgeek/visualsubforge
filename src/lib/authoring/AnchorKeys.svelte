<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { anchors } from './style-properties';

  let {
    disabled,
    onanchor,
  }: { disabled: boolean; onanchor: (n: number) => void } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'styles'));
  const storage = 'vsf.placement-keys.v1';
  const defaults = '123456789';
  function load() {
    try {
      const keys = localStorage.getItem(storage);
      if (keys && /^[A-Z0-9]{9}$/.test(keys) && new Set(keys).size === 9)
        return keys;
    } catch {
      /* Local preferences are optional. */
    }
    return defaults;
  }
  let open = $state(false);
  let keys = $state(load());
  function save(next: string) {
    keys = next;
    try {
      localStorage.setItem(storage, next);
    } catch {
      /* Keep the session preference. */
    }
  }
  function assign(index: number, key: string) {
    const previous = keys.indexOf(key);
    const next = [...keys];
    if (previous !== -1) next[previous] = keys[index]!;
    next[index] = key;
    save(next.join(''));
  }
  function press(event: KeyboardEvent) {
    if (
      disabled ||
      event.defaultPrevented ||
      event.isComposing ||
      event.altKey ||
      event.metaKey ||
      event.ctrlKey ||
      !(event.target instanceof HTMLElement) ||
      !event.target.closest('dialog[open]') ||
      event.target.closest(
        'input, textarea, select, [contenteditable], details',
      )
    )
      return;
    const key = /^(Digit|Numpad)\d$/.test(event.code)
      ? event.code.slice(-1)
      : event.key.toUpperCase();
    const index = keys.indexOf(key);
    if (key.length !== 1 || index < 0) return;
    event.preventDefault();
    event.stopPropagation();
    onanchor(index + 1);
  }
</script>

<svelte:window onkeydown={press} />
<details bind:open>
  <summary>{t('anchorKeys')}</summary>
  {#if open}
    <p>{t('anchorHint')}</p>
    {#each anchors as anchor (anchor.name)}
      <label
        >{t(anchor.name)}
        <select
          value={keys[anchor.ass - 1]}
          onchange={(e) => assign(anchor.ass - 1, e.currentTarget.value)}
        >
          {#each [...'1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ'] as key (key)}
            <option value={key}>{key}</option>
          {/each}
        </select>
      </label>
    {/each}
    <button type="button" onclick={() => save(defaults)}
      >{t('anchorReset')}</button
    >
  {/if}
</details>

<style>
  summary {
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  p {
    color: var(--text-muted);
  }
  label {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 4px;
    margin-block: 4px;
    overflow-wrap: anywhere;
  }
  select {
    min-width: 4em;
  }
</style>
