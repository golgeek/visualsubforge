<script lang="ts">
  import { fromAction } from 'svelte/attachments';
  import { interfaceText } from '../i18n/interface.svelte';
  import {
    matchesPluginAction,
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
  import { politeStatus, settledStatus } from '../ui/polite-status';
  import {
    actionsFor,
    platformKey,
    unavailable,
    type ActionId,
    type ActionContext,
    type ActionGroup,
  } from './action-registry';
  import {
    windowPlatform,
    type Cue,
    type ShortcutPreferences,
  } from '../client';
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
  const t = $derived(interfaceText().getFixedT(null, 'shortcuts'));
  let dialog: HTMLDialogElement;
  let input: HTMLInputElement;
  let results: HTMLDivElement;
  let query = $state('');
  let highlighted = $state('');
  let pending = $state(false);
  const mac = windowPlatform() === 'macos';
  // During typing, NVDA may repeat a live result and VoiceOver may miss it.
  // Show it immediately but report it outside the list after a quiet period.
  const deferSearch = mac || windowPlatform() === 'windows';
  let announcement = $state('');
  function searchStatus(node: HTMLElement, message: string) {
    return deferSearch
      ? settledStatus(node, message, (value) => {
          announcement = value;
        })
      : politeStatus(node, message);
  }
  const menu = $derived(interfaceText().getFixedT(null, 'menus'));
  const palette = $derived(mode === 'commands');
  const search = $derived(query.trim().toLowerCase());
  const actions = $derived(
    actionsFor(interfaceText(), shortcuts).filter(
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
      : pluginActions.filter((item) => matchesPluginAction(item, query)),
  );
  const pluginId = (item: PluginAction) =>
    'palette-plugin-' + pluginActions.indexOf(item);
  const matches = $derived(palette ? matchingCues(cues, search) : []);
  const empty = $derived(
    !filtered.length && !matches.length && !registered.length,
  );
  const actionId = (id: ActionId) => 'palette-action-' + id;
  const cueId = (id: number) => 'palette-cue-' + id;
  const current = $derived.by(() => {
    if (!palette) return;
    // Never let an unavailable match silently run a different command.
    const action = highlighted
      ? filtered.find((item) => actionId(item.id) === highlighted)
      : filtered[0];
    if (action)
      return unavailable(action.id, context, interfaceText())
        ? undefined
        : actionId(action.id);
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
      ? t('sheet')
      : mode === 'actionMenu'
        ? group
          ? menu(group)
          : t('commands')
        : t('palette'),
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
  class={{ 'group-menu': !!group, palette }}
  aria-labelledby="action-browser-title"
  onkeydown={keydown}
  oncancel={(event) => {
    event.preventDefault();
    void run(onclose);
  }}
>
  <header>
    <h2 id="action-browser-title">{title}</h2>
    {#if shortcuts && mode === 'shortcuts'}<span>
        {t(shortcuts.preset)}
      </span>{/if}
    <button
      disabled={pending}
      aria-describedby="action-empty"
      onclick={() => void run(onclose)}
    >
      {t('close')}
    </button>
  </header>
  <!-- The live region announces the empty result. Also using it as the
       focused field's description makes NVDA repeat the same notice. -->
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
    aria-label={mode === 'shortcuts' ? t('search') : t('searchAll')}
    placeholder={mode === 'commands' ? t('hint') : t('searchActions')}
  />
  {#if palette}
    <div class="hints" id="palette-hints">
      <span><kbd>↑↓</kbd> {t('selectHint')}</span>
      <span><kbd>Enter</kbd> {t('runHint')}</span>
      <span><kbd>#12</kbd> {t('jumpHint')}</span>
      <span><kbd>text:</kbd> {t('textHint')}</span>
    </div>
  {/if}
  <div class="results" id="action-results" bind:this={results}>
    {#each groups as { name, items } (name)}
      <h3>{name === 'Commands' ? t('commands') : menu(name as ActionGroup)}</h3>
      {#each items as action (action.id)}
        {const reason = $derived(
          unavailable(action.id, context, interfaceText()),
        )}
        {const shortcut = $derived(
          mac ? (action.macShortcut ?? action.shortcut) : action.shortcut,
        )}
        {#if mode === 'shortcuts'}
          <div
            class="shortcut-row"
            data-action={action.id}
            aria-pressed={context.checks?.[action.id]}
          >
            <span>{action.label}</span><span class="bindings">
              {#if shortcuts}
                {#each shortcuts.bindings.filter((binding) => binding.action === action.id && platformKey(binding, mac)) as binding (binding.mode)}
                  <span>
                    <small>{t(binding.mode)}</small><Kbd
                      shortcut={platformKey(binding, mac)}
                    />
                  </span>
                {:else}<small>{t('unassigned')}</small>{/each}
              {:else}
                <Kbd {shortcut} />
                {#each action.alternateShortcuts as alternative (alternative)}<Kbd
                    shortcut={alternative}
                  />{/each}
                {#if !shortcut && !action.alternateShortcuts.length}<small>
                    {t('unassigned')}
                  </small>{/if}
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
          >
            <span>
              {#if context.checks?.[action.id]}<span
                  class="check"
                  aria-hidden="true"
                >
                  ✓
                </span>{/if}{action.id === 'saveProjectAs' &&
              !context.projectAttached
                ? interfaceText().t('workspace:createProject')
                : action.label}
              {#if palette && action.id === 'save'}
                <small>{t('saveHint')}</small>
              {:else if palette && action.id === 'saveAs'}
                <small>{t('saveAsHint')}</small>
              {:else if palette && action.id === 'convertSubtitles'}
                <small>{t('exportHint')}</small>
              {:else if palette && action.id === 'shiftCues'}
                <small>{t('shiftHint')}</small>
              {:else if palette && action.id === 'resync'}
                <small>{t('resyncHint')}</small>
              {/if}
              {#if reason}<small>{reason}</small>{/if}
            </span><Kbd {shortcut} />
          </button>
        {/if}
      {/each}
    {/each}
    {#if registered.length}
      <h3>{t('plugins')}</h3>
      {#each registered as item (item)}
        {const shortcut = $derived(
          shortcuts && !pluginConflict(item.key, item, pluginActions, shortcuts)
            ? item.key
            : '',
        )}
        {#if mode === 'shortcuts'}
          <div class="shortcut-row">
            <span>{item.label}<small>{item.source}</small></span><span>
              {#if shortcut}<Kbd {shortcut} />{:else}<small>
                  {t('unassigned')}
                </small>{/if}
            </span>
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
            <span>
              {item.label}<small title={item.plugin.path}>
                {item.source} · {context.document
                  ? t('preview')
                  : interfaceText().t('availability:subtitles')}
              </small>
            </span>
            <Kbd {shortcut} />
          </button>
        {/if}
      {/each}
    {/if}
    {#if matches.length}
      <h3>
        {search.startsWith('#')
          ? t('cue')
          : matches.length === cueResultLimit
            ? t('firstMatches', { limit: cueResultLimit })
            : t('matches', { count: matches.length })}
      </h3>
      {#each matches as { cue, number } (cue.id)}
        {const id = $derived(cueId(cue.id))}
        <button
          data-result
          {id}
          aria-current={current === id ? 'true' : undefined}
          onfocus={highlight}
          onpointermove={highlight}
          disabled={pending}
          onclick={() => void run(() => oncue(cue.id))}
        >
          <span>#{number} · {cue.text}</span>
        </button>
      {/each}
    {/if}
    <!-- Mount the live region before a search can leave the list empty. -->
    <p
      id="action-empty"
      aria-live={deferSearch ? undefined : 'polite'}
      aria-atomic={deferSearch ? undefined : true}
      {@attach fromAction(searchStatus, () => (empty ? t('empty') : ''))}
    >
      {empty ? t('empty') : ''}
    </p>
  </div>
  {#if deferSearch}
    <span class="sr-only" aria-live="polite" aria-atomic="true">
      {announcement}
    </span>
  {/if}
  {#if mode === 'shortcuts'}<p class="note">
      {t('note')}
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
  header,
  .shortcut-row {
    flex-wrap: wrap;
    row-gap: 6px;
    overflow-wrap: anywhere;
  }
  .shortcut-row > span,
  .bindings > span {
    min-width: 0;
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
    max-height: min(460px, max(120px, calc(100dvh - 240px)));
    overflow: auto;
    margin-top: 12px;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip-path: inset(50%);
  }
  #action-empty:empty {
    margin: 0;
  }
  h3 {
    font-size: 11px;
    color: var(--text-muted);
    text-transform: uppercase;
    margin: 14px 8px 4px;
  }
  .results button {
    white-space: normal;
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
  .check {
    color: var(--accent);
    margin-inline-end: 6px;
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
  @media (max-height: 480px) {
    dialog {
      padding: 8px;
      max-height: calc(100dvh - 20px);
    }
    header {
      margin-bottom: 6px;
    }
    .results {
      margin-top: 4px;
      max-height: none;
      overflow: visible;
    }
    h3 {
      margin-top: 6px;
    }
    header,
    .shortcut-row,
    .results button {
      column-gap: 8px;
    }
  }
  .note {
    color: var(--text-muted);
    font-size: 12px;
    margin-bottom: 0;
  }
</style>
