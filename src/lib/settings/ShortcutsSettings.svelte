<script lang="ts">
  import { interfaceText } from '../i18n/interface.svelte';
  import { getContext } from 'svelte';
  import { PluginList } from '../authoring/plugin-batch.svelte';
  import {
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
    (plugins?.actions ?? []).filter((item) =>
      [item.label, item.source].some((text) =>
        text.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
      ),
    ),
  );
  function bindPlugin(item: PluginAction, key: string) {
    recordError = pluginConflict(key, item, plugins!.actions, value);
    if (recordError) return;
    if (key) item.plugin.shortcuts[item.id] = key;
    else delete item.plugin.shortcuts[item.id];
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
    <label
      >{t('preset')}
      <select
        aria-label={t('presetLabel')}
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
          {#if id !== 'custom' || value.preset === 'custom'}<option value={id}
              >{t(id)}</option
            >{/if}
        {/each}
      </select></label
    >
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
      <h3>VSS actions</h3>
      <p>
        Type CmdOrCtrl+Shift and a letter, or F2–F9 with optional Shift. These
        shortcuts apply in cue text, the list and the waveform. Leave blank to
        remove a binding. Native shortcuts take priority.
      </p>
      {#each registered as item (item)}
        {@const suggestion = suggestedKey(item.suggestion)}
        {@const issue = pluginConflict(item.key, item, plugins!.actions, value)}
        {@const suggestedConflict = pluginConflict(
          suggestion,
          item,
          plugins!.actions,
          value,
        )}
        <div class="binding-row">
          <strong
            >{item.label}<small title={item.plugin.path}>{item.source}</small
            ></strong
          >
          <label
            >VSS shortcut<span>
              <input
                aria-label={item.label + ' — ' + item.source}
                value={item.key}
                placeholder="Unassigned"
                maxlength="48"
                {disabled}
                onchange={(event) => {
                  bindPlugin(item, event.currentTarget.value.trim());
                  if (recordError) event.currentTarget.value = item.key;
                }}
              />
            </span></label
          >
          {#if item.suggestion}
            <p>
              Suggested · {item.suggestion}
              {#if suggestedConflict}
                · {suggestedConflict}
              {:else if suggestion && item.key !== suggestion}
                <button
                  type="button"
                  {disabled}
                  onclick={() => bindPlugin(item, suggestion)}
                  >Use {suggestion}</button
                >
              {/if}
            </p>
          {/if}
          {#if issue}<p class="error">{issue}. Binding inactive.</p>{/if}
        </div>
      {/each}
    {/if}
    {#each filtered as action (action.id)}
      <div class="binding-row" data-shortcut-action={action.id}>
        <strong>{action.label}<small>{action.groupLabel}</small></strong>
        {#each shortcutModes as mode (mode)}
          {@const locked = [
            'quit',
            'focusWaveform',
            'copyCues',
            'pasteCues',
          ].includes(action.id)}
          <label
            >{t(mode)}<span>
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
                >{recording === `${action.id}/${mode}`
                  ? t('press')
                  : t('record')}</button
              >
            </span></label
          >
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
