<script lang="ts">
  import { getContext } from 'svelte';
  import { PluginList } from '../authoring/plugin-batch.svelte';
  import {
    pluginConflict,
    suggestedKey,
    type PluginAction,
  } from '../authoring/plugin-actions';
  const plugins = getContext<PluginList | undefined>(PluginList);
  import {
    actions,
    platformKey,
    type ActionId,
  } from '../workspace/action-registry';
  import {
    shortcutModes,
    presetNames,
    shortcutPreset,
    shortcutFromEvent,
    shortcutError,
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
  let query = $state('');
  let recording = $state('');
  let recordError = $state('');
  const filtered = $derived(
    actions.filter((action) =>
      [action.label, action.group, ...action.aliases]
        .join(' ')
        .toLocaleLowerCase()
        .includes(query.trim().toLocaleLowerCase()),
    ),
  );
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
  const conflict = $derived(shortcutError(value));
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
      recordError =
        'Finish composing text before recording a shortcut. AltGr stays available for typing.';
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
  <h3 id="shortcuts-settings-title">Shortcuts</h3>
  <div class="toolbar">
    <label
      >Preset <select
        aria-label="Shortcut preset"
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
        {#each Object.entries(presetNames) as [id, name] (id)}
          {#if id !== 'custom' || value.preset === 'custom'}<option value={id}
              >{name}</option
            >{/if}
        {/each}
      </select></label
    >
    <input
      autocomplete="off"
      autocorrect="off"
      autocapitalize="off"
      spellcheck="false"
      aria-label="Search shortcuts"
      type="search"
      placeholder="Search shortcuts"
      bind:value={query}
    />
  </div>
  <p>
    Single-key editing is opt-in. Single keys act only in the list or waveform.
    Tab plays in cue text and Shift+Tab replays. Other fields keep normal Tab
    navigation. Escape commits the cue and returns to the waveform.
  </p>
  {#if value.preset === 'visualSubSyncClassic'}<p>
      Classic maps available VSS actions: F1 play from start, F2 loop, Ctrl/⌘+O
      open project, Ctrl/⌘+D shift, Ctrl/⌘+Y redo. VSF cue editing and protected
      navigation remain unchanged; this is a supported mapping, not a complete
      legacy mode.
    </p>{/if}
  <p>
    Type a chord such as CmdOrCtrl+Shift+J, or choose Record and press it. Empty
    removes a binding. Everywhere overlaps both focus modes. Native menus show
    the primary Everywhere binding; text history, Escape, formatting and OS keys
    retain their owners.
  </p>
  {#if conflict}<p role="alert" class="error">
      {conflict}. The conflicting change has not been saved.
    </p>{/if}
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
        <strong>{action.label}<small>{action.group}</small></strong>
        {#each shortcutModes as mode (mode.id)}
          {@const locked = [
            'quit',
            'focusWaveform',
            'copyCues',
            'pasteCues',
          ].includes(action.id)}
          <label
            >{mode.label}<span>
              <input
                aria-label={`${action.label} — ${mode.label}`}
                disabled={disabled || locked}
                value={mode.id === 'workspace' && action.id === 'copyCues'
                  ? 'CmdOrCtrl+C'
                  : mode.id === 'workspace' && action.id === 'pasteCues'
                    ? 'CmdOrCtrl+V'
                    : binding(action.id, mode.id)}
                placeholder="Unassigned"
                maxlength="48"
                onblur={() => (recording = '')}
                onkeydown={(event) => record(event, action.id, mode.id)}
                onchange={(event) =>
                  change(action.id, mode.id, event.currentTarget.value)}
              />
              <button
                type="button"
                disabled={disabled || locked}
                aria-label={`Record ${action.label} — ${mode.label}`}
                onclick={(event) => {
                  recording = `${action.id}/${mode.id}`;
                  recordError = '';
                  (
                    event.currentTarget
                      .previousElementSibling as HTMLInputElement
                  )?.focus();
                }}
                >{recording === `${action.id}/${mode.id}`
                  ? 'Press…'
                  : 'Record'}</button
              >
            </span></label
          >
        {/each}
      </div>
    {/each}
    {#if !filtered.length && !registered.length}<p>
        No matching shortcuts.
      </p>{/if}
  </div>
</section>

<style>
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
    grid-template-columns: 1fr 1fr;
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
    width: 200px;
  }
  button {
    font-size: 11px;
  }
</style>
