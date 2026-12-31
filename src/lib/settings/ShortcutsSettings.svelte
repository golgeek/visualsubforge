<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { getContext } from 'svelte';
  import { PluginList } from '../authoring/plugin-batch.svelte';
  import {
    matchesPluginAction,
    pluginConflict,
    suggestedKey,
    type PluginAction,
  } from '../authoring/plugin-actions';
  const plugins = getContext<PluginList | undefined>(PluginList);
  import {
    actionsFor,
    matchingActions,
    platformKey,
    type ActionId,
  } from '../workspace/action-registry';
  import {
    shortcutModes,
    presetIds,
    shortcutPreset,
    shortcutFromEvent,
  } from '../workspace/shortcut-settings';
  import type { ShortcutPreferences, ShortcutMode } from '../client';
  let {
    value,
    disabled,
    onchange,
  }: {
    value: ShortcutPreferences;
    disabled: boolean;
    onchange: (value: ShortcutPreferences) => void;
  } = $props();
  const t = $derived(interfaceText().getFixedT(null, 'shortcuts'));
  let query = $state('');
  let recording = $state('');
  let recordError = $state('');
  const commands = $derived(actionsFor(interfaceText()));
  const filtered = $derived(matchingActions(commands, query));
  const registered = $derived(
    (plugins?.actions ?? []).filter((item) => matchesPluginAction(item, query)),
  );
  // Keep rejected edits beside the source row without moving other shortcuts.
  let rejected = $state.raw<{ item: PluginAction; reason: string }>();
  function conflict(key: string, item: PluginAction) {
    return pluginConflict(key, item, plugins!.actions, value, interfaceText());
  }
  function bindPlugin(item: PluginAction, key: string) {
    const reason = conflict(key, item);
    rejected = reason ? { item, reason } : undefined;
    if (reason) return;

    // Publish a new map so a previously absent key also refreshes registered actions.
    const shortcuts = { ...item.plugin.shortcuts, [item.id]: key };
    if (!key) delete shortcuts[item.id];
    item.plugin.shortcuts = shortcuts;
  }
  const binding = (action: ActionId, mode: ShortcutMode) => {
    const item = value.bindings.find(
      (item) => item.action === action && item.mode === mode,
    );
    return item ? platformKey(item) : '';
  };
  function change(action: ActionId, mode: ShortcutMode, key: string) {
    const bindings = value.bindings.filter(
      (item) => item.action !== action || item.mode !== mode,
    );
    bindings.push({ action, mode, key: key.trim() });
    onchange({ preset: 'custom', bindings });
  }
  function record(event: KeyboardEvent, action: ActionId, mode: ShortcutMode) {
    if (recording !== `${action}/${mode}`) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.isComposing || event.getModifierState('AltGraph')) {
      recordError = t('composing');
      recording = '';
      return;
    }
    const key = shortcutFromEvent(event);
    if (key) {
      change(action, mode, key);
      recording = '';
    }
  }
</script>

<section aria-labelledby="shortcuts-settings-title">
  <h3 id="shortcuts-settings-title">{t('title')}</h3>
  <div class="toolbar">
    <label>
      {t('preset')}
      <select
        aria-label={t('presetLabel')}
        title={t(value.preset)}
        {disabled}
        value={value.preset}
        onchange={(event) => {
          const preset = event.currentTarget.value;
          if (preset !== 'custom')
            onchange(
              shortcutPreset(
                preset as Exclude<ShortcutPreferences['preset'], 'custom'>,
              ),
            );
        }}
      >
        {#each presetIds as id (id)}
          {#if id !== 'custom' || value.preset === 'custom'}<option value={id}>
              {t(id)}
            </option>{/if}
        {/each}
      </select>
    </label>
    <input
      autocomplete="off"
      autocorrect="off"
      autocapitalize="off"
      spellcheck="false"
      aria-label={t('search')}
      type="search"
      placeholder={t('search')}
      bind:value={query}
    />
  </div>
  <p>
    {t('single')}
  </p>
  {#if value.preset === 'visualSubSyncClassic'}<p>
      {t('classic')}
    </p>{/if}
  <p>
    {t('instructions')}
  </p>
  {#if recordError}<p role="alert" class="error">{recordError}</p>{/if}
  <div class="bindings">
    {#if registered.length}
      <h3>{t('plugins')}</h3>
      <p>
        {t('pluginInstructions', { chord: 'CmdOrCtrl+Shift', keys: 'F2–F9' })}
      </p>
      {#each registered as item (JSON.stringify([item.source, item.id]))}
        {const suggestion = $derived(suggestedKey(item.suggestion))}
        {const issue = $derived(conflict(item.key, item))}
        {const suggestedConflict = $derived(conflict(suggestion, item))}
        <div class="binding-row plugin-row">
          <strong>
            {item.label}<small title={item.plugin.path}>{item.source}</small>
          </strong>
          <label>
            {t('pluginShortcut')}<span>
              <input
                aria-label={t('binding', {
                  action: item.label,
                  mode: item.source,
                })}
                value={item.key}
                placeholder={t('unassigned')}
                oninput={() => (rejected = undefined)}
                maxlength="48"
                {disabled}
                onchange={(event) => {
                  bindPlugin(item, event.currentTarget.value.trim());
                  if (rejected) event.currentTarget.value = item.key;
                }}
              />
            </span>
          </label>
          {#if item.suggestion}
            <p>
              {t('pluginSuggested', { key: item.suggestion })}
              {#if suggestedConflict}
                · {suggestedConflict}
              {:else if suggestion}
                <button
                  type="button"
                  disabled={disabled || item.key === suggestion}
                  onclick={() => bindPlugin(item, suggestion)}
                >
                  {t('pluginUse', { key: suggestion })}
                </button>
              {/if}
            </p>
          {/if}
          <div class="plugin-feedback">
            {#if rejected?.item === item}
              <p role="alert" class="error">{rejected.reason}</p>
            {:else if issue}
              <p class="error">{t('pluginInactive', { reason: issue })}</p>
            {/if}
          </div>
        </div>
      {/each}
    {/if}
    {#each filtered as action (action.id)}
      <div class="binding-row" data-shortcut-action={action.id}>
        <strong>{action.label}<small>{action.groupLabel}</small></strong>
        {#each shortcutModes as mode (mode)}
          {const locked = $derived(
            ['quit', 'focusWaveform', 'copyCues', 'pasteCues'].includes(
              action.id,
            ),
          )}
          <label>
            {t(mode)}<span>
              <input
                aria-label={t('binding', {
                  action: action.label,
                  mode: t(mode),
                })}
                disabled={disabled || locked}
                value={mode === 'workspace' && action.id === 'copyCues'
                  ? 'CmdOrCtrl+C'
                  : mode === 'workspace' && action.id === 'pasteCues'
                    ? 'CmdOrCtrl+V'
                    : binding(action.id, mode)}
                placeholder={t('unassigned')}
                maxlength="48"
                onblur={() => (recording = '')}
                onkeydown={(event) => record(event, action.id, mode)}
                onchange={(event) =>
                  change(action.id, mode, event.currentTarget.value)}
              />
              <button
                type="button"
                disabled={disabled || locked}
                aria-label={t('recordLabel', {
                  action: action.label,
                  mode: t(mode),
                })}
                onclick={(event) => {
                  recording = `${action.id}/${mode}`;
                  recordError = '';
                  (
                    event.currentTarget
                      .previousElementSibling as HTMLInputElement
                  )?.focus();
                }}
              >
                {recording === `${action.id}/${mode}`
                  ? t('press')
                  : t('record')}
              </button>
            </span>
          </label>
        {/each}
      </div>
    {/each}
    {#if !filtered.length && !registered.length}<p>{t('noResults')}</p>{/if}
  </div>
</section>

<style>
  section {
    container-type: inline-size;
    overflow-wrap: anywhere;
  }
  h3 {
    margin: 0 0 12px;
  }
  .toolbar {
    display: flex;
    flex-wrap: wrap;
    gap: 12px;
    align-items: center;
  }
  .toolbar label {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  p {
    color: var(--text-muted);
    font-size: 12px;
    line-height: 1.5;
  }
  .error {
    color: var(--err);
  }
  .binding-row {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 8px;
    padding: 12px 0;
    border-bottom: 1px solid var(--line);
  }
  .plugin-row p {
    margin: 0;
  }
  .plugin-row button {
    max-width: 100%;
    white-space: normal;
    overflow-wrap: anywhere;
  }
  .plugin-feedback {
    grid-column: 1 / -1;
    font-size: 12px;
    line-height: 1.5;
    height: 2lh;
    overflow: auto;
  }
  strong {
    grid-column: 1 / -1;
    font-size: 13px;
  }
  small {
    color: var(--text-faint);
    margin-left: 8px;
    font-weight: normal;
  }
  label {
    font-size: 11px;
    color: var(--text-muted);
  }
  label span {
    display: flex;
    gap: 4px;
    margin-top: 4px;
  }
  input {
    min-width: 0;
    width: 100%;
  }
  .toolbar input {
    width: min(100%, 280px);
  }
  .toolbar label,
  select,
  .binding-row label {
    min-width: 0;
    max-width: 100%;
  }
  .toolbar label {
    flex-wrap: wrap;
  }
  @container (max-width: 480px) {
    .plugin-feedback {
      /* An inactive binding includes both the conflict and its consequence. */
      height: 4lh;
      line-height: 1.25;
    }
    .plugin-feedback p {
      line-height: inherit;
    }
    .binding-row {
      grid-template-columns: minmax(0, 1fr);
    }
    label span {
      flex-wrap: wrap;
    }
    input {
      flex: 1 1 10em;
    }
    select {
      width: 100%;
      padding-inline: 3px;
      /* WebKit can count an option's full text in the pane's scroll width. */
      contain: paint;
    }
    button {
      white-space: normal;
      overflow-wrap: anywhere;
    }
  }
  button {
    font-size: 11px;
  }
</style>
