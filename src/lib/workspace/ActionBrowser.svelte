<script lang="ts">
  import {
    pluginConflict,
    type PluginAction,
  } from '../authoring/plugin-actions';
  import { onMount } from 'svelte';
  import {
    cueResultLimit,
    matchingActions,
    matchingCues,
  } from './command-search';
  import Kbd from '../ui/Kbd.svelte';
  import { shortcutModes, presetNames } from './shortcut-settings';
  import {
    actionsFor,
    platformKey,
    unavailable,
    type ActionId,
    type ActionContext,
    type ActionGroup,
  } from './action-registry';
  import type { Cue, ShortcutPreferences } from '../client';
  let {
    mode,
    group = null,
    shortcuts,
    context,
    cues,
    onaction,
    pluginActions = [],
    onplugin,
    oncue,
    onclose,
  }: {
    mode: 'commands' | 'shortcuts' | 'actionMenu';
    group?: ActionGroup | null;
    shortcuts?: ShortcutPreferences;
    context: ActionContext;
    cues: Cue[];
    pluginActions?: PluginAction[];
    onplugin?: (action: PluginAction) => Promise<void>;
    onaction: (id: ActionId) => Promise<void>;
    oncue: (id: number) => Promise<void>;
    onclose: () => Promise<void>;
  } = $props();
  let dialog: HTMLDialogElement;
  let input: HTMLInputElement;
  let results: HTMLDivElement;
  let query = $state('');
  let highlighted = $state('');
  let pending = $state(false);
  const mac = navigator.platform.startsWith('Mac');
  const palette = $derived(mode === 'commands');
  const search = $derived(query.trim().toLowerCase());
  const actions = $derived(
    actionsFor(shortcuts).filter(
      (action) =>
        (!group || action.group === group) &&
        (action.id !== 'saveProject' ||
          (mode === 'shortcuts' && !!action.shortcut)),
    ),
  );
  const filtered = $derived(
    palette && (search.startsWith('#') || search.startsWith('text:'))
      ? []
      : matchingActions(actions, search, palette),
  );
  const groups = $derived.by(() => {
    if (palette && search)
      return filtered.length ? [{ name: 'Commands', items: filtered }] : [];
    return [...new Set(filtered.map((action) => action.group))].map((name) => ({
      name,
      items: filtered.filter((action) => action.group === name),
    }));
  });
  const registered = $derived(
    mode === 'actionMenu' ||
      search.startsWith('#') ||
      search.startsWith('text:')
      ? []
      : pluginActions.filter((item) =>
          [item.label, item.source].some((text) =>
            text.toLowerCase().includes(search),
          ),
        ),
  );
  const pluginId = (item: PluginAction) =>
    'palette-plugin-' + pluginActions.indexOf(item);
  const matches = $derived(palette ? matchingCues(cues, search) : []);
  const actionId = (id: ActionId) => 'palette-action-' + id;
  const cueId = (id: number) => 'palette-cue-' + id;
  const current = $derived.by(() => {
    if (!palette) return;
    // Never let an unavailable match silently run a different command.
    const action = highlighted
      ? filtered.find((item) => actionId(item.id) === highlighted)
      : filtered[0];
    if (action)
      return unavailable(action.id, context) ? undefined : actionId(action.id);
    const plugin = highlighted
      ? registered.find((item) => pluginId(item) === highlighted)
      : registered[0];
    if (plugin) return context.document ? pluginId(plugin) : undefined;
    const match = highlighted
      ? matches.find((item) => cueId(item.cue.id) === highlighted)
      : matches[0];
    if (match) return cueId(match.cue.id);
  });
  const title = $derived(
    mode === 'shortcuts'
      ? 'Keyboard shortcuts'
      : mode === 'actionMenu'
        ? (group ?? 'Commands')
        : 'Command palette',
  );
  async function run(operation: () => Promise<void>) {
    if (pending) return;
    pending = true;
    try {
      await operation();
    } finally {
      pending = false;
    }
  }
  function highlight(event: PointerEvent | FocusEvent) {
    if (!palette) return;
    const button = event.currentTarget as HTMLButtonElement;
    if (button.disabled) return;
    if (event.type === 'pointermove' && document.activeElement !== input)
      return;
    highlighted = button.id;
  }
  function keydown(event: KeyboardEvent) {
    if (
      event.isComposing ||
      (event.key !== 'ArrowDown' &&
        event.key !== 'ArrowUp' &&
        event.key !== 'Enter')
    )
      return;
    const buttons = [
      ...results.querySelectorAll<HTMLButtonElement>('[data-result]:enabled'),
    ];
    if (!buttons.length) return;
    const fromSearch = document.activeElement === input;
    const index = buttons.findIndex((button) =>
      fromSearch ? button.id === current : button === document.activeElement,
    );
    if (event.key === 'Enter') {
      if (!fromSearch) return;
      event.preventDefault();
      buttons[palette ? index : 0]?.click();
    } else {
      event.preventDefault();
      const next =
        event.key === 'ArrowDown' ? index + 1 : Math.max(0, index) - 1;
      const button = buttons[(next + buttons.length) % buttons.length]!;
      if (palette && fromSearch) {
        highlighted = button.id;
        button.scrollIntoView({ block: 'nearest' });
      } else button.focus();
    }
  }
  onMount(() => {
    dialog.showModal();
    input.focus();
  });
</script>

<dialog
  bind:this={dialog}
  class:group-menu={!!group}
  class:palette
  aria-labelledby="action-browser-title"
  onkeydown={keydown}
  oncancel={(event) => {
    event.preventDefault();
    void run(onclose);
  }}
>
  <header>
    <h2 id="action-browser-title">{title}</h2>
    {#if shortcuts && mode === 'shortcuts'}<span
        >{presetNames[shortcuts.preset]}</span
      >{/if}
    <button disabled={pending} onclick={() => void run(onclose)}>Close</button>
  </header>
  <input
    autocomplete="off"
    autocorrect="off"
    autocapitalize="off"
    spellcheck="false"
    bind:this={input}
    bind:value={query}
    oninput={() => {
      highlighted = '';
      results.scrollTop = 0;
    }}
    aria-controls="action-results"
    aria-activedescendant={current}
    aria-describedby={palette ? 'palette-hints' : undefined}
    aria-label={mode === 'shortcuts'
      ? 'Search shortcuts'
      : 'Search actions or cues'}
    placeholder={mode === 'commands'
      ? 'Search actions, cue text, or #21'
      : 'Search actions'}
  />
  {#if palette}
    <div class="hints" id="palette-hints">
      <span><kbd>↑↓</kbd> Select</span>
      <span><kbd>Enter</kbd> Run</span>
      <span><kbd>#12</kbd> Jump to cue</span>
      <span><kbd>text:</kbd> Dialogue only</span>
    </div>
  {/if}
  <div class="results" id="action-results" bind:this={results}>
    {#each groups as { name, items } (name)}
      <h3>{name}</h3>
      {#each items as action (action.id)}
        {@const reason = unavailable(action.id, context)}
        {@const shortcut = mac
          ? (action.macShortcut ?? action.shortcut)
          : action.shortcut}
        {#if mode === 'shortcuts'}
          <div
            class="shortcut-row"
            data-action={action.id}
            aria-pressed={context.checks?.[action.id]}
          >
            <span>{action.label}</span><span class="bindings">
              {#if shortcuts}
                {#each shortcuts.bindings.filter((binding) => binding.action === action.id && platformKey(binding, mac)) as binding (binding.mode)}
                  <span
                    ><small
                      >{shortcutModes.find((mode) => mode.id === binding.mode)
                        ?.label}</small
                    ><Kbd shortcut={platformKey(binding, mac)} /></span
                  >
                {:else}<small>Unassigned</small>{/each}
              {:else}
                <Kbd {shortcut} />
                {#each action.alternateShortcuts as alternative (alternative)}<Kbd
                    shortcut={alternative}
                  />{/each}
                {#if !shortcut && !action.alternateShortcuts.length}<small
                    >Unassigned</small
                  >{/if}
              {/if}
            </span>
          </div>
        {:else}
          <button
            data-result
            id={actionId(action.id)}
            aria-current={current === actionId(action.id) ? 'true' : undefined}
            onfocus={highlight}
            onpointermove={highlight}
            data-action={action.id}
            aria-pressed={context.checks?.[action.id]}
            disabled={pending || !!reason}
            onclick={() => void run(() => onaction(action.id))}
            ><span
              >{action.id === 'saveProjectAs' && !context.projectAttached
                ? 'Create Project…'
                : action.label}
              {#if palette && action.id === 'save'}
                <small>Save your workspace and edited subtitles</small>
              {:else if palette && action.id === 'saveAs'}
                <small>Change the working file and keep its format</small>
              {:else if palette && action.id === 'convertSubtitles'}
                <small>Review a copy in a different format</small>
              {:else if palette && action.id === 'shiftCues'}
                <small>Move cues by a fixed offset</small>
              {:else if palette && action.id === 'resync'}
                <small>Match scenes between two videos</small>
              {/if}
              {#if reason}<small>{reason}</small>{/if}</span
            ><Kbd {shortcut} /></button
          >
        {/if}
      {/each}
    {/each}
    {#if registered.length}
      <h3>VSS actions</h3>
      {#each registered as item (item)}
        {@const shortcut =
          shortcuts && !pluginConflict(item.key, item, pluginActions, shortcuts)
            ? item.key
            : ''}
        {#if mode === 'shortcuts'}
          <div class="shortcut-row">
            <span>{item.label}<small>{item.source}</small></span><span
              >{#if shortcut}<Kbd {shortcut} />{:else}<small>Unassigned</small
                >{/if}</span
            >
          </div>
        {:else}
          <button
            data-result
            id={pluginId(item)}
            aria-current={current === pluginId(item) ? 'true' : undefined}
            onfocus={highlight}
            onpointermove={highlight}
            disabled={pending || !context.document}
            onclick={() => void run(() => onplugin!(item))}
          >
            <span
              >{item.label}<small title={item.plugin.path}
                >{item.source} · {context.document
                  ? 'Preview'
                  : 'Open subtitles first'}</small
              ></span
            >
            <Kbd {shortcut} />
          </button>
        {/if}
      {/each}
    {/if}
    {#if matches.length}
      <h3>
        {#if search.startsWith('#')}Cue
        {:else if matches.length === cueResultLimit}Cue text · First {cueResultLimit}
          matches
        {:else}Cue text · {matches.length}
          {matches.length === 1 ? 'match' : 'matches'}
        {/if}
      </h3>
      {#each matches as { cue, number } (cue.id)}
        {@const id = cueId(cue.id)}
        <button
          data-result
          {id}
          aria-current={current === id ? 'true' : undefined}
          onfocus={highlight}
          onpointermove={highlight}
          disabled={pending}
          onclick={() => void run(() => oncue(cue.id))}
          ><span>#{number} · {cue.text}</span></button
        >
      {/each}
    {/if}
    {#if !filtered.length && !matches.length && !registered.length}<p>
        No matching actions or cues.
      </p>{/if}
  </div>
  {#if mode === 'shortcuts'}<p class="note">
      Plain keys in the list / waveform never replace ordinary text typing.
      Check focus modes in Settings → Shortcuts. Plain Space stays text in the
      editor. Hold Space during playback in Timing mode to create a cue. Native
      menu shortcuts and text-input history retain their platform behavior.
    </p>{/if}
</dialog>

<style>
  dialog {
    width: min(580px, calc(100vw - 40px));
    max-height: min(680px, calc(100vh - 48px));
    padding: 20px;
  }
  .palette {
    margin: max(24px, calc(50vh - 315px)) auto auto;
  }
  .hints {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    justify-content: space-between;
    margin-top: 8px;
    color: var(--text-muted);
    font-size: var(--font-size-sm);
  }
  .palette .results {
    margin-top: 0;
    scrollbar-gutter: stable;
    overflow-anchor: none;
  }
  .palette .results button {
    transition: none;
  }
  /* A stationary pointer can be over a different row after typing. */
  .palette .results button:not([aria-current]) {
    background: transparent;
  }
  .palette .results button[aria-current] {
    background: var(--accent-soft);
    box-shadow: inset 3px 0 var(--accent);
  }
  .palette .results button:disabled {
    color: var(--text-muted);
    opacity: 1;
  }
  .group-menu {
    margin: 44px auto 0 12px;
    width: min(420px, calc(100vw - 24px));
    max-height: calc(100vh - 60px);
  }
  header,
  .shortcut-row,
  .results button {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
  }
  header {
    margin-bottom: 14px;
  }
  h2 {
    margin: 0;
    font-size: 18px;
  }
  input {
    width: 100%;
  }
  .results {
    max-height: min(460px, calc(100vh - 240px));
    overflow: auto;
    margin-top: 12px;
  }
  h3 {
    font-size: 11px;
    color: var(--text-muted);
    text-transform: uppercase;
    margin: 14px 8px 4px;
  }
  .results button {
    width: 100%;
    text-align: left;
    border-color: transparent;
    background: transparent;
    padding: 9px 8px;
  }
  .results button span {
    min-width: 0;
    overflow-wrap: anywhere;
    white-space: normal;
  }
  dialog:not(.palette) .results button:hover:not(:disabled),
  .results button:focus-visible {
    background: var(--surface-hover);
  }
  small {
    display: block;
    color: var(--text-muted);
    font-size: 11px;
  }
  .shortcut-row {
    padding: 7px 8px;
  }
  .bindings {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }
  .note {
    color: var(--text-muted);
    font-size: 12px;
    margin-bottom: 0;
  }
</style>
